require('dotenv').config();
const express = require('express');
const { createServer } = require('http');
const cors = require('cors');
const multer = require('multer');
const { ApolloServer } = require('@apollo/server');
const { expressMiddleware } = require('@apollo/server/express4');
const { ApolloServerPluginDrainHttpServer } = require('@apollo/server/plugin/drainHttpServer');
const { makeExecutableSchema } = require('@graphql-tools/schema');
const { WebSocketServer } = require('ws');
const { useServer } = require('graphql-ws/lib/use/ws');
const Redis = require('ioredis');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');

const { sequelize, AnalysisJob } = require('./db');
const { typeDefs, createResolvers, JOB_UPDATED_CHANNEL } = require('./schema');

const app = express();
const httpServer = createServer(app);
const PORT = process.env.PORT || 4000;
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const jobId = uuidv4();
    cb(null, `${jobId}_${file.originalname}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.originalname.endsWith('.fasta') || file.originalname.endsWith('.fa')) {
      cb(null, true);
    } else {
      cb(new Error('Only FASTA files are allowed'));
    }
  }
});

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379/0');
const redisSubscriber = new Redis(process.env.REDIS_URL || 'redis://localhost:6379/0');

class RedisPubSub {
  constructor(redis, redisSubscriber) {
    this.redis = redis;
    this.redisSubscriber = redisSubscriber;
    this.subscriptions = new Map();
  }

  async publish(triggerName, payload) {
    await this.redis.publish(triggerName, JSON.stringify(payload));
  }

  asyncIterator(triggerName) {
    let handler;
    const queue = [];
    let resolve = null;

    const onMessage = (channel, message) => {
      if (channel === triggerName) {
        const payload = JSON.parse(message);
        if (resolve) {
          resolve({ value: payload, done: false });
          resolve = null;
        } else {
          queue.push(payload);
        }
      }
    };

    this.redisSubscriber.subscribe(triggerName);
    this.redisSubscriber.on('message', onMessage);

    return {
      [Symbol.asyncIterator]() {
        return this;
      },
      next() {
        if (queue.length > 0) {
          return Promise.resolve({ value: queue.shift(), done: false });
        }
        return new Promise((res) => {
          resolve = res;
        });
      },
      return() {
        this.redisSubscriber.removeListener('message', onMessage);
        this.redisSubscriber.unsubscribe(triggerName);
        return Promise.resolve({ value: undefined, done: true });
      }
    };
  }
}

const pubsub = new RedisPubSub(redis, redisSubscriber);

async function dispatchCeleryTask(taskName, args, kwargs) {
  const taskId = kwargs.job_id;
  const payload = {
    task: taskName,
    id: taskId,
    args: args,
    kwargs: kwargs,
    retries: 0,
    eta: null,
    expires: null
  };

  await redis.lpush('celery', JSON.stringify(payload));
  return taskId;
}

async function setupJobStatusListener() {
  const listener = new Redis(process.env.REDIS_URL || 'redis://localhost:6379/0');
  
  await listener.subscribe('job_status_update');
  console.log('Listening for job status updates on Redis channel: job_status_update');

  listener.on('message', async (channel, message) => {
    try {
      const update = JSON.parse(message);
      const { job_id, status, update_type } = update;

      const job = await AnalysisJob.findByPk(job_id);
      if (job) {
        await pubsub.publish(`${JOB_UPDATED_CHANNEL}:${job_id}`, {
          jobUpdated: {
            job: job.toJSON(),
            update_type: update_type || 'status_change'
          }
        });
        console.log(`[WS Push] Job ${job_id}: ${status} -> clients`);
      }
    } catch (error) {
      console.error('Error processing job status update:', error);
    }
  });
}

async function startServer() {
  await sequelize.authenticate();
  console.log('Database connected');

  const resolvers = createResolvers(pubsub);
  const schema = makeExecutableSchema({ typeDefs, resolvers });

  const wsServer = new WebSocketServer({
    server: httpServer,
    path: '/graphql'
  });

  const serverCleanup = useServer({ schema }, wsServer);

  const server = new ApolloServer({
    schema,
    plugins: [
      ApolloServerPluginDrainHttpServer({ httpServer }),
      {
        async serverWillStart() {
          return {
            async drainServer() {
              await serverCleanup.dispose();
            }
          };
        }
      }
    ]
  });

  await server.start();

  app.use(cors());
  app.use(express.json());

  app.use('/graphql', expressMiddleware(server));

  app.post('/upload', upload.single('fasta'), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const jobId = req.file.filename.split('_')[0];
      const filePath = req.file.path;
      const originalName = req.file.originalname;

      await AnalysisJob.create({
        id: jobId,
        filename: originalName,
        status: 'PENDING'
      });

      await dispatchCeleryTask('crispr.analyze', [], {
        file_path: filePath,
        job_id: jobId,
        filename: originalName
      });

      res.json({
        job_id: jobId,
        filename: originalName,
        status: 'PENDING'
      });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(500).json({ error: error.message });
    }
  });

  await setupJobStatusListener();

  httpServer.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`GraphQL endpoint: http://localhost:${PORT}/graphql`);
    console.log(`WebSocket endpoint: ws://localhost:${PORT}/graphql`);
  });
}

startServer().catch(console.error);
