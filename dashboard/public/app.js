// Update current time
function updateTime() {
  const now = new Date();
  document.getElementById('currentTime').textContent = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

// Fetch and display status
async function loadStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    document.getElementById('mambaStatus').textContent = data.status === 'online' ? '🟢 Online' : '🔴 Offline';
    document.getElementById('lastUpdate').textContent = new Date().toLocaleTimeString();
  } catch (error) {
    document.getElementById('mambaStatus').textContent = '⚠️ Error';
  }
}

// Fetch and display learnings
async function loadLearnings() {
  try {
    const res = await fetch('/api/learnings');
    const data = await res.json();
    
    document.getElementById('pendingErrors').textContent = data.errors.pending || 0;
    document.getElementById('criticalErrors').textContent = data.errors.critical || 0;
    document.getElementById('pendingLearnings').textContent = data.learnings.pending || 0;
    document.getElementById('promotedLearnings').textContent = data.learnings.promoted || 0;
    
    // Calculate promotion rate
    if (data.learnings.total > 0) {
      const rate = Math.round((data.learnings.promoted / data.learnings.total) * 100);
      document.getElementById('promotionRate').style.width = Math.min(rate, 100) + '%';
      document.getElementById('promotionPercentage').textContent = rate + '%';
    }
  } catch (error) {
    console.error('Error loading learnings:', error);
  }
}

// Fetch and display logs
async function loadLogs() {
  try {
    const res = await fetch('/api/logs');
    const data = await res.json();
    
    const logsContainer = document.getElementById('recentLogs');
    logsContainer.innerHTML = '';
    
    if (Object.keys(data.logs).length === 0) {
      logsContainer.innerHTML = '<p class="loading">No session logs yet</p>';
      return;
    }
    
    Object.values(data.logs).forEach(log => {
      const item = document.createElement('div');
      item.className = 'log-item';
      item.innerHTML = `
        <div class="log-date">📋 ${log.path}</div>
        <div class="log-preview">${log.lines} lines</div>
      `;
      logsContainer.appendChild(item);
    });
  } catch (error) {
    document.getElementById('recentLogs').innerHTML = '<p class="loading">Error loading logs</p>';
  }
}

// Fetch and display daily summary
async function loadDailySummary() {
  try {
    const res = await fetch('/api/daily-summary');
    const data = await res.json();
    
    const summaryContainer = document.getElementById('dailySummary');
    
    if (!data.summary) {
      summaryContainer.innerHTML = '<p class="loading">No work logged today yet</p>';
      return;
    }
    
    const preview = data.summary.content
      .split('\n')
      .slice(0, 10)
      .join('\n');
    
    summaryContainer.innerHTML = `
      <div style="margin-bottom: 10px;">
        <strong>📅 ${data.summary.date}</strong> - ${data.summary.wordCount} words, ${data.summary.sections} sections
      </div>
      <pre style="font-size: 0.85em; overflow: hidden; max-height: 200px;">${escapeHtml(preview)}</pre>
    `;
  } catch (error) {
    document.getElementById('dailySummary').innerHTML = '<p class="loading">Error loading summary</p>';
  }
}

// Load health data
async function loadHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    
    if (data.memory) {
      const heapUsed = Math.round(data.memory.heapUsed / 1024 / 1024);
      document.getElementById('uptime').textContent = formatUptime(data.uptime);
    }
  } catch (error) {
    console.error('Error loading health:', error);
  }
}

// Helper: Format uptime
function formatUptime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

// Helper: Escape HTML
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Quick actions
function spawnDebugger() {
  alert('Would spawn Debugger sub-agent. (Integration with backend needed)');
}

function spawnCoder() {
  alert('Would spawn Coder sub-agent. (Integration with backend needed)');
}

function spawnResearcher() {
  alert('Would spawn Researcher sub-agent. (Integration with backend needed)');
}

function refreshDashboard() {
  loadStatus();
  loadLearnings();
  loadLogs();
  loadDailySummary();
  loadHealth();
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  updateTime();
  refreshDashboard();
  
  // Update time every second
  setInterval(updateTime, 1000);
  
  // Refresh data every 30 seconds
  setInterval(refreshDashboard, 30000);
});
