<template>
  <div class="upload-container">
    <div class="upload-card">
      <h1>CRISPR SEVER</h1>
      <p class="subtitle">Off-Target Analysis Platform</p>
      
      <div 
        class="drop-zone"
        :class="{ 'drag-over': isDragOver }"
        @dragover.prevent="isDragOver = true"
        @dragleave="isDragOver = false"
        @drop.prevent="handleDrop"
        @click="triggerFileInput"
      >
        <input 
          ref="fileInput"
          type="file" 
          accept=".fasta,.fa"
          @change="handleFileSelect"
          style="display: none"
        />
        <div class="drop-content">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/>
            <line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <p v-if="!selectedFile">Drag & drop FASTA file here or click to browse</p>
          <p v-else class="file-selected">{{ selectedFile.name }}</p>
        </div>
      </div>

      <button 
        class="upload-btn"
        :disabled="!selectedFile || uploading"
        @click="uploadFile"
      >
        {{ uploading ? 'Uploading...' : 'Start Analysis' }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()
const fileInput = ref(null)
const isDragOver = ref(false)
const selectedFile = ref(null)
const uploading = ref(false)

function triggerFileInput() {
  fileInput.value.click()
}

function handleFileSelect(e) {
  if (e.target.files.length > 0) {
    selectedFile.value = e.target.files[0]
  }
}

function handleDrop(e) {
  isDragOver.value = false
  if (e.dataTransfer.files.length > 0) {
    selectedFile.value = e.dataTransfer.files[0]
  }
}

async function uploadFile() {
  if (!selectedFile.value) return
  
  uploading.value = true
  const formData = new FormData()
  formData.append('fasta', selectedFile.value)

  try {
    const response = await fetch('/upload', {
      method: 'POST',
      body: formData
    })
    const data = await response.json()
    router.push(`/job/${data.job_id}`)
  } catch (error) {
    console.error('Upload failed:', error)
    alert('Upload failed, please try again')
  } finally {
    uploading.value = false
  }
}
</script>

<style scoped>
.upload-container {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 100vh;
  padding: 20px;
}

.upload-card {
  background: rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(10px);
  border-radius: 16px;
  padding: 48px;
  text-align: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
  max-width: 500px;
  width: 100%;
}

h1 {
  font-size: 32px;
  margin-bottom: 8px;
  background: linear-gradient(90deg, #4facfe 0%, #00f2fe 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.subtitle {
  color: rgba(255, 255, 255, 0.6);
  margin-bottom: 32px;
}

.drop-zone {
  border: 2px dashed rgba(255, 255, 255, 0.2);
  border-radius: 12px;
  padding: 40px 20px;
  cursor: pointer;
  transition: all 0.3s ease;
  margin-bottom: 24px;
}

.drop-zone:hover,
.drop-zone.drag-over {
  border-color: #4facfe;
  background: rgba(79, 172, 254, 0.1);
}

.drop-content svg {
  color: rgba(255, 255, 255, 0.4);
  margin-bottom: 16px;
}

.drop-content p {
  color: rgba(255, 255, 255, 0.6);
  font-size: 14px;
}

.file-selected {
  color: #4facfe !important;
  font-weight: 600;
}

.upload-btn {
  width: 100%;
  padding: 14px 24px;
  background: linear-gradient(90deg, #4facfe 0%, #00f2fe 100%);
  border: none;
  border-radius: 8px;
  color: #1a1a2e;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.2s ease, opacity 0.2s ease;
}

.upload-btn:hover:not(:disabled) {
  transform: translateY(-2px);
}

.upload-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
