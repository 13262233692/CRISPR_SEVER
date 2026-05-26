<template>
  <div class="job-container">
    <div class="job-header">
      <button class="back-btn" @click="$router.push('/')">← Back</button>
      <h1>Analysis Job</h1>
      <span class="job-id">{{ id }}</span>
    </div>

    <div class="status-card" :class="statusClass">
      <div class="status-indicator"></div>
      <span class="status-text">{{ statusText }}</span>
    </div>

    <div v-if="job" class="job-info">
      <div class="info-row">
        <span class="label">Filename:</span>
        <span class="value">{{ job.filename }}</span>
      </div>
      <div class="info-row">
        <span class="label">Sequences:</span>
        <span class="value">{{ job.total_sequences || '-' }}</span>
      </div>
      <div class="info-row">
        <span class="label">Created:</span>
        <span class="value">{{ formatDate(job.created_at) }}</span>
      </div>
    </div>

    <div v-if="job?.error_message" class="error-box">
      <h3>Error Details</h3>
      <pre>{{ job.error_message }}</pre>
    </div>

    <div v-if="job?.status === 'COMPLETED' && heatmapData" class="results-section">
      <div class="card">
        <h2>Off-Target Heatmap</h2>
        <p class="chart-subtitle">Distribution of mismatches across sequences</p>
        <div ref="chartContainer" class="chart-container"></div>
      </div>

      <div class="card">
        <h2>Off-Target Sites</h2>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Sequence</th>
                <th>Chromosome</th>
                <th>Position</th>
                <th>Mismatches</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="site in offTargets.slice(0, 20)" :key="site.id">
                <td>{{ site.sequence_name }}</td>
                <td>{{ site.chromosome }}</td>
                <td>{{ site.position.toLocaleString() }}</td>
                <td>
                  <span class="mm-badge" :class="'mm-' + site.mismatches">
                    {{ site.mismatches }}
                  </span>
                </td>
                <td>{{ site.score.toFixed(1) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, inject, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { gql } from '@apollo/client/core'
import ApexCharts from 'apexcharts'

const props = defineProps(['id'])
const apollo = inject('apollo')

const job = ref(null)
const offTargets = ref([])
const heatmapData = ref(null)
const subscription = ref(null)
const chart = ref(null)
const chartContainer = ref(null)

const GET_JOB_QUERY = gql`
  query GetJob($id: ID!) {
    getJob(id: $id) {
      id
      status
      filename
      total_sequences
      error_message
      created_at
      started_at
      completed_at
      off_targets {
        id
        sequence_name
        chromosome
        position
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
`

const JOB_UPDATED_SUBSCRIPTION = gql`
  subscription OnJobUpdated($jobId: ID!) {
    jobUpdated(jobId: $jobId) {
      update_type
      job {
        id
        status
        filename
        total_sequences
        error_message
        created_at
        started_at
        completed_at
      }
    }
  }
`

const statusClass = ref('status-pending')
const statusText = ref('Pending...')

function updateStatus() {
  if (!job.value) {
    statusClass.value = 'status-pending'
    statusText.value = 'Loading...'
    return
  }
  
  switch (job.value.status) {
    case 'PENDING':
      statusClass.value = 'status-pending'
      statusText.value = 'Queued...'
      break
    case 'PROCESSING':
      statusClass.value = 'status-processing'
      statusText.value = 'Processing...'
      break
    case 'COMPLETED':
      statusClass.value = 'status-completed'
      statusText.value = 'Completed'
      break
    case 'FAILED':
      statusClass.value = 'status-failed'
      statusText.value = 'Failed'
      break
    default:
      statusClass.value = 'status-pending'
      statusText.value = job.value.status
  }
}

function formatDate(dateStr) {
  if (!dateStr) return '-'
  return new Date(dateStr).toLocaleString()
}

async function fetchJob() {
  try {
    const result = await apollo.query({
      query: GET_JOB_QUERY,
      variables: { id: props.id },
      fetchPolicy: 'network-only'
    })
    job.value = result.data.getJob
    if (job.value) {
      offTargets.value = job.value.off_targets || []
      heatmapData.value = job.value.heatmap_data
    }
    updateStatus()
    
    if (job.value && ['COMPLETED', 'FAILED'].includes(job.value.status)) {
      unsubscribe()
    }
  } catch (error) {
    console.error('Error fetching job:', error)
  }
}

function subscribeToJob() {
  const observable = apollo.subscribe({
    query: JOB_UPDATED_SUBSCRIPTION,
    variables: { jobId: props.id }
  })

  subscription.value = observable.subscribe({
    next: async ({ data }) => {
      console.log('[WS] Job update received:', data.jobUpdated.update_type)
      await fetchJob()
    },
    error: (error) => {
      console.error('[WS] Subscription error:', error)
    }
  })
}

function unsubscribe() {
  if (subscription.value) {
    subscription.value.unsubscribe()
    subscription.value = null
    console.log('[WS] Unsubscribed from job updates')
  }
}

function renderHeatmap() {
  if (!heatmapData.value || !chartContainer.value) return
  
  const options = {
    chart: {
      type: 'heatmap',
      height: 400,
      background: 'transparent',
      toolbar: {
        show: false
      }
    },
    plotOptions: {
      heatmap: {
        shadeIntensity: 0.5,
        radius: 4,
        useFillColorAsStroke: true,
        colorScale: {
          ranges: [
            { from: 0, to: 0, color: '#1e293b', name: 'None' },
            { from: 1, to: 5, color: '#fef08a', name: 'Low' },
            { from: 6, to: 15, color: '#fb923c', name: 'Medium' },
            { from: 16, to: 100, color: '#ef4444', name: 'High' }
          ]
        }
      }
    },
    dataLabels: {
      enabled: true,
      style: {
        colors: ['#fff']
      }
    },
    xaxis: {
      categories: heatmapData.value.x_categories,
      labels: {
        style: {
          colors: '#94a3b8'
        }
      }
    },
    yaxis: {
      labels: {
        style: {
          colors: '#94a3b8'
        }
      }
    },
    legend: {
      position: 'bottom',
      labels: {
        colors: '#94a3b8'
      }
    },
    title: {
      text: undefined
    }
  }

  const series = heatmapData.value.y_categories.map((name, i) => ({
    name: name,
    data: heatmapData.value.values[i].map((val, j) => ({
      x: heatmapData.value.x_categories[j],
      y: val
    }))
  }))

  if (chart.value) {
    chart.value.destroy()
  }

  chart.value = new ApexCharts(chartContainer.value, { ...options, series })
  chart.value.render()
}

watch(heatmapData, async (newVal) => {
  if (newVal && newVal.y_categories.length > 0) {
    await nextTick()
    renderHeatmap()
  }
})

onMounted(() => {
  fetchJob()
  subscribeToJob()
})

onUnmounted(() => {
  unsubscribe()
  if (chart.value) {
    chart.value.destroy()
  }
})
</script>

<style scoped>
.job-container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px;
}

.job-header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 24px;
}

