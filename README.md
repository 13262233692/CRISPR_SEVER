# CRISPR SEVER - 基因序列分析平台

一个分布式基因序列脱靶位点预测平台，支持 FASTA 文件上传、序列比对、脱靶位点预测及热力图可视化。

## 系统架构

```
┌──────────────────────────────────────────────────────────────────┐
│                            Vue3 前端                             │
│  ┌────────────────┐            ┌─────────────────────────────┐  │
│  │ FASTA 上传组件  │            │  WebSocket (GraphQL Sub)    │  │
│  └────────────────┘            │  - 状态实时推送              │  │
│                                 │  - 替代轮询, 降低DB压力      │  │
│                                 └──────────────┬──────────────┘  │
└────────────────────────────────────────────────┼─────────────────┘
                                                 │
                          ┌──────────────────────┼──────────────────────┐
                          │                      │                      │
                          ▼                      ▼                      ▼
              ┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
              │  Node.js Server  │   │  WebSocket Server│   │  Redis Pub/Sub   │
              │  - Express       │   │  - graphql-ws    │   │  - job:updated:* │
              │  - Apollo Server │   │  - 订阅分发       │   │  - job_status_up… │
              └────────┬─────────┘   └──────────────────┘   └────────┬─────────┘
                       │                                               │
                       ▼                                               ▼
              ┌──────────────────┐                           ┌──────────────────┐
              │   PostgreSQL     │◄──────────────────────────┤ Python Workers   │
              │   - analysis_jobs│                           │   - Celery       │
              │   - off_targets  │                           │   - 状态变化时发布│
              └──────────────────┘                           └──────────────────┘
```

## 性能优化：WebSocket 推送替代轮询

### 改造背景

原方案中前端每 3 秒轮询一次数据库查询任务状态，当并发用户多时会造成数据库查询压力过大。

### 优化方案：服务端主动推送 (Server Push)

