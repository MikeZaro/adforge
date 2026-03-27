// ===== State =====
let selectedFiles = [];
let currentTicketId = null;

// ===== DOM Elements =====
const fileUploadInput = document.getElementById('file-upload');
const fileCountSpan = document.getElementById('file-count');
const pasteTextArea = document.getElementById('paste-text');
const uploadBtn = document.getElementById('upload-btn');
const uploadStatus = document.getElementById('upload-status');
const knowledgeList = document.getElementById('knowledge-list');

const ticketTextArea = document.getElementById('ticket-text');
const generateBtn = document.getElementById('generate-btn');
const generateStatus = document.getElementById('generate-status');

const responseSection = document.getElementById('response-section');
const responseTextArea = document.getElementById('response-text');
const confidenceBadge = document.getElementById('confidence-badge');
const copyBtn = document.getElementById('copy-btn');
const copyStatus = document.getElementById('copy-status');
const feedbackGoodBtn = document.getElementById('feedback-good');
const feedbackBadBtn = document.getElementById('feedback-bad');
const sourceCount = document.getElementById('source-count');
const sourcesList = document.getElementById('sources-list');

// ===== File Upload Handling =====
fileUploadInput.addEventListener('change', (e) => {
  selectedFiles = Array.from(e.target.files);
  updateFileCount();
});

function updateFileCount() {
  if (selectedFiles.length > 0) {
    const names = selectedFiles.map(f => f.name).join(', ');
    fileCountSpan.textContent = `${selectedFiles.length} file${selectedFiles.length !== 1 ? 's' : ''} selected: ${names}`;
  } else {
    fileCountSpan.textContent = '';
  }
}

// ===== Upload Knowledge Base =====
uploadBtn.addEventListener('click', async () => {
  const pastedText = pasteTextArea.value.trim();

  if (selectedFiles.length === 0 && !pastedText) {
    showStatus(uploadStatus, 'Please select files or paste text', 'error');
    return;
  }

  uploadBtn.disabled = true;
  uploadBtn.textContent = '⏳ Uploading...';
  showStatus(uploadStatus, 'Processing and generating embeddings...', 'info');

  try {
    const formData = new FormData();
    
    // Add files
    selectedFiles.forEach(file => {
      formData.append('files', file);
    });

    // Add pasted text
    if (pastedText) {
      formData.append('text', pastedText);
    }

    const response = await fetch('/api/upload', {
      method: 'POST',
      body: formData
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Upload failed');
    }

    showStatus(uploadStatus, `✅ ${data.message} (${data.chunksCreated} chunks created)`, 'success');

    // Clear inputs
    selectedFiles = [];
    fileUploadInput.value = '';
    pasteTextArea.value = '';
    updateFileCount();

    // Reload knowledge base list
    loadKnowledgeBase();

  } catch (error) {
    showStatus(uploadStatus, `❌ ${error.message}`, 'error');
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = '⬆️ Upload to Knowledge Base';
  }
});

// ===== Load Knowledge Base List =====
async function loadKnowledgeBase() {
  try {
    const response = await fetch('/api/knowledge');
    const data = await response.json();

    if (data.documents && data.documents.length > 0) {
      knowledgeList.innerHTML = `
        <h3 style="margin-top: 20px; margin-bottom: 15px; font-size: 1rem; color: var(--text-secondary);">
          Uploaded Documents (${data.documents.length})
        </h3>
      `;

      data.documents.forEach(doc => {
        const item = document.createElement('div');
        item.className = 'knowledge-item';
        item.innerHTML = `
          <div class="knowledge-item-info">
            <div class="knowledge-item-name">📄 ${escapeHtml(doc.name)}</div>
            <div class="knowledge-item-meta">${doc.chunks} chunks</div>
          </div>
          <button class="btn btn-delete" data-doc="${escapeHtml(doc.name)}">
            🗑️ Delete
          </button>
        `;
        knowledgeList.appendChild(item);
      });

      // Add delete event listeners
      document.querySelectorAll('.btn-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          const docName = e.target.getAttribute('data-doc');
          if (confirm(`Delete "${docName}" from knowledge base?`)) {
            await deleteDocument(docName);
          }
        });
      });
    } else {
      knowledgeList.innerHTML = '';
    }

  } catch (error) {
    console.error('Failed to load knowledge base:', error);
  }
}