.back-btn {
  background: rgba(255, 255, 255, 0.1);
  border: none;
  color: #fff;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
}

.back-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.job-header h1 {
  font-size: 24px;
}

.job-id {
  color: rgba(255, 255, 255, 0.5);
  font-family: monospace;
  font-size: 14px;
}

.status-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 24px;
  border-radius: 12px;
  margin-bottom: 24px;
}

.status-pending {
  background: rgba(251, 191, 36, 0.15);
  border: 1px solid rgba(251, 191, 36, 0.3);
}

.status-processing {
  background: rgba(59, 130, 246, 0.15);
  border: 1px solid rgba(59, 130, 246, 0.3);
}

.status-completed {
  background: rgba(34, 197, 94, 0.15);
  border: 1px solid rgba(34, 197, 94, 0.3);
}

.status-failed {
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.3);
}

.status-indicator {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  animation: pulse 2s infinite;
}

.status-pending .status-indicator {
  background: #fbbf24;
}

.status-processing .status-indicator {
  background: #3b82f6;
}

.status-completed .status-indicator {
  background: #22c55e;
  animation: none;
}

.status-failed .status-indicator {
  background: #ef4444;
  animation: none;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.status-text {
  font-weight: 600;
  font-size: 16px;
}

.job-info {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.info-row {
  display: flex;
  padding: 8px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.info-row:last-child {
  border-bottom: none;
}

.info-row .label {
  width: 120px;
  color: rgba(255, 255, 255, 0.6);
}

.info-row .value {
  color: #fff;
}

.error-box {
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 24px;
}

.error-box h3 {
  color: #f87171;
  margin-bottom: 12px;
}

.error-box pre {
  color: rgba(255, 255, 255, 0.8);
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 1.5;
}

.results-section {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.card {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 12px;
  padding: 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.card h2 {
  font-size: 20px;
  margin-bottom: 8px;
}

.chart-subtitle {
  color: rgba(255, 255, 255, 0.5);
  font-size: 14px;
  margin-bottom: 20px;
}

.chart-container {
  width: 100%;
}

.table-wrapper {
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
}

th, td {
  padding: 12px;
  text-align: left;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

th {
  color: rgba(255, 255, 255, 0.6);
  font-weight: 500;
  font-size: 13px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

td {
  color: #fff;
}

.mm-badge {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 600;
}

.mm-0 { background: #22c55e; }
.mm-1 { background: #84cc16; }
.mm-2 { background: #eab308; color: #1a1a2e; }
.mm-3 { background: #f97316; }
.mm-4 { background: #ef4444; }
</style>