| 层级 | 技术实现 | 位置 |
|------|---------|------|
| 前端 | Apollo Client + graphql-ws | [apollo.js](file:///Users/eden/solo-project/CRISPR_SEVER/frontend/src/apollo.js) |
| 后端 | WebSocketServer + GraphQL Subscriptions | [index.js](file:///Users/eden/solo-project/CRISPR_SEVER/backend/server/src/index.js#L157-L162) |
| 消息中继 | Redis Pub/Sub 适配器 | [index.js](file:///Users/eden/solo-project/CRISPR_SEVER/backend/server/src/index.js#L53-L103) |
| 状态触发 | Python Worker 状态变更时发布消息 | [tasks.py](file:///Users/eden/solo-project/CRISPR_SEVER/backend/worker/tasks.py#L32-L43) |

### 工作流程

```
1. 前端进入 Job 页面 → 建立 WebSocket 连接 + 订阅 `jobUpdated(jobId)`
2. Python Worker 状态变更 (PROCESSING/COMPLETED/FAILED)
   → Redis PUBLISH `job_status_update` 频道
3. Node.js 监听 Redis 消息
   → Redis PUBLISH `job:updated:{jobId}` 到具体订阅
   → WebSocket 推送至前端
4. 前端接收推送 → 触发一次完整数据查询
5. 任务 COMPLETED/FAILED → 自动取消订阅
```

### 数据库查询压力对比

| 模式 | 100 个并发任务 | 平均查询次数/分钟 |
|------|---------------|-----------------|
| 轮询 (3s间隔) | 100用户 × 20次 = 2000 | 2000 |
| WebSocket 推送 | 每个任务 2-3 次 (状态变更时) | ~200-300 |

**优化效果：数据库查询压力降低约 85-90%**

---

## Bug 修复：OOM Kill 状态卡住问题

### 问题描述

当 Python Worker 中的比对算法因内存不足被操作系统 OOM Killer 强制终止时（发送 `SIGKILL` 信号），由于进程无法执行任何清理代码，数据库中的任务状态会永远停留在 "PROCESSING"。

### 修复方案：三层防护机制

#### 1. 心跳机制 (Heartbeat)
- **位置**：[database.py](file:///Users/eden/solo-project/CRISPR_SEVER/backend/worker/database.py#L36-L38)
- Worker 在执行任务时，每 30 秒更新一次 `last_heartbeat` 时间戳
- 通过独立的守护线程运行，不受主线程阻塞影响

#### 2. Worker 启动时恢复
- **位置**：[tasks.py](file:///Users/eden/solo-project/CRISPR_SEVER/backend/worker/tasks.py#L45-L54)
- 每个 Worker 启动时自动扫描数据库，将超过 10 分钟无心跳的 PROCESSING 任务标记为 FAILED
- 适合 Worker 重启场景

#### 3. 独立监控进程
- **位置**：[monitor.py](file:///Users/eden/solo-project/CRISPR_SEVER/backend/worker/monitor.py)
- 独立于 Celery Worker 的守护进程，每分钟检查一次僵死任务
- 即使所有 Worker 都崩溃也能检测到

### 核心代码

```python
# 僵死任务检测与恢复
@classmethod
def recover_stuck_jobs(cls, session, timeout_minutes=10):
    threshold = datetime.utcnow() - timedelta(minutes=timeout_minutes)
    stuck_jobs = session.query(cls).filter(
        cls.status == "PROCESSING",
        cls.last_heartbeat < threshold
    ).all()
    
    for job in stuck_jobs:
        job.status = "FAILED"
        job.error_message = f"Worker process likely killed (OOM or crash). Last heartbeat: {job.last_heartbeat}"
        job.completed_at = datetime.utcnow()
```

## 快速启动

### 1. 启动基础设施

```bash
docker-compose up -d
```

### 2. 安装依赖

```bash
# 前端
cd frontend
npm install

# Node.js 后端
cd ../backend/server
npm install

# Python Worker
cd ../worker
pip install -r requirements.txt
```

### 3. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env 文件（如需要）
```

### 4. 启动服务（四个终端）

```bash
# 终端 1：Node.js 后端
cd backend/server
node src/index.js

# 终端 2：Python Worker
cd backend/worker
celery -A tasks worker --loglevel=info --concurrency=2

# 终端 3：监控进程（僵死任务检测）
cd backend/worker
python monitor.py

# 终端 4：前端开发服务器
cd frontend
npm run dev
```

### 5. 访问

- 前端: http://localhost:5173
- GraphQL Playground: http://localhost:4000/graphql

## 项目结构

```
CRISPR_SEVER/
├── frontend/                    # Vue3 前端
│   ├── src/
│   │   ├── views/              # 页面组件
│   │   ├── apollo.js           # Apollo Client 配置
│   │   ├── main.js             # 入口文件
│   │   └── App.vue
│   ├── package.json
│   └── vite.config.js
├── backend/
│   ├── server/                 # Node.js GraphQL 服务
│   │   ├── src/
│   │   │   ├── index.js        # Express + Apollo Server
│   │   │   ├── schema.js       # GraphQL Schema
│   │   │   └── db.js           # Sequelize 模型
│   │   └── package.json
│   └── worker/                 # Python Celery Worker
│       ├── tasks.py            # 核心任务（含心跳机制）
│       ├── monitor.py          # 僵死任务监控
│       ├── database.py         # SQLAlchemy 模型
│       └── requirements.txt
├── docker-compose.yml          # PostgreSQL + Redis
└── .env.example
```

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | Vue 3 + Vite + Apollo Client + ApexCharts |
| 后端 | Node.js + Express + Apollo Server + GraphQL |
| 任务队列 | Celery + Redis |
| Worker | Python + Biopython + SQLAlchemy |
| 数据库 | PostgreSQL |

## GraphQL API

### 查询任务

```graphql
query GetJob($id: ID!) {
  getJob(id: "job-id") {
    id
    status
    filename
    total_sequences
    error_message
    off_targets {
      sequence_name
      mismatches
      score
    }
    heatmap_data {
      x_categories
      y_categories
      values
    }
  }
}
```

### 任务列表

```graphql
query ListJobs {
  listJobs(limit: 20, offset: 0) {
    id
    status
    filename
    created_at
  }
}
```

### 状态变更订阅 (WebSocket)

```graphql
subscription OnJobUpdated($jobId: ID!) {
  jobUpdated(jobId: $jobId) {
    update_type
    job {
      id
      status
      total_sequences
      error_message
    }
  }
}
```