// ===== Delete Document =====
async function deleteDocument(docName) {
  try {
    const response = await fetch(`/api/knowledge/${encodeURIComponent(docName)}`, {
      method: 'DELETE'
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Delete failed');
    }

    showStatus(uploadStatus, `✅ ${data.message}`, 'success');
    loadKnowledgeBase();

  } catch (error) {
    showStatus(uploadStatus, `❌ ${error.message}`, 'error');
  }
}

// ===== Generate Response =====
generateBtn.addEventListener('click', async () => {
  const ticketText = ticketTextArea.value.trim();

  if (!ticketText) {
    showStatus(generateStatus, 'Please enter a support ticket', 'error');
    return;
  }

  const tone = document.querySelector('input[name="tone"]:checked').value;

  generateBtn.disabled = true;
  generateBtn.textContent = '⏳ Generating...';
  showStatus(generateStatus, 'Searching knowledge base and generating response...', 'info');

  // Hide previous response
  responseSection.style.display = 'none';

  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticketText, tone })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Generation failed');
    }

    // Store ticket ID for feedback
    currentTicketId = data.ticketId;

    // Display response
    responseTextArea.value = data.response;
    
    // Display confidence
    const confidenceClass = data.confidence >= 80 ? 'high' : 
                           data.confidence >= 60 ? 'medium' : 'low';
    confidenceBadge.className = `confidence-badge ${confidenceClass}`;
    confidenceBadge.textContent = `${data.confidence}% Confidence`;

    // Display sources
    sourceCount.textContent = data.sources.length;
    sourcesList.innerHTML = '';
    
    if (data.sources.length > 0) {
      data.sources.forEach((source, i) => {
        const sourceItem = document.createElement('div');
        sourceItem.className = 'source-item';
        sourceItem.innerHTML = `
          <div class="source-item-header">
            <div class="source-doc">📄 ${escapeHtml(source.docName)}</div>
            <div class="source-similarity">${Math.round(source.similarity * 100)}% match</div>
          </div>
          <div class="source-text">${escapeHtml(source.chunk)}</div>
        `;
        sourcesList.appendChild(sourceItem);
      });
    } else {
      sourcesList.innerHTML = '<p class="empty-state">No relevant sources found in knowledge base</p>';
    }

    // Show response section
    responseSection.style.display = 'block';
    responseSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    showStatus(generateStatus, '✅ Response generated successfully!', 'success');

  } catch (error) {
    showStatus(generateStatus, `❌ ${error.message}`, 'error');
  } finally {
    generateBtn.disabled = false;
    generateBtn.textContent = '🚀 Generate Response';
  }
});

// ===== Copy to Clipboard =====
copyBtn.addEventListener('click', async () => {
  const text = responseTextArea.value;

  try {
    await navigator.clipboard.writeText(text);
    showStatus(copyStatus, '✅ Copied to clipboard!', 'success');
    copyBtn.textContent = '✅ Copied!';
    
    setTimeout(() => {
      copyBtn.textContent = '📋 Copy to Clipboard';
    }, 2000);

  } catch (error) {
    showStatus(copyStatus, '❌ Failed to copy', 'error');
  }
});

// ===== Feedback Buttons =====
feedbackGoodBtn.addEventListener('click', () => submitFeedback(true));
feedbackBadBtn.addEventListener('click', () => submitFeedback(false));

async function submitFeedback(helpful) {
  if (!currentTicketId) return;

  try {
    await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        ticketId: currentTicketId, 
        helpful 
      })
    });

    const btn = helpful ? feedbackGoodBtn : feedbackBadBtn;
    const originalText = btn.textContent;
    btn.textContent = helpful ? '✅ Thanks!' : '📝 Noted!';
    
    // Disable both buttons after feedback
    feedbackGoodBtn.disabled = true;
    feedbackBadBtn.disabled = true;

    setTimeout(() => {
      btn.textContent = originalText;
    }, 2000);

  } catch (error) {
    console.error('Feedback submission failed:', error);
  }
}

// ===== Utility Functions =====
function showStatus(element, message, type) {
  element.textContent = message;
  element.className = `status-message ${type}`;
  element.style.display = 'block';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ===== Initialize =====
loadKnowledgeBase();
