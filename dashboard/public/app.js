// ===== STATE =====
let lastHash = '';
let companyHash = '';
let currentProductDate = null;
let knownAgents = {};  // track which agents we've rendered
let companyDataCache = null;
let buildHealthContractDriftOnly = false;
let pendingProductFocus = null;

const STEPS = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];
const STEP_LABELS = {
  research: 'Research', marketingPlan: 'Mkt Plan', landingPage: 'Landing',
  content: 'Content', monitor: 'Validate', spec: 'Spec',
  build: 'Build', debug: 'Debug', deploy: 'Deploy', iterate: 'Improve'
};

const AGENT_NAMES = {
  researcher: 'Researcher', writer: 'Writer', coder: 'Coder',
  debugger: 'Debugger', marketing: 'Marketing', content: 'Content'
};

const AGENT_EMOJIS = {
  researcher: '🔍', writer: '📝', coder: '💻',
  debugger: '🐛', marketing: '🚀', content: '📣'
};

// ===== HELPERS =====
function esc(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function elapsed(startTime) {
  if (!startTime) return '';
  const mins = Math.floor((Date.now() - new Date(startTime).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function fileIcon(p) {
  if (/\.(js|ts|jsx|tsx)$/.test(p)) return '⚡';
  if (/\.md$/.test(p)) return '📄';
  if (/\.json$/.test(p)) return '📦';
  if (/\.css$/.test(p)) return '🎨';
  if (/\.html$/.test(p)) return '🌐';
  return '📎';
}

function getProductStatus(day) {
  if (!day) return { label: 'Pending', cls: 'pending' };
  if (day.skipped) return { label: 'Skipped', cls: 'pending' };
  if (day.monitor && day.monitor.status === 'needs_review') return { label: 'Needs Review', cls: 'pending' };
  if (day.deploy && day.deploy.status === 'complete') return { label: 'Deployed', cls: 'complete' };
  for (const s of STEPS) {
    if (day[s] && day[s].status === 'waiting') return { label: 'Validating', cls: 'running' };
  }
  for (let i = STEPS.length - 1; i >= 0; i--) {
    if (day[STEPS[i]] && day[STEPS[i]].status === 'running') return { label: STEP_LABELS[STEPS[i]], cls: 'running' };
  }
  for (let i = STEPS.length - 1; i >= 0; i--) {
    const s = day[STEPS[i]];
    if (s && (s.status === 'complete' || s.status === 'gate_passed')) {
      const next = STEPS[i + 1];
      return { label: next ? `Next: ${STEP_LABELS[next]}` : 'Complete', cls: next ? 'pending' : 'complete' };
    }
  }
  return { label: 'Pending', cls: 'pending' };
}

function activeTabId() {
  const active = document.querySelector('.sidebar-tabs .tab.active');
  return active ? active.dataset.tab : 'live';
}

function fmtMoney(amount) {
  return `$${Number(amount || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
}

// ===== TAB SWITCHING =====
function switchTab(tabId) {
  document.querySelectorAll('.sidebar-tabs .tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  const btn = document.querySelector(`[data-tab="${tabId}"]`);
  if (btn) btn.classList.add('active');
  document.getElementById(`tab-${tabId}`).classList.add('active');
  if (tabId === 'company') loadCompanyPanel();
  if (tabId === 'products') loadProductsPage();
  if (tabId === 'skills') loadSkillsPage();
  if (tabId === 'distribution') loadDistributionPage();
  if (tabId === 'feedback') loadFeedbackPage();
  if (tabId === 'drafts') loadDraftsPage();
  if (tabId === 'funnel') loadFunnelPage();
}

function openProduct(date, focusSection) {
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.sidebar-tabs .tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-product-detail').classList.add('active');
  document.querySelectorAll('.sp-item').forEach(s => s.classList.remove('active'));
  const sp = document.getElementById(`sp-${date}`);
  if (sp) sp.classList.add('active');
  currentProductDate = date;
  pendingProductFocus = focusSection || null;
  loadProductDetail(date);
}

function focusProductSection(sectionId) {
  if (!sectionId) return;
  const target = document.getElementById(sectionId);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openProductRepair(date) {
  openProduct(date, 'pd-contract-anchor');
}

async function queueContractRepair(date) {
  await retryPipelineStep(date, 'debug');
  openProduct(date, 'pd-contract-anchor');
}

// ================================================================
// LIVE VIEW — the main dashboard
// ================================================================

let activityEntries = []; // persistent log

async function loadLive(forceRender) {
  try {
    const [statusRes, pipelineRes, agentsRes] = await Promise.all([
      fetch('/api/status'), fetch('/api/pipeline'), fetch('/api/agents')
    ]);
    const status = await statusRes.json();
    const pipeline = await pipelineRes.json();
    const agents = await agentsRes.json();

    const hash = JSON.stringify({ status, pipeline, agents });
    const changed = hash !== lastHash || forceRender;
    lastHash = hash;

    // Sidebar status
    const dot = document.getElementById('statusDot');
    const stxt = document.getElementById('sidebarStatus');
    if (status.status === 'online') {
      dot.classList.add('online');
      const workerOnline = status.worker && status.worker.online;
      stxt.textContent = workerOnline ? 'Online + Worker' : 'Online (UI only)';
    }
    else { dot.classList.remove('online'); stxt.textContent = 'Offline'; }

    // Top bar status
    const runningRuns = Object.values(agents.runsByType || {}).flat().filter(a => a && a.status === 'running');
    const anyRunning = runningRuns.length > 0 || Object.values(agents.agents).some(a => a && a.status === 'running');
    const statusDot = document.getElementById('agentStatusDot');
    const label = document.getElementById('topBarLabel');
    if (anyRunning) {
      statusDot.classList.add('active');
      const runningAgent = Object.entries(agents.agents).find(([k,a]) => a && a.status === 'running');
      if (runningRuns.length > 1) {
        label.textContent = `${runningRuns.length} agents working...`;
      } else {
        label.textContent = runningAgent ? `${AGENT_NAMES[runningAgent[0]] || runningAgent[0]} working...` : 'Working...';
      }
    } else {
      statusDot.classList.remove('active');
      const workerOnline = status.worker && status.worker.online;
      label.textContent = workerOnline ? 'Worker running' : 'Idle';
    }

    if (changed) {
      renderPipelineMini(pipeline);
      renderKanban(pipeline);
      renderSidebarProducts(pipeline);
    }

    // Always update live agents + activity log + skill queue
    renderLiveAgents(agents);
    loadSkillQueue();

  } catch (e) { console.error('loadLive failed:', e); }
}

// Immediately refresh UI after user actions — retries until server reflects the change
async function refreshAfterAction() {
  lastHash = '';
  // First try immediately
  await loadLive(true);
  // Retry after short delays to catch server-side processing
  setTimeout(() => { lastHash = ''; loadLive(true); }, 500);
  setTimeout(() => { lastHash = ''; loadLive(true); }, 1500);
}

// ===== PIPELINE MINI BAR =====
function renderPipelineMini(pipeline) {
  const el = document.getElementById('pipelineMini');
  el.innerHTML = STEPS.map(s => {
    let st = pipeline.today && pipeline.today[s] ? pipeline.today[s].status || 'pending' : 'pending';
    if (st === 'waiting') st = 'running';
    if (st === 'gate_passed') st = 'complete';
    if (['reviewing','improving','testing','redeploying','review_next'].includes(st)) st = 'running';
    if (st === 'paused' || st === 'active') st = 'complete';
    return `<div class="pip-mini ${st}"><div class="pip-mini-label">${STEP_LABELS[s]}</div></div>`;
  }).join('');
}

// ===== KANBAN BOARD =====
function renderKanban(pipeline) {
  const pending = document.getElementById('kanban-pending');
  const running = document.getElementById('kanban-running');
  const done = document.getElementById('kanban-done');
  const countEl = document.getElementById('taskCount');

  if (!pipeline.today) {
    pending.innerHTML = '<div class="kanban-item"><div class="ki-name">Waiting for pipeline...</div></div>';
    running.innerHTML = '';
    done.innerHTML = '';
    return;
  }

  const day = pipeline.today;
  let pHtml = '', rHtml = '', dHtml = '';
  let pCount = 0, rCount = 0, dCount = 0;

  for (const s of STEPS) {
    const stepData = day[s] || {};
    let st = stepData.status || 'pending';
    if (st === 'gate_passed') st = 'complete';
    if (['reviewing','improving','testing','redeploying','review_next','active'].includes(st)) st = 'running';
    if (st === 'waiting') st = 'running';

    const label = STEP_LABELS[s];
    const time = stepData.startTime ? elapsed(stepData.startTime) : '';
    const item = `<div class="kanban-item ${st === 'running' ? 'running' : ''}"><div class="ki-name">${label}</div>${time ? `<div class="ki-time">${time}</div>` : ''}</div>`;

    if (st === 'complete' || st === 'paused') { dHtml += item; dCount++; }
    else if (st === 'running') { rHtml += item; rCount++; }
    else { pHtml += item; pCount++; }
  }

  // Add approval gates as items
  if (day.research && day.research.status === 'complete' && !day.approved && !day.skipped) {
    const score = day.topScore ? ` (${day.topScore}/10)` : '';
    rHtml = `<div class="kanban-item running" style="border-left:3px solid var(--accent)">
      <div class="ki-name">Awaiting Approval</div>
      <div class="ki-time">${day.topProduct ? esc(day.topProduct.split('—')[0]) : ''}${score}</div>
      <div style="margin-top:8px;display:flex;gap:8px">
        <button onclick="approveDay('${pipeline.date}')" class="pd-btn primary" style="font-size:0.7em;padding:4px 10px">Approve</button>
        <button onclick="skipDay('${pipeline.date}')" class="pd-btn secondary" style="font-size:0.7em;padding:4px 10px;color:var(--muted)">Skip</button>
      </div>
    </div>` + rHtml;
  }

  // Add needs_review gate as kanban item
  if (day.monitor && day.monitor.status === 'needs_review') {
    const reasons = (day.monitor.reviewReasons || []).map(r => {
      const passed = r.includes('PASS');
      return `<div style="font-size:0.7em;color:${passed ? 'var(--green)' : '#ff6b6b'}">${passed ? '&#10003;' : '&#10007;'} ${esc(r)}</div>`;
    }).join('');
    rHtml += `<div class="kanban-item running" style="border-left:3px solid #f5a623">
      <div class="ki-name">Needs Review</div>
      <div class="ki-time">${day.topProduct ? esc(day.topProduct.split('—')[0]) : ''}</div>
      ${reasons}
      <div style="margin-top:8px;display:flex;gap:8px">
        <button onclick="approveReview('${pipeline.date}')" class="pd-btn primary" style="font-size:0.7em;padding:4px 10px">Approve</button>
        <button onclick="rejectReview('${pipeline.date}')" class="pd-btn danger" style="font-size:0.7em;padding:4px 10px">Reject</button>
      </div>
    </div>`;
  }

  // Add deploy approval gate
  const debugDone = day.debug && day.debug.status === 'complete';
  const deployDone = day.deploy && day.deploy.status === 'complete';
  if (debugDone && !day.approvedForDeploy && !deployDone) {
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const buildDir = `${pipeline.date}-${slug}`;
    rHtml += `<div class="kanban-item running" style="border-left:3px solid var(--accent)">
      <div class="ki-name">Ready to Deploy</div>
      <div class="ki-time">${day.topProduct ? esc(day.topProduct.split('—')[0]) : ''}</div>
      <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
        <button onclick="launchAndTest('${buildDir}','${pipeline.date}')" class="pd-btn secondary" style="font-size:0.7em;padding:4px 10px">Test First</button>
        <button onclick="approveDeploy('${pipeline.date}')" class="pd-btn primary" style="font-size:0.7em;padding:4px 10px">Deploy</button>
      </div>
    </div>`;
  }

  pending.innerHTML = pHtml || '<div style="padding:8px;color:var(--muted);font-size:0.75em;text-align:center">—</div>';
  running.innerHTML = rHtml || '<div style="padding:8px;color:var(--muted);font-size:0.75em;text-align:center">—</div>';
  done.innerHTML = dHtml || '<div style="padding:8px;color:var(--muted);font-size:0.75em;text-align:center">—</div>';
  if (countEl) countEl.textContent = `${dCount}/${pCount + rCount + dCount}`;

  // Log activity entries for state changes
  addActivityFromPipeline(pipeline);
}

function addActivityFromPipeline(pipeline) {
  if (!pipeline.today) return;
  const day = pipeline.today;
  const product = day.topProduct || '';

  for (const s of STEPS) {
    const stepData = day[s] || {};
    if (stepData.status === 'running' || ['reviewing','improving','testing','redeploying'].includes(stepData.status)) {
      const key = `${s}-${stepData.status}`;
      if (!activityEntries.find(e => e.key === key)) {
        activityEntries.push({
          key, time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
          icon: '🔄', text: `<strong>${STEP_LABELS[s]}</strong> started`, cls: 'action'
        });
      }
    }
    if (stepData.status === 'complete') {
      const key = `${s}-complete`;
      if (!activityEntries.find(e => e.key === key)) {
        activityEntries.push({
          key, time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
          icon: '✅', text: `<strong>${STEP_LABELS[s]}</strong> complete`, cls: 'success'
        });
      }
    }
  }

  // Render activity log
  const logEl = document.getElementById('activityLog');
  const logCount = document.getElementById('logCount');
  if (activityEntries.length > 0) {
    logEl.innerHTML = activityEntries.slice(-20).reverse().map(e =>
      `<div class="log-entry ${e.cls || ''}"><span class="log-time">${e.time}</span><span class="log-icon">${e.icon}</span><span class="log-text">${e.text}</span></div>`
    ).join('');
  }
  if (logCount) logCount.textContent = activityEntries.length;
}

// ===== FEEDBACK FROM CARD =====
// ===== SKILL PROPOSALS =====
async function loadSkillQueue() {
  try {
    const res = await fetch('/api/skills/queue');
    const data = await res.json();
    const container = document.getElementById('skillQueue');
    const countEl = document.getElementById('skillCount');

    const pending = data.proposals.filter(p => p.status === 'proposed');
    if (countEl) countEl.textContent = pending.length;

    if (data.proposals.length === 0) {
      container.innerHTML = '<div class="skill-empty">No proposals yet. Next one in ~1 hour.</div>';
      return;
    }

    container.innerHTML = data.proposals.slice(0, 10).map(p => {
      const isPending = p.status === 'proposed';
      const statusHtml = p.status === 'generating' ? '<span class="skill-status generating">Generating...</span>'
        : p.status === 'deployed' ? '<span class="skill-status deployed">Deployed</span>'
        : p.status === 'approved' ? '<span class="skill-status generating">Queued</span>'
        : '';

      return `<div class="skill-proposal ${p.status === 'dismissed' ? 'dismissed' : ''}">
        <div class="skill-name">${esc(p.name)}</div>
        <div class="skill-desc">${esc(p.description)}</div>
        <div class="skill-meta">
          <span class="skill-agent-badge">${esc(p.agent)}</span>
          <span class="skill-priority-badge ${p.priority}">${p.priority}</span>
          ${statusHtml}
        </div>
        ${isPending ? `<div class="skill-actions">
          <button class="skill-btn approve" onclick="approveSkill('${p.id}')">Approve</button>
          <button class="skill-btn dismiss" onclick="dismissSkill('${p.id}')">Dismiss</button>
        </div>` : ''}
      </div>`;
    }).join('');
  } catch (e) { /* silent */ }
}

async function approveSkill(id) {
  await fetch(`/api/skills/${id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  loadSkillQueue();
}

async function dismissSkill(id) {
  await fetch(`/api/skills/${id}/dismiss`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  loadSkillQueue();
}

async function submitFeedbackFromCard() {
  const input = document.getElementById('feedbackInput');
  if (!input || !input.value.trim()) return;
  // Get today's date from pipeline
  try {
    const res = await fetch('/api/pipeline');
    const pipeline = await res.json();
    if (pipeline.date) {
      await fetch(`/api/pipeline/${pipeline.date}/feedback`, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ feedback: input.value.trim() })
      });
      const text = input.value.trim();
      input.value = '';
      input.placeholder = 'Sent! The control plane will route this next.';
      activityEntries.push({
        key: `feedback-${Date.now()}`,
        time: new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
        icon: '💬', text: `Feedback: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`, cls: ''
      });
      lastHash = '';
    }
  } catch (e) {}
}

// Kept for compatibility but no longer used as main task banner
function renderCurrentTask(pipeline) {
  const nameEl = document.getElementById('taskName');
  const detailEl = document.getElementById('taskDetail');

  if (!pipeline.today) {
    nameEl.textContent = 'Waiting for pipeline...';
    detailEl.textContent = 'The daily pipeline will start automatically between 6AM-10PM.';
    return;
  }

  const day = pipeline.today;
  const product = day.topProduct || (day.spec ? day.spec.productName : '') || '';
  const needsApproval = day.research && day.research.status === 'complete' && !day.approved && !day.skipped;

  if (day.skipped) {
    nameEl.textContent = 'Skipped';
    detailEl.innerHTML = `${day.skipReason || 'Skipped'}${product ? ` — ${esc(product)}` : ''}`;
  } else if (needsApproval) {
    const score = day.topScore ? ` (${day.topScore}/10)` : '';
    nameEl.textContent = 'Awaiting Approval';
    detailEl.innerHTML = `<strong>${esc(product || 'Research complete')}${score}</strong><br>
      <div style="margin-top:12px;display:flex;gap:10px">
        <button onclick="approveDay('${pipeline.date}')" class="pd-btn primary">Approve & Build</button>
        <button onclick="skipDay('${pipeline.date}')" class="pd-btn secondary" style="color:var(--muted)">Skip</button>
      </div>`;
  } else {
    const running = STEPS.find(s => day[s] && day[s].status === 'running');
    const waiting = STEPS.find(s => day[s] && day[s].status === 'waiting');
    const allDone = day.deploy && day.deploy.status === 'complete';
    const debugDone = day.debug && day.debug.status === 'complete';
    const needsDeployApproval = debugDone && !day.approvedForDeploy && !allDone;
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const buildDir = `${pipeline.date}-${slug}`;
    const landingDir = day.landingPage && day.landingPage.dir ? day.landingPage.dir : '';
    const hasLanding = day.landingPage && day.landingPage.status === 'complete';

    const iterating = day.iterate && ['reviewing','improving','testing','redeploying','review_next','pending'].includes(day.iterate.status);
    const iterComplete = day.iterate && day.iterate.status === 'complete';
    const iterPaused = day.iterate && day.iterate.status === 'paused';
    const iterNum = day.iterate ? (day.iterate.iteration || 0) : 0;
    const iterStatus = day.iterate ? day.iterate.status : '';
    const iterImprovement = day.iterate ? day.iterate.currentImprovement : '';

    if (allDone && (iterating || iterComplete || iterPaused)) {
      const statusLabels = { reviewing:'Reviewing code...', improving:'Making improvement...', testing:'Running tests...', redeploying:'Deploying update...', review_next:'Starting next review...', pending:'Starting...' };
      const statusText = iterComplete ? 'All improvements done' : iterPaused ? 'Paused' : (statusLabels[iterStatus] || iterStatus);

      nameEl.textContent = iterComplete ? `${product} — Polished` : `Improving (v${iterNum + 1})`;
      detailEl.innerHTML = `
        <div class="iterate-banner">
          <div class="iterate-status">
            <span>${esc(statusText)}</span>
            <span class="iterate-counter">iteration ${iterNum}${iterComplete ? '' : '/10'}</span>
          </div>
          ${iterImprovement ? `<div class="iterate-current">Current: ${esc(iterImprovement.slice(0, 120))}</div>` : ''}
          <div class="iterate-actions">
            <a href="#" onclick="openProduct('${pipeline.date}');return false" class="pd-btn secondary">View Product</a>
            ${iterPaused ? `<button onclick="iterateResume('${pipeline.date}')" class="pd-btn primary">Resume Improving</button>` : ''}
            ${iterating ? `<button onclick="iteratePause('${pipeline.date}')" class="pd-btn secondary" style="color:var(--muted)">Pause</button>` : ''}
          </div>
          <div class="iterate-feedback">
            <textarea id="feedbackInput" placeholder="Describe what the factory should fix or improve..." rows="2"></textarea>
            <button onclick="submitFeedback('${pipeline.date}')" class="pd-btn primary" style="font-size:0.8em">Send Feedback</button>
          </div>
        </div>`;
    } else if (allDone) {
      nameEl.textContent = product || 'Deployed';
      detailEl.innerHTML = `All steps finished. <a href="#" onclick="openProduct('${pipeline.date}');return false" style="color:var(--green)">View product →</a>`;
    } else if (needsDeployApproval) {
      nameEl.textContent = 'Ready to Test';
      detailEl.innerHTML = `
        <div class="review-banner">
          <strong>${esc(product)}</strong> — Built and reviewed. Test it before deploying.
          <div class="review-actions">
            <button class="pd-btn secondary" onclick="launchAndTest('${buildDir}','${pipeline.date}')">Launch & Test Product</button>
            ${hasLanding ? `<a href="/${landingDir}/index.html" target="_blank" class="pd-btn secondary">Preview Landing Page</a>` : ''}
            <a href="#" onclick="openProduct('${pipeline.date}');return false" class="pd-btn secondary" style="color:var(--muted)">View Debug Report</a>
          </div>
          <div id="testProductFrame" class="test-frame-container"></div>
          <div class="review-verdict">
            <button onclick="approveDeploy('${pipeline.date}')" class="pd-btn primary">Approve & Deploy</button>
            <button onclick="rejectDeploy('${pipeline.date}')" class="pd-btn danger">Reject — Needs Work</button>
          </div>
        </div>`;
    } else if (day.monitor && day.monitor.status === 'needs_review') {
      const mon = day.monitor || {};
      const demandScore = mon.demandScore || 0;
      const scoreThreshold = mon.scoreThreshold || 60;
      const reasons = mon.reviewReasons || [];

      nameEl.textContent = 'Needs Review — Edge Case';

      const reasonsHtml = reasons.map(r => {
        const passed = r.includes('PASS');
        const color = passed ? 'var(--green)' : '#ff6b6b';
        const icon = passed ? '&#10003;' : '&#10007;';
        return `<div style="font-size:0.8em;color:${color};padding:2px 0">${icon} ${esc(r)}</div>`;
      }).join('');

      detailEl.innerHTML = `
        <div style="border-left:3px solid #f5a623;padding-left:12px">
          <strong>${esc(product)}</strong> — Some promotion criteria not met
          <div style="margin-top:8px">${reasonsHtml}</div>
          <div style="margin-top:8px;font-size:0.75em;color:var(--muted)">
            Demand Score: ${demandScore}/${scoreThreshold} &middot;
            ${mon.signups || 0} signups &middot; ${mon.pageViews || 0} views &middot;
            ${mon.repliesOrClicks || 0} replies &middot; ${mon.pilotInterests || 0} pilot &middot;
            ${mon.bookedCalls || 0} calls
          </div>
          <div style="margin-top:12px;display:flex;gap:10px">
            <button onclick="approveReview('${pipeline.date}')" class="pd-btn primary">Approve Anyway</button>
            <button onclick="rejectReview('${pipeline.date}')" class="pd-btn danger">Reject</button>
          </div>
        </div>`;
    } else if (waiting) {
      const mon = day.monitor || {};
      const demandScore = mon.demandScore || 0;
      const scoreThreshold = mon.scoreThreshold || 60;
      const signups = mon.signups || 0;
      const bd = mon.scoreBreakdown || {};
      const reasons = mon.reviewReasons || [];

      nameEl.textContent = `Validating — Demand Score: ${demandScore}/${scoreThreshold}`;

      const barStyle = 'height:6px;border-radius:3px;overflow:hidden;background:rgba(255,255,255,0.06);margin-top:2px';
      const fillStyle = (pct) => `height:100%;width:${Math.min(pct,100)}%;background:var(--green);transition:width 0.3s`;
      const sigRow = (label, val, max) => `<div style="display:flex;align-items:center;gap:8px;font-size:0.75em;color:var(--muted)">
        <span style="width:70px">${label}</span>
        <div style="flex:1;${barStyle}"><div style="${fillStyle((val/max)*100)}"></div></div>
        <span style="width:40px;text-align:right">${val}/${max}</span></div>`;

      const reasonsHtml = reasons.length > 0
        ? `<div style="margin-top:8px;border-top:1px solid rgba(255,255,255,0.06);padding-top:8px">
            ${reasons.map(r => {
              const passed = r.includes('PASS');
              const color = passed ? 'var(--green)' : 'var(--muted)';
              return `<div style="font-size:0.75em;color:${color}">${passed ? '&#10003;' : '&#10007;'} ${esc(r)}</div>`;
            }).join('')}
          </div>`
        : '';

      detailEl.innerHTML = `<strong>${esc(product)}</strong> — Collecting demand signals<br>
        <div style="margin-top:8px;background:rgba(255,255,255,0.06);border-radius:6px;height:10px;overflow:hidden">
          <div style="height:100%;width:${Math.min((demandScore/scoreThreshold)*100,100)}%;background:var(--green);transition:width 0.3s"></div>
        </div>
        <div style="margin-top:10px;display:flex;flex-direction:column;gap:4px">
          ${sigRow('Volume', bd.volume || 0, 15)}
          ${sigRow('Sources', bd.sourceQuality || 0, 15)}
          ${sigRow('Convert', bd.conversion || 0, 15)}
          ${sigRow('Replies', bd.replyRate || 0, 20)}
          ${sigRow('Pilot', bd.pilotInterest || 0, 15)}
          ${sigRow('Calls', bd.bookedCalls || 0, 20)}
        </div>
        ${reasonsHtml}
        <div style="margin-top:8px;font-size:0.75em;color:var(--muted)">${signups} signups · ${mon.pageViews || 0} views · ${mon.repliesOrClicks || 0} replies · ${mon.pilotInterests || 0} pilot · ${mon.bookedCalls || 0} calls</div>
        <div style="margin-top:12px"><a href="#" onclick="openProduct('${pipeline.date}');return false" class="pd-btn secondary" style="font-size:0.8em">View Product</a></div>`;
    } else if (running) {
      nameEl.textContent = STEP_LABELS[running];
      let detail = product || '';
      if (day[running].startTime) detail += (detail ? ' — ' : '') + elapsed(day[running].startTime) + ' elapsed';
      detailEl.textContent = detail;
    } else {
      nameEl.textContent = product || 'Pipeline idle';
      detailEl.innerHTML = product ? `<a href="#" onclick="openProduct('${pipeline.date}');return false" style="color:var(--green)">View product →</a>` : '';
    }
  }
}

// renderPipeline kept as alias for product detail views
function renderPipeline(pipeline) { renderPipelineMini(pipeline); }

// ===== LIVE AGENTS — show real-time work output =====
let lastLogSizes = {}; // track log sizes to detect new content
let activeRunControls = {};

async function showAgentTranscript(type, runId) {
  try {
    const res = await fetch(`/api/agents/${type}/transcript?runId=${encodeURIComponent(runId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load transcript');
    alert(data.transcript || 'No transcript available yet.');
  } catch (error) {
    alert(`Transcript error: ${error.message}`);
  }
}

async function stopAgentRun(type, runId) {
  if (!confirm(`Stop ${type} run ${runId}?`)) return;
  try {
    const res = await fetch(`/api/agents/${type}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to stop run');
    await refreshAfterAction();
  } catch (error) {
    alert(`Stop failed: ${error.message}`);
  }
}

function inferRunProductDate(agent) {
  if (agent && agent.date) return agent.date;
  const runId = String((agent && agent.runId) || '');
  const match = runId.match(/(\d{4}-\d{2}-\d{2}(?:-\d+)?)/);
  return match ? match[1] : null;
}

async function renderLiveAgents(agentsData) {
  const container = document.getElementById('liveAgents');
  const idle = document.getElementById('idleMessage');

  const currentRunning = {};
  let anyRunning = false;

  const runningAgents = Object.entries(agentsData.runsByType || {}).flatMap(([type, runs]) =>
    (runs || [])
      .filter(agent => agent && agent.status === 'running')
      .map(agent => [type, agent])
  );

  if (runningAgents.length === 0) {
    for (const [key, agent] of Object.entries(agentsData.agents || {})) {
      if (agent && agent.status === 'running') runningAgents.push([key, agent]);
    }
  }

  for (const [key, agent] of runningAgents) {
    if (!agent || agent.status !== 'running') continue;
    anyRunning = true;
    const runKey = agent.runId || agent.label || `${key}-${agent.startTime || 'unknown'}`;
    currentRunning[runKey] = true;

    const id = `la-${runKey}`;
    let el = document.getElementById(id);

    // Create card if new
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'live-agent';
      el.innerHTML = `
        <div class="la-header">
          <div class="la-left">
            <div class="la-pulse"></div>
            <span class="la-name">${AGENT_EMOJIS[key] || '🤖'} ${esc(AGENT_NAMES[key] || key)}</span>
            <span class="la-run-badge">${esc(agent.runId || agent.label || 'run')}</span>
          </div>
          <span class="la-elapsed">${elapsed(agent.startTime)}</span>
        </div>
        <div class="la-task-label">${esc(agent.task || '')}</div>
        <div class="la-meta" id="la-meta-${runKey}"></div>
        <div class="la-actions" id="la-actions-${runKey}"></div>
        <div class="la-body" id="la-body-${runKey}">
          <div class="la-line latest">Starting up...</div>
          <span class="la-cursor">|</span>
        </div>`;
      container.appendChild(el);
      lastLogSizes[agent.label] = 0;
    }

    // Update elapsed
    const elapsedEl = el.querySelector('.la-elapsed');
    if (elapsedEl) elapsedEl.textContent = elapsed(agent.startTime);
    const metaEl = document.getElementById(`la-meta-${runKey}`);
    const linkedDate = inferRunProductDate(agent);
    if (metaEl) {
      const artifact = agent.expectedArtifact;
      const reconciliation = agent.reconciliation;
      const reconLine = reconciliation
        ? ` · Run: <span class="la-recon ${esc(reconciliation.state)}">${esc(reconciliation.state)}</span>${reconciliation.detail ? ` <span class="la-recon-detail">${esc(reconciliation.detail)}</span>` : ''}`
        : '';
      const artifactLine = artifact
        ? ` · Artifact: <span class="${artifact.exists ? 'la-artifact ok' : 'la-artifact pending'}">${artifact.exists ? 'ready' : 'waiting'}</span>${artifact.path ? ` <span class="la-artifact-path">${esc(artifact.path)}</span>` : ''}`
        : '';
      metaEl.innerHTML = linkedDate
        ? `Product: <a class="la-link" onclick="openProduct('${esc(linkedDate)}')">${esc(linkedDate)}</a>${reconLine}${artifactLine}`
        : `Run context: ${esc(agent.context || 'general')}${reconLine}${artifactLine}`;
    }
    const actionsEl = document.getElementById(`la-actions-${runKey}`);
    if (actionsEl && activeRunControls[runKey] !== agent.runId) {
      activeRunControls[runKey] = agent.runId;
      actionsEl.innerHTML = `
        <button class="la-btn" onclick="showAgentTranscript('${esc(key)}','${esc(agent.runId || '')}')">Transcript</button>
        <button class="la-btn danger" onclick="stopAgentRun('${esc(key)}','${esc(agent.runId || '')}')">Stop</button>
      `;
    }

    // Fetch the actual agent log (real work output)
    if (agent.label) {
      try {
        const res = await fetch(`/api/logs/${agent.label}`);
        const data = await res.json();
        const body = document.getElementById(`la-body-${runKey}`);

        if (body && data.exists && data.log && data.size > 0) {
          // Only update if log has grown
          if (data.size !== lastLogSizes[agent.label]) {
            lastLogSizes[agent.label] = data.size;

            // Parse log into meaningful lines, highlight actions
            const lines = data.log.split('\n').filter(l => l.trim());
            const formatted = lines.slice(-30).map((line, i) => {
              const isLast = i === lines.slice(-30).length - 1;
              const cls = isLast ? 'latest' : '';

              // Detect action types from log content
              if (/^(reading|Reading|read)\s/i.test(line)) return `<div class="la-line ${cls}"><span class="la-icon read">📖</span>${esc(line)}</div>`;
              if (/^(writing|Writing|wrote|Wrote|creat|Creat)/i.test(line)) return `<div class="la-line ${cls}"><span class="la-icon write">✏️</span>${esc(line)}</div>`;
              if (/^(fix|Fix|updat|Updat|chang|Chang|replac|Replac|add|Add|remov|Remov)/i.test(line)) return `<div class="la-line ${cls}"><span class="la-icon edit">🔧</span>${esc(line)}</div>`;
              if (/^#+\s/.test(line)) return `<div class="la-line section ${cls}">${esc(line.replace(/^#+\s*/, ''))}</div>`;
              if (/^(\d+\.\s|\-\s|\*\s)/.test(line)) return `<div class="la-line ${cls}"><span class="la-icon">→</span>${esc(line.replace(/^[\d\.\-\*]+\s*/, ''))}</div>`;
              if (/✅|✓|PASS|complete|done|success/i.test(line)) return `<div class="la-line done-line ${cls}"><span class="la-icon">✅</span>${esc(line)}</div>`;
              if (/❌|✗|FAIL|error|broke/i.test(line)) return `<div class="la-line error-line ${cls}"><span class="la-icon">❌</span>${esc(line)}</div>`;
              if (/^\*\*/.test(line)) return `<div class="la-line bold ${cls}">${esc(line.replace(/\*\*/g, ''))}</div>`;
              return `<div class="la-line ${cls}">${esc(line)}</div>`;
            }).join('');

            body.innerHTML = formatted + '<span class="la-cursor">|</span>';
            body.scrollTop = body.scrollHeight;
          }
        } else if (body) {
          // No log yet — try activity endpoint as fallback
          try {
            const actRes = await fetch(`/api/agents/${agent.label}/activity`);
            const actData = await actRes.json();
            if (actData.activities && actData.activities.length > 0) {
              const icons = { search:'🔎', fetch:'🌐', read:'📖', write:'✏️', section:'→', command:'⚡', debug:'🔧', done:'✅', error:'❌', status:'·' };
              body.innerHTML = actData.activities.slice(-12).map((a, i) => {
                const isLast = i === actData.activities.slice(-12).length - 1;
                return `<div class="la-line ${isLast ? 'latest' : ''}">${icons[a.type] || '·'} ${esc(a.text)}</div>`;
              }).join('') + (actData.done ? '' : '<span class="la-cursor">|</span>');
              body.scrollTop = body.scrollHeight;
            }
          } catch (e) {}
        }
      } catch (e) { /* silent */ }
    }
  }

  // Remove agents that stopped — animate out then remove
  for (const key of Object.keys(knownAgents)) {
    if (!currentRunning[key]) {
      const el = document.getElementById(`la-${key}`);
      if (el && !el.classList.contains('exiting')) {
        const pulse = el.querySelector('.la-pulse');
        if (pulse) { pulse.className = 'la-done-dot'; }
        const body = el.querySelector('.la-body');
        if (body) {
          const cursor = body.querySelector('.la-cursor');
          if (cursor) cursor.remove();
          const lastLine = body.querySelector('.la-line.latest');
          if (lastLine) lastLine.classList.remove('latest');
          body.innerHTML += '<div class="la-line done-line"><span class="la-icon">✅</span> Done</div>';
        }

        el.classList.add('exiting');
        setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 5000);
      }
      delete knownAgents[key];
      delete activeRunControls[key];
    }
  }

  // Track current
  for (const key of Object.keys(currentRunning)) {
    knownAgents[key] = true;
  }

  // Show/hide idle message
  idle.style.display = anyRunning ? 'none' : '';
}

// ===== SIDEBAR PRODUCTS =====
function renderSidebarProducts(pipeline) {
  const el = document.getElementById('sidebarProducts');
  if (!pipeline.allDays || pipeline.allDays.length === 0) { el.innerHTML = ''; return; }

  el.innerHTML = '<div class="sp-label">Products</div>' +
    pipeline.allDays.map(date => {
      const day = date === pipeline.date ? pipeline.today : null;
      const name = day && day.topProduct ? day.topProduct : date;
      const status = getProductStatus(day);
      const shortName = name.length > 28 ? name.split('—')[0].trim() : name;
      const isActive = currentProductDate === date;

      return `<div class="sp-item ${isActive ? 'active' : ''}" id="sp-${date}" onclick="openProduct('${date}')">
        <div class="sp-dot ${status.cls}"></div>
        <div class="sp-info">
          <div class="sp-name">${esc(shortName)}</div>
          <div class="sp-date">${date}</div>
        </div>
      </div>`;
    }).join('');
}

// ================================================================
// PRODUCTS PAGE
// ================================================================
// ================================================================
// SKILLS TAB
// ================================================================

async function loadSkillsPage() {
  const container = document.getElementById('skillsPage');
  try {
    const res = await fetch('/api/skills/all');
    const data = await res.json();

    const routeCount = data.routes ? data.routes.length : 0;
    const totalCount = data.agents.length + data.workflows.length + data.scripts.length +
                       data.installed.length + data.proposals.length + routeCount;

    let html = `
      <div class="products-page-header">
        <h2>Skills &amp; Capabilities</h2>
        <span class="products-page-count">${totalCount} total</span>
      </div>`;

    // Agents section
    if (data.agents.length > 0) {
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon agent-icon">A</span>
          <span class="skills-section-title">Agents</span>
          <span class="skills-section-count">${data.agents.length}</span>
        </div>
        <div class="skills-grid">`;
      for (const a of data.agents) {
        html += `<div class="skill-card">
          <div class="skill-card-top">
            <span class="skill-card-dot agent-dot"></span>
            <span class="skill-card-name">${esc(a.name)}</span>
            <span class="skill-card-type-badge agent-badge">agent</span>
          </div>
          ${a.role ? `<div class="skill-card-role">${esc(a.role)}</div>` : ''}
          ${a.description ? `<div class="skill-card-desc">${esc(a.description)}</div>` : ''}
        </div>`;
      }
      html += `</div></div>`;
    }

    // Installed Skills section
    if (data.installed.length > 0) {
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon installed-icon">+</span>
          <span class="skills-section-title">Installed Skills</span>
          <span class="skills-section-count">${data.installed.length}</span>
        </div>
        <div class="skills-grid">`;
      for (const s of data.installed) {
        html += `<div class="skill-card">
          <div class="skill-card-top">
            <span class="skill-card-dot installed-dot"></span>
            <span class="skill-card-name">${esc(s.name)}</span>
            <span class="skill-card-type-badge installed-badge">installed</span>
          </div>
          ${s.description ? `<div class="skill-card-desc">${esc(s.description)}</div>` : ''}
        </div>`;
      }
      html += `</div></div>`;
    }

    // Skill Proposals section
    if (data.proposals.length > 0) {
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon proposal-icon">?</span>
          <span class="skills-section-title">Skill Proposals</span>
          <span class="skills-section-count">${data.proposals.length}</span>
        </div>
        <div class="skills-grid">`;
      for (const p of data.proposals) {
        const statusCls = p.status === 'deployed' ? 'deployed' : p.status === 'generating' ? 'generating' : 'pending';
        html += `<div class="skill-card">
          <div class="skill-card-top">
            <span class="skill-card-dot ${statusCls}-dot"></span>
            <span class="skill-card-name">${esc(p.name)}</span>
            <span class="skill-card-type-badge ${statusCls}-badge">${esc(p.status)}</span>
          </div>
          ${p.description ? `<div class="skill-card-desc">${esc(p.description)}</div>` : ''}
          <div class="skill-card-meta">
            ${p.agent ? `<span class="skill-card-agent">Agent: ${esc(p.agent)}</span>` : ''}
            ${p.priority ? `<span class="skill-card-priority priority-${p.priority}">${esc(p.priority)}</span>` : ''}
          </div>
        </div>`;
      }
      html += `</div></div>`;
    }

    // Workflows section
    if (data.workflows.length > 0) {
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon workflow-icon">W</span>
          <span class="skills-section-title">Workflows</span>
          <span class="skills-section-count">${data.workflows.length}</span>
        </div>
        <div class="skills-grid">`;
      for (const w of data.workflows) {
        html += `<div class="skill-card">
          <div class="skill-card-top">
            <span class="skill-card-dot workflow-dot"></span>
            <span class="skill-card-name">${esc(w.name)}</span>
            <span class="skill-card-type-badge workflow-badge">workflow</span>
          </div>
          <div class="skill-card-desc">${esc(w.file)}</div>
        </div>`;
      }
      html += `</div></div>`;
    }

    // Scripts section
    if (data.scripts.length > 0) {
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon script-icon">&gt;</span>
          <span class="skills-section-title">Scripts</span>
          <span class="skills-section-count">${data.scripts.length}</span>
        </div>
        <div class="skills-grid">`;
      for (const s of data.scripts) {
        const sizeLabel = s.size > 10000 ? `${(s.size / 1024).toFixed(1)} KB` : `${s.size} B`;
        html += `<div class="skill-card">
          <div class="skill-card-top">
            <span class="skill-card-dot script-dot"></span>
            <span class="skill-card-name">${esc(s.name)}</span>
            <span class="skill-card-type-badge script-badge">${sizeLabel}</span>
          </div>
          ${s.description ? `<div class="skill-card-desc">${esc(s.description)}</div>` : ''}
        </div>`;
      }
      html += `</div></div>`;
    }

    // API Routes section
    if (data.routes && data.routes.length > 0) {
      const getRoutes = data.routes.filter(r => r.method === 'GET');
      const postRoutes = data.routes.filter(r => r.method === 'POST');
      html += `<div class="skills-section">
        <div class="skills-section-header">
          <span class="skills-section-icon route-icon">/</span>
          <span class="skills-section-title">API Routes</span>
          <span class="skills-section-count">${data.routes.length}</span>
        </div>
        <div class="routes-columns">
          <div class="routes-col">
            <div class="routes-col-label get-label">GET <span class="routes-col-count">${getRoutes.length}</span></div>
            <div class="routes-list">`;
      for (const r of getRoutes) {
        html += `<div class="route-item">
          <span class="route-method get">GET</span>
          <span class="route-path">${esc(r.path)}</span>
        </div>`;
      }
      html += `</div></div>
          <div class="routes-col">
            <div class="routes-col-label post-label">POST <span class="routes-col-count">${postRoutes.length}</span></div>
            <div class="routes-list">`;
      for (const r of postRoutes) {
        html += `<div class="route-item">
          <span class="route-method post">POST</span>
          <span class="route-path">${esc(r.path)}</span>
        </div>`;
      }
      html += `</div></div></div></div>`;
    }

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<p class="muted">Failed to load skills: ${esc(err.message)}</p>`;
  }
}

async function loadProductsPage() {
  const container = document.getElementById('productsPage');
  try {
    const res = await fetch('/api/pipeline');
    const pipeline = await res.json();

    if (!pipeline.allDays || pipeline.allDays.length === 0) {
      container.innerHTML = '<p class="muted">No products yet.</p>';
      return;
    }

    let cards = '';
    for (const date of pipeline.allDays) {
      const dayRes = await fetch(`/api/pipeline/${date}`);
      const day = await dayRes.json();
      if (!day) continue;

      const name = day.topProduct || (day.spec ? day.spec.productName : date);
      const status = getProductStatus(day);
      const pips = STEPS.map(s => {
        let st = day[s] ? day[s].status || 'pending' : 'pending';
        if (st === 'waiting') st = 'running';
        if (st === 'gate_passed') st = 'complete';
        return `<div class="product-card-pip ${st}"></div>`;
      }).join('');

      cards += `<div class="product-card" onclick="openProduct('${date}')">
        <div class="product-card-left">
          <div class="product-card-dot ${status.cls}"></div>
          <div class="product-card-info">
            <div class="product-card-name">${esc(name)}</div>
            <div class="product-card-date">${date}</div>
          </div>
        </div>
        <div class="product-card-steps">${pips}</div>
        <span class="product-card-status ${status.cls}">${status.label}</span>
      </div>`;
    }

    container.innerHTML = `<div class="products-page-header">
      <h2>All Products</h2>
      <span class="products-page-count">${pipeline.allDays.length} products</span>
    </div>${cards}`;
  } catch (e) { container.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

// ================================================================
// PRODUCT DETAIL
// ================================================================
async function loadProductDetail(date) {
  const container = document.getElementById('productDetail');
  container.innerHTML = '<p class="muted">Loading...</p>';

  try {
    const [dayRes, companyRes] = await Promise.all([
      fetch(`/api/pipeline/${date}`),
      fetch('/api/company-overview').catch(() => null)
    ]);
    const day = await dayRes.json();
    if (!day) { container.innerHTML = '<p class="muted">Not found.</p>'; return; }
    let companyData = null;
    try {
      companyData = companyRes && companyRes.ok ? await companyRes.json() : null;
    } catch (_) {}
    const companyProduct = companyData && Array.isArray(companyData.products)
      ? companyData.products.find((product) => product.date === date)
      : null;
    const companyPriority = companyData && Array.isArray(companyData.iterationPriority)
      ? companyData.iterationPriority.find((item) => item.date === date)
      : null;

    const name = day.topProduct || (day.spec ? day.spec.productName : date);
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const buildDir = `${date}-${slug}`;
    const status = getProductStatus(day);

    const pips = STEPS.map(s => {
      let st = day[s] ? day[s].status || 'pending' : 'pending';
      if (st === 'waiting') st = 'running';
      if (st === 'gate_passed') st = 'complete';
      return `<div class="pd-pip"><div class="pd-pip-bar ${st}"></div><div class="pd-pip-label">${STEP_LABELS[s]}</div></div>`;
    }).join('');

    const hasLanding = day.landingPage && day.landingPage.status === 'complete';
    const hasProduct = day.build && day.build.status === 'complete';
    const debugDone = day.debug && day.debug.status === 'complete';
    const needsDeployApproval = debugDone && !day.approvedForDeploy;
    const landingDir = day.landingPage && day.landingPage.dir ? day.landingPage.dir : `products/${buildDir}/landing`;
    const iterationTheme = day.iterate && day.iterate.priorityActionClass ? day.iterate.priorityActionClass : 'core_experience';
    const iterationRecommendation = day.iterate && day.iterate.priorityRecommendation
      ? day.iterate.priorityRecommendation
      : 'Monitor signals and improve the core experience based on real user friction.';
    const iterationStrategyNote = day.iterate && day.iterate.priorityStrategyNote
      ? day.iterate.priorityStrategyNote
      : (companyPriority && companyPriority.strategyNote ? companyPriority.strategyNote : '');
    const iterationImpact = day.iterate && day.iterate.kpiImpact ? day.iterate.kpiImpact : null;
    const iterationThemeHistory = day.iterate && Array.isArray(day.iterate.themeHistory) ? day.iterate.themeHistory.slice(-5) : [];
    const usage = (companyPriority && companyPriority.usage) || (companyProduct && companyProduct.usage) || day.usage || null;
    const featureSignals = (companyPriority && companyPriority.featureSignals) || null;
    const communitySnapshot = (companyPriority && companyPriority.communitySnapshot) || (companyProduct && companyProduct.communitySnapshot) || null;
    const competitorSnapshot = (companyPriority && companyPriority.competitorSnapshot) || (companyProduct && companyProduct.competitorSnapshot) || null;
    const pricingRecommendation = (companyPriority && companyPriority.pricingRecommendation) || null;
    const pricingHistory = (companyPriority && companyPriority.pricingHistory) || [];
    const pricingImpact = (companyPriority && companyPriority.pricingImpact) || null;
    const pricingImpactSignal = (companyPriority && companyPriority.pricingImpactSignal) || 0;
    const briefPricing = (companyPriority && companyPriority.briefPricing) || null;
    const pricingDraft = (companyProduct && companyProduct.pricingDraft) || (companyPriority && companyPriority.pricingDraft) || null;
    const pricingTask = (companyPriority && companyPriority.pricingTask) || (companyProduct && companyProduct.pricingTask) || null;
    const redesignPlan = (companyPriority && companyPriority.redesignPlan) || (companyProduct && companyProduct.redesignPlan) || null;
    const deployVerification = (companyPriority && companyPriority.deployVerification) || (companyProduct && companyProduct.deployVerification) || null;
    const deployVerificationRun = (companyPriority && companyPriority.deployVerificationRun) || (companyProduct && companyProduct.deployVerificationRun) || null;
    const deployVerificationResult = (companyPriority && companyPriority.deployVerificationResult) || (companyProduct && companyProduct.deployVerificationResult) || null;
    const deployVerificationMemory = (companyPriority && companyPriority.deployVerificationMemory) || (companyProduct && companyProduct.deployVerificationMemory) || null;
    const deployDiagnosticsBase = (companyPriority && companyPriority.deployDiagnostics) || (companyProduct && companyProduct.deployDiagnostics) || null;
    const deployDiagnostics = deployDiagnosticsBase ? { ...deployDiagnosticsBase, date } : null;
    const buildContract = (companyPriority && companyPriority.buildContract) || (companyProduct && companyProduct.buildContract) || null;
    const buildContractDrift = (companyPriority && companyPriority.buildContractDrift) || (companyProduct && companyProduct.buildContractDrift) || null;
    const deployAgentLogs = (companyPriority && companyPriority.deployAgentLogs) || (companyProduct && companyProduct.deployAgentLogs) || [];
    const revenueSignal = (companyPriority && companyPriority.revenue) || (companyProduct && companyProduct.revenueSignal) || { count: 0, mrr: 0 };
    const lifecycle = (companyPriority && companyPriority.lifecycle) || (companyProduct && companyProduct.lifecycle) || null;
    const pricingActionPayload = encodeURIComponent(JSON.stringify({
      date,
      slug,
      productName: name,
      band: pricingRecommendation && pricingRecommendation.band,
      targetPrice: pricingRecommendation && pricingRecommendation.targetPrice,
      currentPrice: pricingRecommendation && pricingRecommendation.currentPrice || null,
      mode: pricingRecommendation && pricingRecommendation.mode || 'metadata_only',
      confidence: pricingRecommendation && pricingRecommendation.confidence,
      reasons: pricingRecommendation && pricingRecommendation.reasons || [],
      strategyNote: pricingRecommendation && pricingRecommendation.strategyNote || '',
      switchedFrom: pricingRecommendation && pricingRecommendation.switchedFrom || null,
      draft: pricingDraft || null
    }));
    let actions = '';
    if (hasLanding) actions += `<a href="/${landingDir}/index.html" target="_blank" class="pd-btn secondary">Landing Page</a>`;
    if (hasProduct) actions += `<button class="pd-btn secondary" onclick="launchProduct('${buildDir}','${date}')">Launch Product</button>`;
    if (needsDeployApproval) actions += `<button onclick="approveDeploy('${date}')" class="pd-btn primary">Approve Deploy</button>`;

    const hasStep = s => day[s] && (day[s].status === 'complete' || day[s].status === 'running' || day[s].status === 'waiting');
    const tabs = [
      { id:'research', label:'Research', show: true },
      { id:'marketingPlan', label:'Marketing Plan', show: hasStep('marketingPlan') },
      { id:'landingPage', label:'Landing Page', show: hasStep('landingPage') },
      { id:'content', label:'Content', show: hasStep('content') },
      { id:'spec', label:'Spec', show: hasStep('spec') },
      { id:'build', label:'Build', show: hasStep('build') },
      { id:'debug', label:'Debug', show: hasStep('debug') },
      { id:'logs', label:'Logs', show: true },
    ].filter(t => t.show);

    container.innerHTML = `
      <button class="pd-back" onclick="switchTab('live')">← Back</button>
      <div class="pd-header">
        <div>
          <div class="pd-title">${esc(name)}</div>
          <div class="pd-meta">
            <span class="pd-date">${date}</span>
            <span class="product-card-status ${status.cls}">${status.label}</span>
          </div>
        </div>
        <div class="pd-actions" id="pd-actions-${date}">${actions}</div>
      </div>
      <div class="pd-theme-card" id="pd-contract-anchor">
        <div class="pd-theme-top">
          <span class="pd-theme-label">Iteration Theme</span>
          ${renderCpActionClass(iterationTheme)}
        </div>
        <div class="pd-theme-copy">${esc(iterationRecommendation)}</div>
        ${iterationStrategyNote ? `<div class="pd-theme-note">${esc(iterationStrategyNote)}</div>` : ''}
        ${renderCpUsageDropoff(usage, iterationTheme)}
        ${renderCpFeatureDiagnosis(featureSignals)}
        ${renderCpMarketPressure(communitySnapshot, competitorSnapshot)}
        ${renderCpPricingHint(pricingRecommendation, briefPricing)}
        ${['pricing_optimization', 'pricing_recovery'].includes(iterationTheme) ? renderCpPricingModeLine({ recommendation: pricingRecommendation }, pricingTask) : ''}
        ${['pricing_optimization', 'pricing_recovery'].includes(iterationTheme) ? renderCpPricingQuickActions({ recommendation: pricingRecommendation, task: pricingTask }, pricingActionPayload) : ''}
        ${['pricing_optimization', 'pricing_recovery'].includes(iterationTheme) ? `<div class="pd-theme-note">Revenue Ops</div>${renderCpRevenueSignal(revenueSignal)}${renderCpIterationLifecycle(revenueSignal, lifecycle)}` : ''}
        ${['pricing_optimization', 'pricing_recovery'].includes(iterationTheme) ? renderCpPricingHistory(pricingHistory, pricingRecommendation) : ''}
        ${renderCpPricingPriorityImpact(pricingImpact, pricingImpactSignal)}
        ${['pricing_optimization', 'pricing_recovery'].includes(iterationTheme) ? renderCpPricingDraft(pricingDraft) : ''}
        ${iterationTheme === 'architecture_redesign' ? renderCpRedesignPlan(redesignPlan) : ''}
        ${renderCpContractStatus(buildContract, buildContractDrift, deployDiagnostics, false)}
        ${day.deploy && day.deploy.status === 'complete' ? renderCpDeployVerification(deployVerification, deployVerificationRun, deployVerificationResult, deployVerificationMemory, deployDiagnostics, deployAgentLogs, { date, slug, name }) : ''}
        ${usage ? `<div class="pd-theme-note">Feature Usage</div>${renderCpFeatureUsage(usage.featureUsage)}` : ''}
        ${renderCpThemeChecklist(iterationTheme)}
        ${renderCpKpiImpact(iterationImpact)}
        ${renderCpThemeHistory(iterationThemeHistory)}
      </div>
      <div class="pd-pipeline">${pips}</div>
      <div class="pd-tabs">
        ${tabs.map((t,i) => `<button class="pd-tab ${i===0?'active':''}" onclick="showPdPanel('${date}','${t.id}',this)">${t.label}</button>`).join('')}
      </div>
      ${tabs.map((t,i) => `<div class="pd-panel ${i===0?'active':''}" id="pd-${date}-${t.id}"></div>`).join('')}`;

    if (pendingProductFocus) {
      const sectionId = pendingProductFocus;
      pendingProductFocus = null;
      setTimeout(() => focusProductSection(sectionId), 0);
    }

    // Load first panel
    loadPdResearch(date);
  } catch (e) { container.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

function showPdPanel(date, panel, btn) {
  const c = document.getElementById('productDetail');
  c.querySelectorAll('.pd-tab').forEach(t => t.classList.remove('active'));
  c.querySelectorAll('.pd-panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  const el = document.getElementById(`pd-${date}-${panel}`);
  if (el) el.classList.add('active');

  const loaders = {
    research: loadPdResearch, spec: loadPdSpec, build: loadPdBuild,
    debug: loadPdDebug, marketingPlan: loadPdMarketing,
    landingPage: loadPdLandingPage, content: loadPdContent, logs: loadPdLogs,
  };
  if (loaders[panel]) loaders[panel](date);
}

// ===== DETAIL PANEL LOADERS =====

async function loadPdResearch(date) {
  const el = document.getElementById(`pd-${date}-research`);
  if (!el || el.dataset.loaded) return;
  try {
    const res = await fetch('/api/research');
    const all = await res.json();
    const data = all.reports ? all.reports.find(r => r.date === date) : null;

    if (!data || !data.painPoints || data.painPoints.length === 0) {
      el.innerHTML = '<p class="muted">No pain points found for this date.</p>'; el.dataset.loaded='1'; return;
    }

    el.innerHTML = (data.summary ? `<div class="pd-summary-card">${esc(data.summary)}</div><br>` : '') +
      data.painPoints.map(pp => {
        const cls = pp.score >= 7 ? 'high' : pp.score >= 5 ? 'mid' : 'low';
        const id = `ppd-${date}-${pp.rank}`;
        return `<div class="pd-pp">
          <div class="pd-pp-top">
            <span class="pd-pp-rank">#${pp.rank}</span>
            <span class="pd-pp-name">${esc(pp.name)}</span>
            <span class="pd-pp-score ${cls}">${pp.score}</span>
          </div>
          <div class="pd-pp-desc">${esc(pp.problem)}</div>
          ${(pp.market||pp.solution) ? `<button class="pd-expand-btn" onclick="document.getElementById('${id}').classList.toggle('open')">Details</button>
            <div class="pd-pp-detail" id="${id}">
              ${pp.market ? `<h4>Market</h4>${esc(pp.market)}` : ''}
              ${pp.solution ? `<h4>AI Solution</h4>${esc(pp.solution)}` : ''}
              ${pp.nextStep ? `<h4>Next Step</h4>${esc(pp.nextStep)}` : ''}
            </div>` : ''}
        </div>`;
      }).join('') +
      (data.topRecommendation ? `<div class="pd-summary-card"><strong>Top pick:</strong> ${esc(data.topRecommendation)}</div>` : '');
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function loadPdSpec(date) {
  const el = document.getElementById(`pd-${date}-spec`);
  if (!el || el.dataset.loaded) return;
  try {
    const res = await fetch(`/api/spec/${date}`);
    if (!res.ok) { el.innerHTML = '<p class="muted">Spec not written yet.</p>'; return; }
    const data = await res.json();
    el.innerHTML = `<pre class="pd-pre">${esc(data.content)}</pre>`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function loadPdBuild(date) {
  const el = document.getElementById(`pd-${date}-build`);
  if (!el || el.dataset.loaded) return;
  try {
    const dayRes = await fetch(`/api/pipeline/${date}`);
    const day = await dayRes.json();
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const buildDir = `${date}-${slug}`;
    const res = await fetch(`/api/builds/${buildDir}`);
    const data = await res.json();

    if (!data.exists || data.files.length === 0) { el.innerHTML = '<p class="muted">No build files yet.</p>'; return; }

    el.innerHTML = `<div class="pd-files">${data.files.map(f =>
      `<div class="pd-file-item" onclick="viewPdFile('${buildDir}','${f.path}','${date}')">
        <span>${fileIcon(f.path)}</span>
        <span class="pd-file-name">${esc(f.path)}</span>
        <span class="pd-file-size">${f.size > 1024 ? Math.round(f.size/1024)+'KB' : f.size+'B'}</span>
      </div>`).join('')}</div><div class="pd-file-preview" id="pd-preview-${date}"></div>`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function viewPdFile(buildDir, filePath, date) {
  const p = document.getElementById(`pd-preview-${date}`);
  if (!p) return;
  try {
    const res = await fetch(`/api/builds/${buildDir}/file?path=${encodeURIComponent(filePath)}`);
    const data = await res.json();
    p.innerHTML = `<div class="pd-file-preview-header">${esc(filePath)}</div><pre>${esc(data.content)}</pre>`;
    p.classList.add('open');
  } catch (e) { p.innerHTML = '<p class="muted">Failed.</p>'; }
}

async function loadPdDebug(date) {
  const el = document.getElementById(`pd-${date}-debug`);
  if (!el || el.dataset.loaded) return;
  try {
    const dayRes = await fetch(`/api/pipeline/${date}`);
    const day = await dayRes.json();
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const res = await fetch(`/api/builds/${date}-${slug}/file?path=DEBUG-REPORT.md`);
    if (!res.ok) { el.innerHTML = '<p class="muted">No debug report yet.</p>'; return; }
    const data = await res.json();
    el.innerHTML = `<pre class="pd-pre">${esc(data.content)}</pre>`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function loadPdMarketing(date) {
  const el = document.getElementById(`pd-${date}-marketingPlan`);
  if (!el || el.dataset.loaded) return;
  try {
    // Try the marketing-plans API first
    const res = await fetch('/api/marketing-plans');
    const data = await res.json();
    const plan = data.plans ? data.plans.find(p => p.date === date) : null;

    if (!plan) {
      // Fallback: read file directly
      try {
        const dayRes = await fetch(`/api/pipeline/${date}`);
        const day = await dayRes.json();
        if (day && day.marketingPlan && day.marketingPlan.file) {
          const fRes = await fetch(`/${day.marketingPlan.file}`);
          if (fRes.ok) { el.innerHTML = `<pre class="pd-pre">${esc(await fRes.text())}</pre>`; el.dataset.loaded='1'; return; }
        }
      } catch (e) {}
      el.innerHTML = '<p class="muted">No marketing plan yet.</p>'; return;
    }

    el.innerHTML = `
      ${plan.targetAudience ? `<div class="pd-marketing-section"><div class="pd-marketing-label">Target Audience</div><div class="pd-marketing-body">${esc(plan.targetAudience)}</div></div>` : ''}
      ${plan.messaging ? `<div class="pd-marketing-section"><div class="pd-marketing-label">Key Messaging</div><div class="pd-marketing-body">${esc(plan.messaging)}</div></div>` : ''}
      ${plan.channels && plan.channels.length > 0 ? `<div class="pd-marketing-section"><div class="pd-marketing-label">Launch Channels</div>${plan.channels.map((ch,i) => `<div class="pd-channel"><span class="pd-channel-rank">${i+1}</span><span>${esc(ch)}</span></div>`).join('')}</div>` : ''}
      ${plan.validation ? `<div class="pd-marketing-section"><div class="pd-marketing-label">Validation Criteria</div><div class="pd-marketing-body">${esc(plan.validation)}</div></div>` : ''}
      ${plan.summary ? `<div class="pd-summary-card"><strong>Summary:</strong> ${esc(plan.summary)}</div>` : ''}
      ${plan.landingPageUrl ? `<div style="margin-top:14px"><a href="${plan.landingPageUrl}" target="_blank" class="pd-btn secondary">View Landing Page</a></div>` : ''}
      <details style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">
        <summary style="cursor:pointer;color:var(--muted);font-size:0.8em;font-weight:600">Full Report</summary>
        <pre class="pd-pre" style="margin-top:10px">${esc(plan.raw)}</pre>
      </details>`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function loadPdLandingPage(date) {
  const el = document.getElementById(`pd-${date}-landingPage`);
  if (!el || el.dataset.loaded) return;
  try {
    const dayRes = await fetch(`/api/pipeline/${date}`);
    const day = await dayRes.json();
    const slug = day.slug || (day.spec ? day.spec.slug : '');
    const dir = day.landingPage && day.landingPage.dir ? day.landingPage.dir : `products/${date}-${slug}/landing`;

    el.innerHTML = `
      <div style="margin-bottom:14px;display:flex;gap:10px;align-items:center">
        <a href="/${dir}/index.html" target="_blank" class="pd-btn secondary">Open in New Tab</a>
      </div>
      <iframe src="/${dir}/index.html" style="width:100%;height:500px;border:1px solid var(--border);border-radius:8px;background:#fff"></iframe>`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

async function loadPdContent(date) {
  const el = document.getElementById(`pd-${date}-content`);
  if (!el || el.dataset.loaded) return;
  try {
    const res = await fetch('/api/content');
    const data = await res.json();
    let build = data.builds ? data.builds.find(b => b.date === date) : null;

    if (!build) {
      // Fallback
      try {
        const dayRes = await fetch(`/api/pipeline/${date}`);
        const day = await dayRes.json();
        if (day && day.content && day.content.file) {
          const fRes = await fetch(`/${day.content.file}`);
          if (fRes.ok) { el.innerHTML = `<pre class="pd-pre">${esc(await fRes.text())}</pre>`; el.dataset.loaded='1'; return; }
        }
      } catch (e) {}
      el.innerHTML = '<p class="muted">No content yet.</p>'; return;
    }

    el.innerHTML = `
      <div class="pd-content-tabs">
        ${build.files.map((f,i) => `<button class="pd-content-tab ${i===0?'active':''}" onclick="showPdCF('${date}',${i},this)">${esc(f.label)}</button>`).join('')}
      </div>
      ${build.files.map((f,i) => `<div class="pd-content-panel ${i===0?'active':''}" id="pd-cf-${date}-${i}"><pre class="pd-pre">${esc(f.content)}</pre></div>`).join('')}`;
    el.dataset.loaded = '1';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

function showPdCF(date, idx, btn) {
  const el = document.getElementById(`pd-${date}-content`);
  el.querySelectorAll('.pd-content-tab').forEach(t => t.classList.remove('active'));
  el.querySelectorAll('.pd-content-panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById(`pd-cf-${date}-${idx}`).classList.add('active');
}

async function loadPdLogs(date) {
  const el = document.getElementById(`pd-${date}-logs`);
  if (!el) return;
  try {
    const dayRes = await fetch(`/api/pipeline/${date}`);
    const day = await dayRes.json();
    if (!day) { el.innerHTML = '<p class="muted">No logs.</p>'; return; }

    const labels = {
      content:`content-${date}`, marketingPlan:`marketing-plan-${date}`,
      landingPage:`landing-${date}`, marketing:`marketing-${date}`,
      debug:`debugger-${date}`, build:`coder-${date}`,
      spec:`writer-${date}`, research:`market-research-${date}`, deploy:`deploy-${date}`
    };

    let html = '';
    for (const step of STEPS) {
      if (!day[step] || day[step].status === 'pending') continue;
      const label = labels[step];
      if (!label) continue;
      try {
        const r = await fetch(`/api/logs/${label}`);
        const d = await r.json();
        if (d.exists && d.log) {
          const lines = d.log.split('\n').slice(-30).join('\n');
          html += `<div style="margin-bottom:20px">
            <div style="font-size:0.68em;text-transform:uppercase;letter-spacing:1px;color:var(--green);font-weight:600;margin-bottom:8px">${STEP_LABELS[step]} agent</div>
            <pre class="pd-pre">${esc(lines)}</pre>
          </div>`;
        }
      } catch (e) {}
    }
    el.innerHTML = html || '<p class="muted">No agent logs found.</p>';
  } catch (e) { el.innerHTML = '<p class="muted">Failed to load.</p>'; }
}

// ===== ACTIONS =====
async function approveDay(date) {
  await fetch(`/api/pipeline/${date}/approve`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function approveDeploy(date) {
  await fetch(`/api/pipeline/${date}/approve-deploy`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function runDeployVerification(date, slug) {
  await fetch('/api/company/deploy-verification/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, slug })
  });
  refreshAfterAction();
}

async function queueDeployRecovery(date) {
  await fetch('/api/company/deploy-verification/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date })
  });
  companyHash = '';
  await loadCompanyPanel(true);
}

async function completeDeployVerification(date, slug, status) {
  const checksRaw = window.prompt(
    `Enter completed checks for this deploy verification (${status}), separated by commas.`,
    status === 'passed' ? 'core workflow, auth, billing, analytics' : 'core workflow'
  );
  if (checksRaw === null) return;
  const notes = window.prompt(
    `Add notes for the ${status} verification result.`,
    status === 'passed' ? 'Live deploy verification completed successfully.' : 'Live verification found issues that need follow-up.'
  );
  if (notes === null) return;

  await fetch('/api/company/deploy-verification/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      date,
      slug,
      status,
      notes,
      checks: checksRaw.split(',').map((item) => item.trim()).filter(Boolean)
    })
  });
  refreshAfterAction();
}

async function skipDay(date) {
  await fetch(`/api/pipeline/${date}/skip`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function approveReview(date) {
  await fetch(`/api/pipeline/${date}/review-approve`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function rejectReview(date) {
  await fetch(`/api/pipeline/${date}/review-reject`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function submitFeedback(date) {
  const input = document.getElementById('feedbackInput');
  if (!input || !input.value.trim()) return;
  await fetch(`/api/pipeline/${date}/feedback`, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ feedback: input.value.trim() })
  });
  input.value = '';
  input.placeholder = 'Feedback sent! The control plane will route it in the next review.';
  lastHash = '';
}

async function iteratePause(date) {
  await fetch(`/api/pipeline/${date}/iterate-pause`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function iterateResume(date) {
  await fetch(`/api/pipeline/${date}/iterate-resume`, { method:'POST', headers:{'Content-Type':'application/json'} });
  refreshAfterAction();
}

async function launchAndTest(buildDir, date) {
  const frame = document.getElementById('testProductFrame');
  if (!frame) return;
  frame.innerHTML = '<p class="muted" style="padding:12px">Starting product server...</p>';

  try {
    const res = await fetch(`/api/builds/${buildDir}/start`, { method:'POST', headers:{'Content-Type':'application/json'} });
    const data = await res.json();
    if (data.running && data.url) {
      // Try common routes to find the product's main page
      const tryUrls = [`${data.url}/dashboard`, `${data.url}/app`, `${data.url}/index.html`, data.url];
      let bestUrl = data.url;
      for (const u of tryUrls) {
        try {
          const probe = await fetch(u, { method: 'HEAD' });
          if (probe.ok) { bestUrl = u; break; }
        } catch (e) { /* skip */ }
      }

      frame.innerHTML = `
        <div class="test-frame-header">
          <span>Product running on port ${data.port}</span>
          <div style="display:flex;gap:8px">
            <a href="${bestUrl}" target="_blank" class="pd-btn secondary" style="font-size:0.75em;padding:4px 12px">Open in New Tab</a>
            <button class="pd-btn danger" style="font-size:0.75em;padding:4px 12px" onclick="stopTestProduct('${buildDir}','${date}')">Stop</button>
          </div>
        </div>
        <iframe src="${bestUrl}" class="test-iframe"></iframe>`;
    } else {
      frame.innerHTML = '<p class="muted" style="padding:12px">Failed to start. Check the debug report for issues.</p>';
    }
  } catch (e) {
    frame.innerHTML = '<p class="muted" style="padding:12px">Failed to start product server.</p>';
  }
}

async function stopTestProduct(buildDir, date) {
  await fetch(`/api/builds/${buildDir}/stop`, { method:'POST', headers:{'Content-Type':'application/json'} });
  const frame = document.getElementById('testProductFrame');
  if (frame) frame.innerHTML = '';
}

async function rejectDeploy(date) {
  // Reset debug so it can be re-reviewed after fixes
  // For now just show a message — in future this could spawn a fix agent
  const detail = document.getElementById('taskDetail');
  if (detail) {
    detail.innerHTML = `<div style="color:var(--yellow);margin:12px 0">Product rejected. The pipeline will stay paused here. You can manually fix issues and restart the debug step, or open the product detail to review.</div>
      <a href="#" onclick="openProduct('${date}');return false" class="pd-btn secondary">View Product Details</a>`;
  }
}

async function launchProduct(buildDir, date) {
  try {
    const res = await fetch(`/api/builds/${buildDir}/start`, { method:'POST', headers:{'Content-Type':'application/json'} });
    const data = await res.json();
    const el = document.getElementById(`pd-actions-${date}`);
    if (data.running && data.url && el) {
      // Find the right URL (some products serve on /dashboard, /app, etc.)
      const tryUrls = [`${data.url}/dashboard`, `${data.url}/app`, `${data.url}/index.html`, data.url];
      let bestUrl = data.url;
      for (const u of tryUrls) {
        try { const p = await fetch(u, {method:'HEAD'}); if (p.ok) { bestUrl = u; break; } } catch(e) {}
      }
      el.innerHTML = `<a href="${bestUrl}" target="_blank" class="pd-btn primary">Open (port ${data.port})</a>
        <button class="pd-btn danger" onclick="stopProduct('${buildDir}','${date}')">Stop</button>`;
    }
  } catch (e) {}
}

async function stopProduct(buildDir, date) {
  await fetch(`/api/builds/${buildDir}/stop`, { method:'POST', headers:{'Content-Type':'application/json'} });
  loadProductDetail(date);
}

// ===== DISTRIBUTION =====
async function loadDistributionPage() {
  const el = document.getElementById('distributionPage');
  try {
    const res = await fetch('/api/distribution');
    const data = await res.json();
    renderDistribution(el, data);
  } catch (e) {
    el.innerHTML = '<p class="muted">Failed to load distribution data</p>';
  }
}

function renderDistribution(el, data) {
  let html = '<div class="dist-page">';

  // Refresh button
  html += '<div class="dist-header"><h2>Distribution Analytics</h2><button class="btn primary" onclick="refreshDistribution()">Refresh Data</button></div>';

  // Channel Leaderboard
  html += '<div class="card"><div class="card-header"><span class="card-title">Channel Leaderboard</span></div><div class="dist-table-wrap">';
  if (data.channels && data.channels.length > 0) {
    html += '<table class="dist-table"><thead><tr><th>#</th><th>Channel</th><th>Score</th><th>Posts</th><th>Impressions</th><th>Eng. Rate</th><th>Conv. Rate</th><th>Conversions</th></tr></thead><tbody>';
    data.channels.forEach((ch, i) => {
      const barW = Math.min(ch.score, 100);
      html += `<tr><td>${i+1}</td><td><span class="dist-chip ${ch.platform}">${esc(ch.platform)}</span> ${esc(ch.contentType)}</td>
        <td><div class="dist-bar-wrap"><div class="dist-bar" style="width:${barW}%"></div><span>${ch.score}</span></div></td>
        <td>${ch.postCount}</td><td>${ch.totalImpressions.toLocaleString()}</td>
        <td>${ch.engagementRate}%</td><td>${ch.conversionRate}%</td><td>${ch.totalConversions}</td></tr>`;
    });
    html += '</tbody></table>';
  } else {
    html += '<p class="muted">No channel data yet. Posts need engagement data to score channels.</p>';
  }
  html += '</div></div>';

  // Winning Hooks
  html += '<div class="card"><div class="card-header"><span class="card-title">Winning Hooks</span></div><div class="dist-hooks">';
  if (data.hooks && data.hooks.length > 0) {
    data.hooks.forEach(h => {
      html += `<div class="dist-hook"><div class="dist-hook-text">"${esc(h.text)}"</div>
        <div class="dist-hook-meta"><span class="dist-chip ${h.platform}">${esc(h.platform)}</span>
        <span>${h.engagement} eng</span><span>${h.conversions} conv</span></div></div>`;
    });
  } else {
    html += '<p class="muted">No winning hooks extracted yet.</p>';
  }
  html += '</div></div>';

  // Best Angles
  html += '<div class="card"><div class="card-header"><span class="card-title">Best Angles</span></div><div class="dist-angles">';
  if (data.angles && data.angles.length > 0) {
    data.angles.forEach(a => {
      html += `<div class="dist-angle"><span class="dist-angle-type">${esc(a.type)}</span>
        <span>avg ${a.avgEngagement} eng</span><span>${a.totalConversions} conv</span><span>${a.postCount} posts</span></div>`;
    });
  } else {
    html += '<p class="muted">No angle data yet.</p>';
  }
  html += '</div></div>';

  // Per-Product Engagement
  html += '<div class="card"><div class="card-header"><span class="card-title">Product Engagement</span></div><div class="dist-products">';
  if (data.products && data.products.length > 0) {
    data.products.forEach(p => {
      html += `<div class="dist-product"><div class="dist-product-name">${esc(p.name)}</div>
        <div class="dist-product-stats">
          <span>${p.postCount} posts</span>
          <span>${p.totalImpressions.toLocaleString()} impr</span>
          <span>${p.totalEngagement} eng (${p.engagementRate}%)</span>
          <span>${p.totalConversions} conv</span>
        </div></div>`;
    });
  } else {
    html += '<p class="muted">No product engagement data yet.</p>';
  }
  html += '</div></div>';

  html += '</div>';
  el.innerHTML = html;
}

async function refreshDistribution() {
  const el = document.getElementById('distributionPage');
  el.innerHTML = '<p class="muted">Refreshing... collecting engagement data...</p>';
  try {
    await fetch('/api/distribution/refresh', { method: 'POST' });
    await loadDistributionPage();
  } catch (e) {
    el.innerHTML = '<p class="muted">Refresh failed</p>';
  }
}

// ===== COMPANY =====
async function loadCompanyPanel(forceRender) {
  const el = document.getElementById('companyPage');
  if (!el) return;

  try {
    const res = await fetch('/api/company-overview');
    const data = await res.json();
    const hash = JSON.stringify(data);
    if (!forceRender && hash === companyHash) return;
    companyHash = hash;
    companyDataCache = data;
    renderCompanyPanel(el, data);
  } catch (e) {
    el.innerHTML = '<p class="muted">Failed to load company overview</p>';
  }
}

function renderCompanyPanel(el, data) {
  const products = data.products || [];
  const iterationPriority = data.iterationPriority || [];
  const growthQueue = data.growthQueue || [];
  const growthExecution = data.growthExecution || {};
  const customerOpsQueue = data.customerOpsQueue || [];
  const pricingIntelligence = data.pricingIntelligence || [];
  const portfolioAllocations = data.portfolioAllocations || [];
  const automationHealth = data.automationHealth || null;
  const deadLetterReview = data.deadLetterReview || [];
  const agentRunIssueReview = data.agentRunIssueReview || [];
  const runtimeHealth = data.runtimeHealth || null;
  const recoveryRecommendations = data.recoveryRecommendations || [];
  const recoveryHistory = data.recoveryHistory || [];
  const acknowledgedIncidents = data.acknowledgedIncidents || [];
  const costIntelligence = data.costIntelligence || null;
  const recentEvents = data.recentEvents || [];
  el.innerHTML = `
    <div class="cp-page">
      <div class="cp-title">Company Control Panel</div>
      <div class="card">${renderCompanySummary(data)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Automation Health</span></div>${renderCpAutomationHealth(automationHealth, deadLetterReview, agentRunIssueReview, runtimeHealth, recoveryRecommendations, recoveryHistory, acknowledgedIncidents)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Pipeline Status</span></div>${renderCpPipeline(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Signups by Source</span></div>${renderCpSignups(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Usage Funnel</span></div>${renderCpUsage(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Retention & Churn</span></div>${renderCpRetention(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Validation Scoreboard</span></div>${renderCpValidation(products)}</div>
      <div class="card">
        <div class="card-header">
          <span class="card-title">Build Health</span>
          <button class="cp-inline-btn" onclick="toggleBuildHealthContractFilter()">${buildHealthContractDriftOnly ? 'Show All Builds' : 'Show Drift Only'}</button>
        </div>
        ${renderCpBuildHealth(products)}
      </div>
      <div class="card"><div class="card-header"><span class="card-title">Post-Launch Loop</span></div>${renderCpPostLaunch(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Iteration Priority</span></div>${renderCpIterationPriority(iterationPriority)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Portfolio Allocation</span></div>${renderCpPortfolioAllocations(portfolioAllocations)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Growth Queue</span></div>${renderCpGrowthQueue(growthQueue, growthExecution)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Customer Ops Queue</span></div>${renderCpCustomerOps(customerOpsQueue)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Pricing Intelligence</span></div>${renderCpPricing(pricingIntelligence)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Cost Intelligence</span></div>${renderCpCostIntelligence(costIntelligence)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Recent Events</span></div>${renderCpRecentEvents(recentEvents)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Deployments</span></div>${renderCpDeploy(products)}</div>
      <div class="card"><div class="card-header"><span class="card-title">Revenue & Pilots</span></div>${renderCpRevenue(data)}</div>
    </div>
  `;
}

function toggleBuildHealthContractFilter() {
  buildHealthContractDriftOnly = !buildHealthContractDriftOnly;
  const el = document.getElementById('companyPage');
  if (el && companyDataCache) {
    renderCompanyPanel(el, companyDataCache);
  }
}

function renderCpAutomationHealth(health, deadLetterReview, agentRunIssueReview, runtimeHealth, recoveryRecommendations, recoveryHistory, acknowledgedIncidents) {
  if (!health) {
    return '<div style="padding:16px"><div class="cp-empty">No automation health data yet.</div></div>';
  }

  const byLane = health.byLane || {};
  const lanes = [
    ['Customer Ops', byLane.customer_ops || {}],
    ['Growth', byLane.growth || {}],
    ['Pricing', byLane.pricing || {}]
  ];

  return `
    <div style="padding:16px;display:grid;gap:16px">
      <div class="company-summary">
        <div class="cp-stat"><div class="cp-stat-value">${esc(String(health.queued || 0))}</div><div class="cp-stat-label">Queued</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${esc(String(health.processing || 0))}</div><div class="cp-stat-label">Processing</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${esc(String(health.failed || 0))}</div><div class="cp-stat-label">Failed</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${esc(String(health.deadLetter || 0))}</div><div class="cp-stat-label">Dead Letter</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${esc(String(health.runIssues || 0))}</div><div class="cp-stat-label">Run Issues</div></div>
      </div>
      <div class="cp-theme-kpis">
        ${lanes.map(([label, lane]) => `<span><strong>${esc(label)}</strong> ${esc(String(lane.failed || 0))} failed / ${esc(String(lane.deadLetter || 0))} dead letter</span>`).join('')}
      </div>
      <div class="cp-signals">
        <button class="cp-inline-btn" onclick="retryAutomationLane('customer-ops')">Retry Customer Ops Failures</button>
        <button class="cp-inline-btn" onclick="retryAutomationLane('growth')">Retry Growth Failures</button>
        <button class="cp-inline-btn" onclick="retryAutomationLane('pricing')">Retry Pricing Failures</button>
      </div>
      ${renderCpRecoveryRecommendations(recoveryRecommendations)}
      ${renderCpAcknowledgedIncidents(acknowledgedIncidents)}
      ${renderCpRecoveryHistory(recoveryHistory)}
      ${renderCpRuntimeHealth(runtimeHealth)}
      ${renderCpAgentRunIssueReview(agentRunIssueReview)}
      ${renderCpDeadLetterReview(deadLetterReview)}
    </div>
  `;
}

function renderCpAgentRunIssueReview(items) {
  if (!items || !items.length) return '';
  return `
    <div class="cp-customer-ops-outcome">
      <strong class="cp-recommendation-lead">Agent Run Issues</strong>
      ${items.map((item) => `
        <div>
          <span class="cp-badge ${item.type === 'failed' ? 'failed' : 'pending'}">${esc(item.type || 'issue')}</span>
          <strong>${esc(item.agentType || 'agent')}</strong>
          ${item.date ? `<a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.date)}</a>` : ''}
          ${item.step ? `<span class="cp-badge waiting">${esc(String(item.step).replace(/([A-Z])/g, ' $1').trim())}</span>` : ''}
          ${item.runId ? `<span class="cp-strategy-note">${esc(item.runId)}</span>` : ''}
          ${item.detail ? ` - ${esc(item.detail)}` : ''}
          ${item.artifactPath ? `<div class="cp-strategy-note">${esc(item.artifactPath)}</div>` : ''}
          ${renderCpAgentRunRecovery(item.recovery)}
        </div>
      `).join('')}
    </div>
  `;
}

function renderCpAgentRunRecovery(recovery) {
  if (!recovery) return '';
  const parts = [];
  if (recovery.retryCount) parts.push(`retries ${recovery.retryCount}`);
  if (recovery.lastRetryAt) parts.push(`last retry ${formatEventTime(recovery.lastRetryAt)}`);
  if (recovery.resolvedAfterRetry) parts.push('resolved after retry');
  if (!parts.length) return '';
  return `<div class="cp-strategy-note">${esc(parts.join(' | '))}</div>`;
}

function renderCpPortfolioAllocations(items) {
  if (!items || !items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No portfolio allocation decisions yet.</div></div>';
  }

  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Action</th><th>Priority</th><th>Signals</th><th>Strategy</th></tr></thead>
        <tbody>${items.map((item) => `
          <tr>
            <td>${esc(item.name || item.slug || 'Unknown product')}</td>
            <td><span class="cp-badge ${item.action === 'scale' ? 'complete' : (item.action === 'kill' ? 'failed' : 'pending')}">${esc(String(item.action || 'maintain').replace(/_/g, ' '))}</span></td>
            <td>${esc(String(item.priority || 0))}</td>
            <td>${renderCpThemeKpis([
              { label: 'Contribution', value: `$${Number(item.metrics && item.metrics.contribution || 0).toFixed(1)}` },
              { label: 'Margin', value: `${Number(item.metrics && item.metrics.margin || 0).toFixed(1)}%` },
              { label: 'Active Paid', value: item.metrics && item.metrics.activePaid || 0 },
              { label: 'Activation', value: `${Number(item.metrics && item.metrics.activationRate || 0).toFixed(1)}%` },
              { label: 'Repeat', value: `${Number(item.metrics && item.metrics.repeatRate || 0).toFixed(1)}%` }
            ])}</td>
            <td>
              <div class="cp-strategy-note">${esc(item.strategyNote || '')}</div>
              <div class="cp-theme-history compact">
                ${(item.reasons || []).map((reason) => `<span>${esc(reason)}</span>`).join('')}
              </div>
            </td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpRecoveryRecommendations(items) {
  if (!items || !items.length) return '';
  return `
    <div class="cp-customer-ops-outcome">
      ${items.map((item) => {
        const action = item.action || null;
        const button = renderCpRecoveryActionButton(action);
        const severityLabel = item.incident ? 'incident' : (item.scope || 'recovery');
        const ageText = item.ageMinutes ? ` <span class="cp-strategy-note">open for ${esc(String(item.ageMinutes))}m</span>` : '';
        const ackBadge = item.acknowledged ? ` <span class="cp-badge complete">acknowledged</span>` : '';
        const ackMeta = item.acknowledged
          ? `<div class="cp-strategy-note">${esc(item.acknowledgementOwner || 'dashboard')}${item.acknowledgementNote ? `: ${esc(item.acknowledgementNote)}` : ''}</div>`
          : '';
        const lastAttempt = renderCpRecoveryAttempt(item.lastAttempt);
        const recoveryEffectiveness = renderCpRecoveryEffectiveness(item.recoveryEffectiveness);
        const strategyNote = item.strategyNote ? `<div class="cp-strategy-note">${esc(item.strategyNote)}</div>` : '';
        const history = renderCpIncidentHistory(item.history);
        const ackButton = item.incident && item.scopeKey
          ? `<button class="cp-inline-btn" onclick="${item.acknowledged ? `clearIncidentAcknowledgement('${esc(item.scopeKey)}')` : `acknowledgeIncident('${esc(item.scopeKey)}', '${esc(item.scope || '')}')`}">${item.acknowledged ? 'Clear Ack' : 'Acknowledge'}</button>`
          : '';
        return `<div><span class="cp-badge ${item.level === 'critical' ? 'failed' : 'pending'}">${esc(severityLabel)}</span>${ackBadge} ${esc(item.message || '')}${ageText}${button ? ` ${button}` : ''}${ackButton ? ` ${ackButton}` : ''}${ackMeta}${strategyNote}${lastAttempt}${recoveryEffectiveness}${history}</div>`;
      }).join('')}
    </div>
  `;
}

function renderCpRecoveryActionButton(action) {
  if (!action || !action.type) return '';
  if (action.type === 'run_lane_now' && action.lane) {
    return `<button class="cp-inline-btn" onclick="runAutomationLaneNow('${esc(action.lane)}')">${esc(action.label || 'Run Now')}</button>`;
  }
  if (action.type === 'inspect_lane' && action.lane) {
    return `<button class="cp-inline-btn" onclick="inspectAutomationLane('${esc(action.lane)}')">${esc(action.label || 'Inspect')}</button>`;
  }
  if (action.type === 'review_dead_letter') {
    return `<button class="cp-inline-btn" onclick="scrollToAutomationDeadLetter()">Review Now</button>`;
  }
  if (action.type === 'worker_check') {
    return `<button class="cp-inline-btn" onclick="scrollToAutomationRuntimeHealth()">Show Runtime Health</button>`;
  }
  if (action.type === 'retry_pipeline_step' && action.date && action.step) {
    return `<button class="cp-inline-btn" onclick="retryPipelineStep('${esc(action.date)}','${esc(action.step)}')">${esc(action.label || 'Retry Step')}</button>`;
  }
  if (action.type === 'open_product' && action.date) {
    return `<button class="cp-inline-btn" onclick="openProduct('${esc(action.date)}')">${esc(action.label || 'Open Product')}</button>`;
  }
  return '';
}

function renderCpRecoveryHistory(items) {
  if (!items || !items.length) return '';
  return `
    <div class="cp-theme-kpis">
      ${items.map((item) => {
        const scope = String(item.scope || 'recovered').replace(/_/g, ' ');
        const detail = item.incidentAt ? ` after incident at ${formatEventTime(item.incidentAt)}` : '';
        return `<span><strong>${esc(scope)}</strong> recovered ${esc(formatEventTime(item.at))}${esc(detail)}</span>`;
      }).join('')}
    </div>
  `;
}

function renderCpRecoveryAttempt(attempt) {
  if (!attempt) return '';
  const statusClass = attempt.status === 'completed' ? 'complete' : (attempt.status === 'failed' ? 'failed' : 'pending');
  const parts = [];
  if (attempt.actionAt) parts.push(`run ${formatEventTime(attempt.actionAt)}`);
  if (attempt.outcomeAt) parts.push(`${attempt.status} ${formatEventTime(attempt.outcomeAt)}`);
  if (attempt.detail) parts.push(String(attempt.detail));
  return `<div class="cp-strategy-note"><span class="cp-badge ${statusClass}">last attempt</span> ${esc(parts.join(' | '))}</div>`;
}

function renderCpRecoveryEffectiveness(effectiveness) {
  if (!effectiveness || (!effectiveness.runCount && !effectiveness.failureCount && !effectiveness.successCount)) return '';
  const statusClass = effectiveness.stuck ? 'failed' : (effectiveness.failureCount > effectiveness.successCount ? 'pending' : 'complete');
  const summary = `runs ${effectiveness.runCount || 0} | completed ${effectiveness.successCount || 0} | failed ${effectiveness.failureCount || 0}`;
  const note = effectiveness.recommendation ? ` ${effectiveness.recommendation}` : '';
  return `<div class="cp-strategy-note"><span class="cp-badge ${statusClass}">recovery trend</span> ${esc(summary + note)}</div>`;
}

function renderCpAcknowledgedIncidents(items) {
  if (!items || !items.length) return '';
  return `
    <div class="cp-theme-kpis">
      ${items.map((item) => `<span><strong>${esc(String(item.label || item.scope || 'incident'))}</strong> acknowledged ${esc(formatEventTime(item.acknowledgedAt))}${item.owner ? ` by ${esc(item.owner)}` : ''}${item.note ? ` (${esc(item.note)})` : ''}</span>`).join('')}
    </div>
  `;
}

function renderCpIncidentHistory(history) {
  if (!Array.isArray(history) || !history.length) return '';
  return `
    <div class="cp-theme-history compact">
      ${history.map((entry) => `<span>${esc(String(entry.label || 'event'))}${entry.at ? ` ${esc(formatEventTime(entry.at))}` : ''}</span>`).join('')}
    </div>
  `;
}

function renderCpRuntimeHealth(runtimeHealth) {
  if (!runtimeHealth) return '';
  const worker = runtimeHealth.worker || {};
  const lanes = Array.isArray(runtimeHealth.lanes) ? runtimeHealth.lanes : [];
  return `
    <div class="cp-theme-kpis">
      <span><strong>Worker</strong> <span class="cp-badge ${worker.fresh ? 'complete' : 'failed'}">${esc(String(worker.status || 'unknown'))}</span>${worker.updatedAt ? ` updated ${esc(formatEventTime(worker.updatedAt))}` : ''}${worker.lagMinutes !== null && worker.lagMinutes !== undefined ? ` (${esc(String(worker.lagMinutes))}m lag)` : ''}</span>
      ${lanes.map((lane) => `<span><strong>${esc(lane.label || 'Lane')}</strong> ${lane.at ? `${esc(formatEventTime(lane.at))}` : 'no recent activity'}${lane.lagMinutes !== null && lane.lagMinutes !== undefined ? ` (${esc(String(lane.lagMinutes))}m)` : ''}${lane.stale ? ' stale' : ''}</span>`).join('')}
    </div>
  `;
}

function renderCpDeadLetterReview(items) {
  if (!items || !items.length) {
    return '<div class="cp-theme-kpis"><span>No failed or dead-letter automation items right now.</span></div>';
  }

  return `
    <div class="cp-table-wrap" id="cpAutomationDeadLetter">
      <table class="cp-table">
        <thead><tr><th>Lane</th><th>Product</th><th>Task</th><th>Status</th><th>Attempts</th><th>Last Error</th></tr></thead>
        <tbody>${items.map((item) => `
          <tr>
            <td><span class="cp-badge ${item.status === 'dead_letter' ? 'failed' : 'pending'}">${esc(String(item.lane || '').replace(/_/g, ' '))}</span></td>
            <td>${esc(item.productName || item.slug || 'Unknown product')}</td>
            <td>${esc(String(item.title || '').replace(/_/g, ' '))}</td>
            <td><span class="cp-badge ${item.status === 'dead_letter' ? 'failed' : 'pending'}">${esc(String(item.status || 'failed').replace(/_/g, ' '))}</span></td>
            <td>${esc(String(item.attempts || 0))}${item.retryCount ? ` / retries ${esc(String(item.retryCount))}` : ''}${item.retryAfter ? `<div class="cp-strategy-note">retry after ${esc(formatEventTime(item.retryAfter))}</div>` : ''}</td>
            <td><div class="cp-strategy-note">${esc(item.error || 'No error recorded')}</div></td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

async function retryAutomationLane(lane) {
  const routeMap = {
    'customer-ops': '/api/company/customer-ops/retry-all',
    growth: '/api/company/growth/retry-all',
    pricing: '/api/company/pricing/retry-all'
  };
  const url = routeMap[lane];
  if (!url) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!res.ok) {
    throw new Error(`Retry lane failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

async function retryPipelineStep(date, step) {
  const res = await fetch('/api/company/pipeline/retry-step', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, step })
  });
  if (!res.ok) {
    throw new Error(`Pipeline step retry failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

async function runAutomationLaneNow(lane) {
  const routeMap = {
    customer_ops: '/api/company/customer-ops/run-now',
    growth: '/api/company/growth/run-now',
    pricing: '/api/company/pricing/run-now'
  };
  const url = routeMap[lane];
  if (!url) return;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!res.ok) {
    throw new Error(`Run lane now failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

function inspectAutomationLane(lane) {
  if (lane === 'customer_ops' || lane === 'growth' || lane === 'pricing') {
    scrollToAutomationRuntimeHealth();
    setTimeout(() => {
      scrollToAutomationDeadLetter();
    }, 150);
    return;
  }
  scrollToAutomationRuntimeHealth();
}

async function acknowledgeIncident(scope, label) {
  const owner = window.prompt(`Who is handling ${label || scope}?`, 'dashboard');
  if (owner === null) return;
  const note = window.prompt(`Optional note for ${label || scope}:`, '') || '';
  const res = await fetch('/api/company/incidents/acknowledge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, owner: owner || 'dashboard', note })
  });
  if (!res.ok) {
    throw new Error(`Incident acknowledge failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

async function clearIncidentAcknowledgement(scope) {
  const res = await fetch('/api/company/incidents/clear-ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope })
  });
  if (!res.ok) {
    throw new Error(`Incident ack clear failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

function scrollToAutomationDeadLetter() {
  const table = document.getElementById('cpAutomationDeadLetter');
  if (table) {
    table.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function scrollToAutomationRuntimeHealth() {
  const runtimeNode = Array.from(document.querySelectorAll('#companyPanel .cp-theme-kpis')).find((node) =>
    node.textContent && node.textContent.includes('Worker')
  );
  if (runtimeNode) {
    runtimeNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function renderCpRecentEvents(items) {
  if (!items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No factory events recorded yet.</div></div>';
  }

  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Time</th><th>Type</th><th>Level</th><th>Details</th></tr></thead>
        <tbody>${items.map((item) => `
          <tr>
            <td>${esc(formatEventTime(item.at))}</td>
            <td><span class="cp-badge ${item.level === 'error' ? 'failed' : 'pending'}">${esc(item.type || 'event')}</span></td>
            <td>${esc(item.level || 'info')}</td>
            <td><div class="cp-strategy-note">${esc(renderEventDetails(item.payload || {}))}</div></td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function formatEventTime(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString();
}

function renderEventDetails(payload) {
  const parts = [];
  Object.entries(payload || {}).forEach(([key, value]) => {
    if (value === null || value === undefined || value === '') return;
    parts.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
  });
  return parts.join(' | ');
}

function renderCpGrowthQueue(items, execution) {
  if (!items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No growth actions queued yet.</div></div>';
  }

  return `
    <div style="padding:16px 16px 0 16px">
      <div class="cp-growth-mode">Mode: <strong>${esc(String(execution.mode || 'brief_only'))}</strong>${execution.autopublishEnabled ? ' | autopublish enabled' : ' | autopublish off'}</div>
    </div>
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Action</th><th>Top Channel</th><th>Signals</th><th>Status</th><th>Recommendation</th></tr></thead>
        <tbody>${items.map(item => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.productName)}</a></td>
            <td>
              <div class="cp-growth-cell">
                <span class="cp-badge ${renderCpGrowthActionClass(item.action)}">${esc(String(item.action || 'test').replace(/_/g, ' '))}</span>
                <div class="cp-strategy-note">priority ${esc(String(item.priority || 0))}</div>
                ${renderCpGrowthSwitch(item)}
              </div>
            </td>
            <td>${renderCpGrowthChannel(item)}</td>
            <td>${renderCpGrowthSignals(item)}</td>
            <td>${renderCpGrowthStatus(item)}</td>
            <td>${renderCpGrowthRecommendation(item)}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpGrowthActionClass(action) {
  if (action === 'scale') return 'complete';
  if (action === 'fix_funnel_first') return 'failed';
  if (action === 'pause') return 'pending';
  return 'waiting';
}

function renderCpGrowthSwitch(item) {
  if (!item || !item.switchedFrom || item.switchedFrom === item.action) return '';
  const fromLabel = String(item.switchedFrom || '').replace(/_/g, ' ');
  const toLabel = String(item.action || '').replace(/_/g, ' ');
  return `<div class="cp-theme-switch"><span class="cp-badge waiting">playbook switched</span><span>${esc(fromLabel)} -> ${esc(toLabel)}</span></div>`;
}

function renderCpGrowthChannel(item) {
  if (!item.topChannel) return '<span class="cp-badge pending">No winner yet</span>';
  return `
    <div class="cp-signals">
      <span>${esc(item.topChannel.platform)} ${esc(item.topChannel.contentType)}</span>
      <span>${esc(String(item.topChannel.score || 0))} score</span>
      <span>${esc(String(item.topChannel.conversionRate || 0))}% conv</span>
    </div>
  `;
}

function renderCpGrowthSignals(item) {
  const metrics = item.metrics || {};
  return `
    <div class="cp-signals">
      <span>${esc(String(metrics.qualifiedLeads || 0))} qualified</span>
      <span>${esc(String(metrics.activationRate || 0))}% activation</span>
      <span>${esc(String(metrics.repeatRate || 0))}% repeat</span>
      <span>${esc(String(metrics.visitToSignup || 0))}% v->signup</span>
      <span>${esc(String(metrics.profitabilityStatus || 'pre_revenue').replace(/_/g, ' '))}</span>
      ${metrics.contributionMargin ? `<span>${esc(String(metrics.contributionMargin))}% margin</span>` : ''}
    </div>
  `;
}

function renderCpGrowthRecommendation(item) {
  const hooks = item.suggestedHooks || [];
  const angles = item.suggestedAngles || [];
  return `
    <div class="cp-recommendation">
      <strong class="cp-recommendation-lead">${esc(item.recommendation || '')}</strong>
      ${renderCpPortfolioInfluence(item.portfolio || (item.metrics && item.metrics.portfolioAction ? { action: item.metrics.portfolioAction } : null))}
      <div class="cp-strategy-note">${esc((item.reasons || []).join(' | '))}</div>
      ${item.strategyNote ? `<div class="cp-strategy-note">${esc(item.strategyNote)}</div>` : ''}
      ${renderCpGrowthHistory(item.history)}
      ${renderCpThemeKpis(item.kpis)}
      ${renderCpGrowthLatestOutcome(item.latestOutcome)}
      ${renderCpGrowthOutcome(item)}
      ${hooks.length ? `<div class="cp-growth-notes"><strong>Hooks:</strong> ${esc(hooks.join(' | '))}</div>` : ''}
      ${angles.length ? `<div class="cp-growth-notes"><strong>Angles:</strong> ${esc(angles.join(' | '))}</div>` : ''}
    </div>
  `;
}

function renderCpGrowthHistory(history) {
  if (!Array.isArray(history) || !history.length) return '';
  return `
    <div class="cp-theme-history compact">
      ${history.map((entry) => {
        const label = String(entry.action || 'growth').replace(/_/g, ' ');
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc(label + switchText)}">${esc(label)}</span>`;
      }).join('')}
    </div>
  `;
}

function renderCpGrowthLatestOutcome(outcome) {
  if (!outcome) return '';
  const parts = [];
  if (outcome.mode) parts.push(`last mode: ${outcome.mode}`);
  if (outcome.published) parts.push('last publish succeeded');
  else if (outcome.publishReason) parts.push(`last publish: ${outcome.publishReason.replace(/_/g, ' ')}`);
  if (!parts.length) return '';
  return `<div class="cp-theme-kpis">${parts.map((part) => `<span>${esc(part)}</span>`).join('')}</div>`;
}

function renderCpGrowthStatus(item) {
  const task = item && item.task ? item.task : { status: 'ready' };
  const status = task.status || 'ready';
  const cls = status === 'completed'
    ? 'complete'
    : ((status === 'queued' || status === 'processing') ? 'running' : ((status === 'failed' || status === 'dead_letter') ? 'failed' : 'pending'));
  const actionPayload = encodeURIComponent(JSON.stringify({
    date: item.date,
    slug: item.slug,
    productName: item.productName,
    action: item.action,
    priority: item.priority,
    recommendation: item.recommendation,
    reasons: item.reasons || [],
    topChannel: item.topChannel || null,
    suggestedHooks: item.suggestedHooks || [],
    suggestedAngles: item.suggestedAngles || [],
    metrics: item.metrics || {}
  }));

  return `
    <div class="cp-customer-ops-status">
      <span class="cp-badge ${cls}">${esc(status)}</span>
      <div class="cp-signals">
        ${status === 'ready' ? `<button class="cp-inline-btn" onclick="queueGrowthAction('${actionPayload}')">Queue</button>` : ''}
        ${status === 'queued' ? `<button class="cp-inline-btn" onclick="completeGrowthAction('${actionPayload}')">Complete</button>` : ''}
        ${status === 'failed' || status === 'dead_letter' ? `<button class="cp-inline-btn" onclick="retryGrowthAction('${actionPayload}')">Retry</button>` : ''}
      </div>
    </div>
  `;
}

function renderCpGrowthOutcome(item) {
  const task = item && item.task ? item.task : null;
  if (!task) return '';
  const parts = [];
  const publishResult = task.executionResult && task.executionResult.publishResult ? task.executionResult.publishResult : null;
  if (publishResult && publishResult.published) {
    parts.push('published live');
    const urls = (publishResult.posts || []).flatMap((post) => post.urls || []);
    urls.slice(0, 3).forEach((url) => parts.push(url));
  } else if (publishResult && publishResult.reason) {
    parts.push(`publish: ${publishResult.reason.replace(/_/g, ' ')}`);
  }
  if (task.executionResult && task.executionResult.mode) parts.push(`mode: ${task.executionResult.mode}`);
  if (task.resultSummary) parts.push(task.resultSummary);
  if (task.nextStep) parts.push(`next: ${task.nextStep}`);
  if (!parts.length && task.status === 'completed') parts.push('worker finished this growth task');
  if (!parts.length) return '';
  return `<div class="cp-customer-ops-outcome">${parts.map((part) => `<div>${esc(part)}</div>`).join('')}</div>`;
}

async function queueGrowthAction(payload) {
  await postGrowthAction('/api/company/growth/queue', payload);
}

async function completeGrowthAction(payload) {
  await postGrowthAction('/api/company/growth/complete', payload);
}

async function retryGrowthAction(payload) {
  await postGrowthAction('/api/company/growth/retry', payload);
}

async function postGrowthAction(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: decodeURIComponent(payload)
  });
  if (!res.ok) {
    throw new Error(`Growth action failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

function renderCompanySummary(data) {
  const totals = data.totals || {};
  const revenue = totals.revenue || {};
  const items = [
    ['Products', totals.products || 0],
    ['Deployed', totals.deployed || 0],
    ['Retained', totals.retainedUsers || 0],
    ['Churn Risk', totals.churnRiskUsers || 0],
    ['MRR', fmtMoney(revenue.mrr || 0)],
    ['Dormant', totals.dormantUsers || 0]
  ];

  return `<div class="company-summary" style="padding:16px">${items.map(([label, value]) => `
    <div class="cp-stat">
      <div class="cp-stat-value">${esc(String(value))}</div>
      <div class="cp-stat-label">${esc(label)}</div>
    </div>
  `).join('')}</div>`;
}

function renderCpPipeline(products) {
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Pipeline</th><th>Progress</th><th>Status</th></tr></thead>
        <tbody>${products.map(product => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
            <td><div class="cp-pips">${(product.steps || []).map(step => `<span class="cp-pip ${esc(step.status)}"></span>`).join('')}</div></td>
            <td>${product.progress}/${product.progressTotal}</td>
            <td>
              <span class="cp-badge ${esc(product.status)}">${esc(product.currentStep)}</span>
              ${renderCpPipelineRunIssue(product.pipelineRunIssue)}
            </td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpPipelineRunIssue(issue) {
  if (!issue) return '';
  return `
    <div class="cp-strategy-note">
      <span class="cp-badge ${issue.type === 'failed' ? 'failed' : 'pending'}">${esc(issue.step || 'step')} ${esc(issue.type || 'issue')}</span>
      ${issue.detail ? ` ${esc(issue.detail)}` : ''}
    </div>
  `;
}

function renderCpSignups(products) {
  const totals = { organic: 0, social: 0, referral: 0, direct: 0, email: 0, paid: 0, unknown: 0 };
  products.forEach(product => {
    Object.entries(product.sourceCounts || {}).forEach(([key, value]) => {
      totals[key] = (totals[key] || 0) + value;
    });
  });

  const max = Math.max(1, ...Object.values(totals));
  const rows = Object.entries(totals).filter(([, value]) => value > 0);

  return `
    <div style="padding:16px;display:grid;gap:16px">
      <div class="cp-source-list">${rows.length ? rows.map(([key, value]) => `
        <div class="cp-source-row">
          <div class="cp-source-label">${esc(key)}</div>
          <div class="cp-bar-track"><div class="cp-bar-fill ${esc(key)}" style="width:${(value / max) * 100}%"></div></div>
          <div class="cp-source-value">${value}</div>
        </div>
      `).join('') : '<div class="cp-empty">No signup attribution data yet.</div>'}</div>
      <div class="cp-table-wrap">
        <table class="cp-table">
          <thead><tr><th>Product</th><th>Organic</th><th>Social</th><th>Direct</th><th>Paid</th><th>Qualified</th><th>Total</th></tr></thead>
          <tbody>${products.map(product => `
            <tr>
              <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
              <td>${product.sourceCounts.organic || 0}</td>
              <td>${product.sourceCounts.social || 0}</td>
              <td>${product.sourceCounts.direct || 0}</td>
              <td>${product.sourceCounts.paid || 0}</td>
              <td>${product.qualifiedLeads || 0}</td>
              <td>${product.signups || 0}</td>
            </tr>
          `).join('')}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCpUsage(products) {
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Auth Funnel</th><th>Activation</th><th>Repeat</th><th>Paid</th><th>Top Features</th><th>Signals</th></tr></thead>
        <tbody>${products.map(product => {
          const usage = product.usage || {};
          return `
            <tr>
              <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
              <td><div class="cp-signals"><span>${usage.pageviews || 0} views</span><span>${usage.authPromptedUsers || 0} auth prompted</span><span>${usage.signedUp || 0} signed up</span><span>${usage.loggedInUsers || 0} logins</span></div></td>
              <td>${renderCpScoreBar(usage.activationRate || 0, 100)}</td>
              <td>${renderCpScoreBar(usage.repeatRate || 0, 100)}</td>
              <td>${renderCpScoreBar(usage.paidRate || 0, 100)}</td>
              <td>${renderCpFeatureUsage(usage.featureUsage)}</td>
              <td><div class="cp-signals"><span>${usage.activated || 0} activated</span><span>${usage.repeatUsers || 0} repeat</span><span>${usage.checkoutStarts || 0} checkout</span><span>${usage.paidUsers || 0} paid</span></div></td>
            </tr>
          `;
        }).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpFeatureUsage(featureUsage) {
  const features = featureUsage && Array.isArray(featureUsage.topFeatures) ? featureUsage.topFeatures.slice(0, 3) : [];
  const workflows = featureUsage && Array.isArray(featureUsage.topWorkflows) ? featureUsage.topWorkflows.slice(0, 2) : [];
  if (!features.length && !workflows.length) {
    return '<span class="cp-badge pending">No feature telemetry yet</span>';
  }

  const featureHtml = features.map((item) =>
    `<span><strong>${esc(String(item.completions || item.events || 0))}</strong> ${esc(item.label || item.key || 'Feature')}</span>`
  ).join('');
  const workflowHtml = workflows.map((item) =>
    `<span><strong>${esc(String(item.users || 0))}</strong> ${esc(item.label || item.key || 'Workflow')}</span>`
  ).join('');

  return `
    <div class="cp-feature-usage">
      ${featureHtml ? `<div class="cp-theme-kpis">${featureHtml}</div>` : ''}
      ${workflowHtml ? `<div class="cp-signals">${workflowHtml}</div>` : ''}
    </div>
  `;
}

function renderCpRetention(products) {
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>7d Active</th><th>Retention</th><th>Dormant</th><th>Churn Risk</th><th>Signals</th></tr></thead>
        <tbody>${products.map(product => {
          const retention = product.retention || {};
          return `
            <tr>
              <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
              <td>${renderCpScoreBar(retention.activeRate7d || 0, 100)}</td>
              <td>${renderCpScoreBar(retention.retentionRate || 0, 100)}</td>
              <td><div class="cp-signals"><span>${retention.dormantUsers || 0} dormant</span></div></td>
              <td><div class="cp-signals"><span>${retention.churnRiskUsers || 0} at risk</span></div></td>
              <td><div class="cp-signals"><span>${retention.active7d || 0} active 7d</span><span>${retention.active30d || 0} active 30d</span><span>${retention.retainedUsers || 0} retained</span></div></td>
            </tr>
          `;
        }).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpCustomerOps(items) {
  if (!items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No lifecycle actions due right now.</div></div>';
  }

  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Priority</th><th>Action</th><th>Audience</th><th>Status</th><th>Reason</th><th>Draft</th></tr></thead>
        <tbody>${items.map(item => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.productName)}</a></td>
            <td><span class="cp-badge ${item.priority === 'critical' ? 'failed' : item.priority === 'high' ? 'running' : 'pending'}">${esc(item.priority)}</span></td>
            <td><div class="cp-signals"><span>${esc(item.title)}</span><span>${item.count || 0} affected</span><span>${renderCpRecipientHint(item)}</span>${renderCpCustomerOpsDeliveryType(item)}</div></td>
            <td><span class="cp-badge waiting">${esc(String(item.audience || '').replace(/_/g, ' '))}</span></td>
            <td>${renderCpCustomerOpsStatus(item)}</td>
            <td><div class="cp-strategy-note">${esc(item.reason)}</div>${renderCpPortfolioInfluence(item.portfolio)}${item.strategyNote ? `<div class="cp-strategy-note">${esc(item.strategyNote)}</div>` : ''}${renderCpCustomerOpsSwitch(item)}${renderCpCustomerOpsHistory(item)}${renderCpThemeKpis(item.kpis)}${renderCpCustomerOpsOutcome(item)}</td>
            <td>${renderCpLifecycleDraft(item)}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpPricing(items) {
  if (!items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No pricing recommendations yet.</div></div>';
  }

  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Current</th><th>Research Range</th><th>Recommendation</th><th>Reasoning</th></tr></thead>
        <tbody>${items.map((item) => {
          const rec = item.recommendation || {};
          const range = item.briefPricing && item.briefPricing.range
            ? `$${item.briefPricing.range.low}-${item.briefPricing.range.high}`
            : 'n/a';
          const current = rec.currentPrice ? `$${rec.currentPrice}/mo` : 'not set';
          const target = rec.targetPrice ? `$${rec.targetPrice}/mo` : 'review';
          const badgeCls = ['raise', 'test_raise'].includes(rec.band)
            ? 'running'
            : (['review_down', 'set_initial'].includes(rec.band) ? 'waiting' : 'complete');
          const impact = item.impact || null;
          const kpis = item.kpis || [];
          const draft = item.pricingDraft || null;
          const actionPayload = encodeURIComponent(JSON.stringify({
            date: item.date,
            slug: item.slug,
            productName: item.name,
            band: rec.band,
            targetPrice: rec.targetPrice,
            currentPrice: rec.currentPrice || null,
            mode: rec.mode || 'metadata_only',
            confidence: rec.confidence,
            reasons: rec.reasons || [],
            strategyNote: rec.strategyNote || '',
            switchedFrom: rec.switchedFrom || null,
            draft
          }));
          return `
            <tr>
              <td><a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.name)}</a></td>
              <td>${esc(current)}</td>
              <td>${esc(range)}</td>
              <td>
                <div class="cp-signals">
                  <span class="cp-badge ${badgeCls}">${esc(String(rec.band || 'hold').replace(/_/g, ' '))}</span>
                  ${rec.switchedFrom ? `<span class="cp-badge pending">switched from ${esc(String(rec.switchedFrom).replace(/_/g, ' '))}</span>` : ''}
                  <span>${esc(target)}</span>
                  <span>${esc(String(rec.mode || 'metadata_only').replace(/_/g, ' '))}</span>
                  <span>${esc(rec.confidence || 'low')} confidence</span>
                </div>
                ${renderCpPricingStatus(item, actionPayload)}
              </td>
              <td>
                ${renderCpPortfolioInfluence(item.portfolio)}
                <div class="cp-signals">${(rec.reasons || []).slice(0, 3).map((reason) => `<span>${esc(reason)}</span>`).join('')}</div>
                ${rec.strategyNote ? `<div class="cp-strategy-note">${esc(rec.strategyNote)}</div>` : ''}
                ${renderCpThemeKpis(kpis)}
                ${renderCpPricingDraft(draft)}
                ${renderCpPricingHistory(item.history, rec)}
                ${renderCpPricingImpact(impact)}
              </td>
            </tr>
          `;
        }).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpPortfolioInfluence(portfolio) {
  if (!portfolio || !portfolio.action) return '';
  const action = String(portfolio.action || 'maintain').replace(/_/g, ' ');
  const cls = portfolio.action === 'scale'
    ? 'complete'
    : (portfolio.action === 'kill' ? 'failed' : 'pending');
  const note = portfolio.strategyNote ? ` ${portfolio.strategyNote}` : '';
  return `<div class="cp-strategy-note"><span class="cp-badge ${cls}">portfolio says ${esc(action)}</span>${note ? ` ${esc(note)}` : ''}</div>`;
}

function renderCpCostIntelligence(cost) {
  if (!cost || !cost.totals) {
    return '<div style="padding:16px"><div class="cp-empty">No cost intelligence available yet.</div></div>';
  }

  const totals = cost.totals || {};
  const assumptions = cost.assumptions || {};
  const telemetry = cost.telemetry || {};
  const rows = Array.isArray(cost.byProduct) ? cost.byProduct : [];
  const notes = Array.isArray(cost.notes) ? cost.notes : [];

  return `
    <div style="padding:16px;display:grid;gap:16px">
      <div class="company-summary">
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.totalKnownMonthly || 0)}</div><div class="cp-stat-label">Known Monthly Cost</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.totalEstimatedMid || 0)}</div><div class="cp-stat-label">Estimated Monthly Run Rate</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.infraMonthly || 0)}</div><div class="cp-stat-label">Infra Monthly</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.aiActualMonthly || 0)}</div><div class="cp-stat-label">Recorded AI Cost</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.factoryAgentEstimatedMonthly || 0)}</div><div class="cp-stat-label">Factory Agent AI Est.</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney((totals.stripeFeeActualLatest || totals.stripeFeeMonthlyEstimate) || 0)}</div><div class="cp-stat-label">Stripe Fees</div></div>
        <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(totals.netContributionMonthly || 0)}</div><div class="cp-stat-label">Net Contribution</div></div>
      </div>
      <div class="cp-theme-kpis">
        <span><strong>AI range</strong>${esc(fmtMoney(totals.aiEstimatedLow || 0))} - ${esc(fmtMoney(totals.aiEstimatedHigh || 0))}</span>
        <span><strong>control plane</strong>${esc(fmtMoney(totals.controlPlaneMonthly || 0))}</span>
        <span><strong>live hosting</strong>${esc(fmtMoney(totals.deployedHostingMonthly || 0))}</span>
        <span><strong>deploy cap</strong>${esc(String(assumptions.maxRenderDeploys || 0))} products</span>
        <span><strong>max hosting at cap</strong>${esc(fmtMoney(totals.maxDeploymentHostingMonthly || 0))}</span>
        <span><strong>external requests</strong>${esc(String(totals.externalRequestCount || 0))}</span>
        <span><strong>search/api est.</strong>${esc(fmtMoney(totals.searchMonthlyEstimate || 0))}</span>
        <span><strong>agent runs</strong>${esc(String((telemetry.agentRuns && telemetry.agentRuns.totalRuns) || 0))}</span>
        ${totals.stripeGrossActualLatest ? `<span><strong>latest Stripe gross</strong>${esc(fmtMoney(totals.stripeGrossActualLatest || 0))}</span>` : ''}
        ${totals.stripeNetActualLatest ? `<span><strong>latest Stripe net</strong>${esc(fmtMoney(totals.stripeNetActualLatest || 0))}</span>` : ''}
      </div>
      <div class="cp-table-wrap">
        <table class="cp-table">
          <thead><tr><th>Product</th><th>MRR</th><th>Stripe Net</th><th>Hosting</th><th>AI</th><th>Stripe</th><th>Known Net</th><th>Margin</th><th>Signals</th></tr></thead>
          <tbody>${rows.map((item) => `
            <tr>
              <td>${item.date ? `<a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.name)}</a>` : esc(item.name)}</td>
              <td>${fmtMoney(item.mrr || 0)}</td>
              <td>${fmtMoney(item.netRevenue || 0)}</td>
              <td>${fmtMoney(item.hostingMonthly || 0)}</td>
              <td>${fmtMoney(item.aiActualMonthly || 0)}</td>
              <td>${fmtMoney(item.stripeFeeMonthlyEstimate || 0)}</td>
              <td>${fmtMoney(item.netAfterKnownCosts || 0)}</td>
              <td><span class="cp-badge ${renderCpProfitabilityClass(item.profitabilityStatus)}">${esc(String(item.contributionMargin || 0))}%</span></td>
              <td><div class="cp-signals"><span>${esc(item.deployStatus || 'pending')}</span><span>${item.subscriptions || 0} subs</span><span>${item.aiCalls30d || 0} AI calls</span><span>${esc(String(item.profitabilityStatus || 'pre_revenue').replace(/_/g, ' '))}</span></div></td>
            </tr>
          `).join('')}</tbody>
        </table>
      </div>
      ${notes.length ? `<div class="cp-pricing-trail">${notes.map((note) => `<div>${esc(note)}</div>`).join('')}</div>` : ''}
    </div>
  `;
}

function renderCpProfitabilityClass(status) {
  if (status === 'contributing') return 'complete';
  if (status === 'break_even') return 'waiting';
  if (status === 'subsidized') return 'failed';
  return 'pending';
}

function renderCpPricingImpact(impact) {
  if (!impact) return '';
  return `<div class="cp-customer-ops-outcome">${(impact.highlights || []).slice(0, 3).map((item) => `<div>${esc(item)}</div>`).join('')}</div>`;
}

function renderCpPricingDraft(draft) {
  if (!draft) return '';
  return `
    <div class="cp-recommendation">
      <strong class="cp-recommendation-lead">${esc(draft.title || 'Pricing brief')}</strong>
      <div class="cp-strategy-note">${esc(draft.summary || '')}</div>
      <details class="cp-draft-body">
        <summary>View pricing brief</summary>
        <pre>${esc(draft.body || '')}</pre>
      </details>
    </div>
  `;
}

function renderCpRedesignPlan(plan) {
  if (!plan) return '';
  return `
    <div class="cp-pricing-draft">
      <div class="cp-pricing-draft-title">Redesign Plan</div>
      ${plan.preview ? `<div class="cp-strategy-note"><strong>First slice:</strong> ${esc(plan.preview)}</div>` : ''}
      ${plan.file ? `<div class="cp-strategy-note">${esc(plan.file)}</div>` : ''}
    </div>
  `;
}

function renderCpContractStatus(buildContract, buildContractDrift, diagnostics, compact) {
  const contract = buildContract || (diagnostics && diagnostics.contractStatus) || null;
  const drift = buildContractDrift || (diagnostics && diagnostics.contractStatus && diagnostics.contractStatus.driftSummary) || null;
  if (!contract && !drift && !(diagnostics && (diagnostics.contractStatusFile || diagnostics.contractStatusJsonFile))) return '';

  const archetype = contract && (contract.archetype || (contract.summary && contract.summary.archetype));
  const requiredRoutes = contract && (contract.requiredRoutes || contract.requiredApiRoutes || (contract.summary && contract.summary.requiredRoutes)) || [];
  const requiredEntities = contract && (contract.requiredEntities || (contract.summary && contract.summary.requiredEntities)) || [];
  const requiredStates = contract && (contract.requiredUiStates || (contract.summary && contract.summary.requiredUiStates)) || [];
  const requiredModules = contract && (contract.requiredModules || (contract.summary && contract.summary.requiredModules)) || [];
  const routeDrift = drift && Array.isArray(drift.missingRoutes) ? drift.missingRoutes : [];
  const entityDrift = drift && Array.isArray(drift.missingEntities) ? drift.missingEntities : [];
  const stateDrift = drift && Array.isArray(drift.missingUiStates) ? drift.missingUiStates : [];
  const elementDrift = drift && Array.isArray(drift.missingUiElements) ? drift.missingUiElements : [];
  const otherDrift = drift && Array.isArray(drift.other) ? drift.other : [];
  const totalDrift = routeDrift.length + entityDrift.length + stateDrift.length + elementDrift.length + otherDrift.length;
  const verdict = totalDrift > 0 ? 'drift' : 'aligned';
  const badgeClass = totalDrift > 0 ? 'failed' : 'complete';
  const bodyClass = compact ? ' compact' : '';
  const chips = [];

  if (archetype) chips.push(`<span>${esc(String(archetype).replace(/_/g, ' '))}</span>`);
  if (requiredRoutes.length) chips.push(`<span>${requiredRoutes.length} route${requiredRoutes.length === 1 ? '' : 's'}</span>`);
  if (requiredEntities.length) chips.push(`<span>${requiredEntities.length} entit${requiredEntities.length === 1 ? 'y' : 'ies'}</span>`);
  if (requiredStates.length) chips.push(`<span>${requiredStates.length} UI state${requiredStates.length === 1 ? '' : 's'}</span>`);
  if (requiredModules.length && !compact) chips.push(`<span>${requiredModules.length} module${requiredModules.length === 1 ? '' : 's'}</span>`);

  const driftChips = [];
  if (routeDrift.length) driftChips.push(`<span>${routeDrift.length} missing route${routeDrift.length === 1 ? '' : 's'}</span>`);
  if (entityDrift.length) driftChips.push(`<span>${entityDrift.length} missing entit${entityDrift.length === 1 ? 'y' : 'ies'}</span>`);
  if (stateDrift.length) driftChips.push(`<span>${stateDrift.length} missing state${stateDrift.length === 1 ? '' : 's'}</span>`);
  if (elementDrift.length) driftChips.push(`<span>${elementDrift.length} missing element${elementDrift.length === 1 ? '' : 's'}</span>`);
  if (otherDrift.length && !compact) driftChips.push(`<span>${otherDrift.length} other issue${otherDrift.length === 1 ? '' : 's'}</span>`);

  const artifactFiles = diagnostics ? [diagnostics.contractStatusFile, diagnostics.contractStatusJsonFile].filter(Boolean) : [];
  const repairAction = !compact && totalDrift > 0 && diagnostics && diagnostics.date
    ? `<div class="cp-signals" style="margin-top:10px"><button class="cp-inline-btn" onclick="queueContractRepair('${diagnostics.date}')">Queue Contract Repair</button></div>`
    : '';

  return `
    <div class="cp-contract-card${bodyClass}">
      <div class="cp-contract-top">
        <div class="cp-pricing-draft-title">${compact ? 'Contract' : 'Build Contract'}</div>
        <span class="cp-badge ${badgeClass}">${esc(verdict)}</span>
      </div>
      ${chips.length ? `<div class="cp-contract-chips">${chips.join('')}</div>` : ''}
      ${driftChips.length ? `<div class="cp-contract-drift">${driftChips.join('')}</div>` : ''}
      ${!compact && totalDrift > 0 ? `
        <div class="cp-pricing-trail">
          ${routeDrift.slice(0, 3).map((item) => `<div><strong>Route:</strong> ${esc(item)}</div>`).join('')}
          ${entityDrift.slice(0, 3).map((item) => `<div><strong>Entity:</strong> ${esc(item)}</div>`).join('')}
          ${stateDrift.slice(0, 3).map((item) => `<div><strong>State:</strong> ${esc(item)}</div>`).join('')}
          ${elementDrift.slice(0, 2).map((item) => `<div><strong>Element:</strong> ${esc(item)}</div>`).join('')}
          ${otherDrift.slice(0, 2).map((item) => `<div><strong>Other:</strong> ${esc(item)}</div>`).join('')}
        </div>
      ` : ''}
      ${!compact && artifactFiles.length ? `<div class="cp-contract-files">${artifactFiles.map((file) => `<div>${esc(file)}</div>`).join('')}</div>` : ''}
      ${repairAction}
    </div>
  `;
}

function renderCpDeployVerification(plan, run, result, memory, diagnostics, agentLogs, product) {
  if (!plan) return '';
  const status = result && result.status ? result.status : 'pending';
  const statusClass = status === 'passed' ? 'complete' : (status === 'failed' ? 'failed' : 'pending');
  const primaryAction = memory && memory.recommendedAction ? memory.recommendedAction : 'run_verification';
  const checks = result && Array.isArray(result.checks) ? result.checks : [];
  const history = memory && Array.isArray(memory.history) ? memory.history : [];
  const recoveryOutcome = memory && memory.recoveryOutcome ? memory.recoveryOutcome : null;
  const controls = product && product.date && product.slug ? `
    <div class="cp-inline-actions">
      ${primaryAction === 'inspect_product'
        ? `<button class="pd-btn secondary" onclick="openProduct('${product.date}')">Inspect Product</button>
           <button class="pd-btn danger" onclick="queueDeployRecovery('${product.date}')">Queue Recovery Review</button>`
        : `<button class="pd-btn secondary" onclick="runDeployVerification('${product.date}','${product.slug}')">Run Verification</button>`}
      <button class="pd-btn primary" onclick="completeDeployVerification('${product.date}','${product.slug}','passed')">Mark Passed</button>
      <button class="pd-btn danger" onclick="completeDeployVerification('${product.date}','${product.slug}','failed')">Mark Failed</button>
    </div>
  ` : '';
  return `
    <div class="cp-pricing-draft">
      <div class="cp-pricing-draft-title">Deploy Verification</div>
      <div class="cp-customer-ops-status">
        <span class="cp-badge ${statusClass}">${esc(status)}</span>
        ${result && result.completedAt ? `<span class="cp-strategy-note">updated ${esc(elapsed(result.completedAt))} ago</span>` : ''}
      </div>
      ${memory && memory.strategyNote ? `<div class="cp-strategy-note"><strong>Current playbook:</strong> ${esc(memory.strategyNote)}</div>` : ''}
      ${plan.preview ? `<div class="cp-strategy-note">${esc(plan.preview)}</div>` : ''}
      ${run ? `<div class="cp-strategy-note"><strong>Last automated run:</strong> ${esc(run.preview || run.summary || '')}</div>` : ''}
      ${run && run.evidence && run.evidence.length ? `<div class="cp-pricing-trail">${run.evidence.slice(0, 4).map((item) => `<div>${esc(item)}</div>`).join('')}</div>` : ''}
      ${run && run.file ? `<div class="cp-strategy-note">${esc(run.file)}</div>` : ''}
      ${result && result.preview ? `<div class="cp-strategy-note"><strong>Result:</strong> ${esc(result.preview)}</div>` : ''}
      ${checks.length ? `<div class="cp-signals">${checks.map((check) => `<span>${esc(check)}</span>`).join('')}</div>` : ''}
      ${result && result.notes ? `<div class="cp-strategy-note">${esc(result.notes)}</div>` : ''}
      ${recoveryOutcome ? `<div class="cp-strategy-note"><strong>Recovery outcome:</strong> ${esc(recoveryOutcome.summary)}</div>` : ''}
      ${recoveryOutcome && (recoveryOutcome.queuedAt || recoveryOutcome.status) ? `<div class="cp-theme-kpis">
        ${recoveryOutcome.queuedAt ? `<span><strong>queued</strong> ${esc(elapsed(recoveryOutcome.queuedAt))} ago</span>` : ''}
        ${recoveryOutcome.status ? `<span><strong>status</strong> ${esc(String(recoveryOutcome.status).replace(/_/g, ' '))}</span>` : ''}
      </div>` : ''}
      ${history.length ? `<div class="cp-theme-history compact">${history.map((entry) => `<span title="${esc(`${entry.type} ${entry.outcome}${entry.notes ? `: ${entry.notes}` : ''}`)}">${esc(entry.type === 'result' ? entry.outcome : `run ${entry.outcome}`)}</span>`).join('')}</div>` : ''}
      ${renderCpDeployDiagnostics(diagnostics, agentLogs)}
      ${plan.file ? `<div class="cp-strategy-note">${esc(plan.file)}</div>` : ''}
      ${result && result.file ? `<div class="cp-strategy-note">${esc(result.file)}</div>` : ''}
      ${controls}
    </div>
  `;
}

function renderCpDeployDiagnostics(diagnostics, agentLogs) {
  if (!diagnostics) return '';
  const notes = Array.isArray(diagnostics.notes) ? diagnostics.notes : [];
  const blockers = Array.isArray(diagnostics.complianceFindings) ? diagnostics.complianceFindings : [];
  const logs = Array.isArray(agentLogs) ? agentLogs : [];
  return `
    <div class="cp-pricing-memory">
      <div class="cp-strategy-note"><strong>Deploy diagnostics:</strong> ${esc(diagnostics.statusText || 'shipped artifact summary')}</div>
      ${diagnostics.liveUrl || diagnostics.renderServiceId ? `<div class="cp-signals">
        ${diagnostics.liveUrl ? `<span>${esc(diagnostics.liveUrl)}</span>` : ''}
        ${diagnostics.renderServiceId ? `<span>render ${esc(diagnostics.renderServiceId)}</span>` : ''}
      </div>` : ''}
      ${renderCpContractStatus(diagnostics.contractStatus || null, diagnostics.contractStatus && diagnostics.contractStatus.driftSummary ? diagnostics.contractStatus.driftSummary : null, diagnostics, true)}
      ${diagnostics.reportPreview ? `<div class="cp-strategy-note">${esc(diagnostics.reportPreview)}</div>` : ''}
      ${notes.length ? `<div class="cp-pricing-trail">${notes.map((note) => `<div>${esc(note)}</div>`).join('')}</div>` : ''}
      ${blockers.length ? `<div class="cp-pricing-trail">${blockers.slice(0, 3).map((item) => `<div>${esc(item)}</div>`).join('')}</div>` : ''}
      ${logs.length ? `<details class="cp-draft-body"><summary>Recent agent logs</summary>${logs.map((log) => `<div class="cp-strategy-note"><strong>${esc(log.label)}</strong></div><pre>${esc(log.preview || '')}</pre>${log.file ? `<div class="cp-strategy-note">${esc(log.file)}</div>` : ''}`).join('')}</details>` : ''}
      ${diagnostics.reportFile ? `<div class="cp-strategy-note">${esc(diagnostics.reportFile)}</div>` : ''}
      ${diagnostics.metaFile ? `<div class="cp-strategy-note">${esc(diagnostics.metaFile)}</div>` : ''}
    </div>
  `;
}

function renderCpPricingHistory(history, recommendation) {
  const hasHistory = Array.isArray(history) && history.length;
  const hasRecommendation = recommendation && (recommendation.band || recommendation.strategyNote);
  if (!hasHistory && !hasRecommendation) return '';

  const currentBand = recommendation && recommendation.band
    ? String(recommendation.band).replace(/_/g, ' ')
    : 'hold';
  const currentSwitch = recommendation && recommendation.switchedFrom
    ? ` from ${String(recommendation.switchedFrom).replace(/_/g, ' ')}`
    : '';
  const currentNote = recommendation && recommendation.strategyNote
    ? recommendation.strategyNote
    : '';

  return `
    <div class="cp-pricing-memory">
      ${hasRecommendation ? `<div class="cp-strategy-note"><strong>Current playbook:</strong> ${esc(currentBand + currentSwitch)}${currentNote ? ` - ${esc(currentNote)}` : ''}</div>` : ''}
      ${hasHistory ? `<div class="cp-theme-history compact">
      ${history.map((entry) => {
        const label = String(entry.band || 'hold').replace(/_/g, ' ');
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        const note = entry.strategyNote ? `: ${entry.strategyNote}` : '';
        return `<span title="${esc(label + switchText + note)}">${esc(label)}</span>`;
      }).join('')}
      </div>` : ''}
      ${hasHistory ? `<div class="cp-pricing-trail">${history.slice(-3).reverse().map((entry) => {
        const label = String(entry.band || 'hold').replace(/_/g, ' ');
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        const target = entry.targetPrice ? ` -> $${entry.targetPrice}/mo` : '';
        const note = entry.strategyNote || '';
        return `<div><strong>${esc(label + switchText)}</strong>${esc(target)}${note ? ` - ${esc(note)}` : ''}</div>`;
      }).join('')}</div>` : ''}
    </div>
  `;
}

function renderCpAutomationState(automationState, verification, stageRequirements) {
  const state = automationState || {};
  const growthTask = state.latestGrowthTask || null;
  const customerOpsTask = state.latestCustomerOpsTask || null;
  const pricingTask = state.latestPricingTask || null;
  const queueSignals = [];
  if (growthTask && growthTask.status) queueSignals.push(`growth ${growthTask.status}`);
  if (customerOpsTask && customerOpsTask.status) queueSignals.push(`customer ops ${customerOpsTask.status}`);
  if (pricingTask && pricingTask.status) queueSignals.push(`pricing ${pricingTask.status}`);

  const verificationSignals = [];
  if (verification && verification.deployVerificationStatus) verificationSignals.push(`deploy verify ${verification.deployVerificationStatus}`);
  if (verification && verification.billingVerificationStatus) verificationSignals.push(`billing ${verification.billingVerificationStatus}`);

  const blockerSignals = stageRequirements && Array.isArray(stageRequirements.blockers)
    ? stageRequirements.blockers.slice(0, 3)
    : [];

  const growthHistory = Array.isArray(state.growthHistory) ? state.growthHistory : [];
  const customerOpsHistory = Array.isArray(state.customerOpsHistory) ? state.customerOpsHistory : [];
  const pricingHistory = Array.isArray(state.pricingHistory) ? state.pricingHistory : [];
  const executionOutcomes = Array.isArray(state.executionOutcomes) ? state.executionOutcomes : [];

  if (!queueSignals.length && !verificationSignals.length && !blockerSignals.length && !growthHistory.length && !customerOpsHistory.length && !pricingHistory.length && !executionOutcomes.length) {
    return '';
  }

  return `
    <div class="cp-kpi-impact compact">
      ${queueSignals.length ? `<div class="cp-theme-kpis">${queueSignals.map((item) => `<span>${esc(item)}</span>`).join('')}</div>` : ''}
      ${verificationSignals.length ? `<div class="cp-signals">${verificationSignals.map((item) => `<span>${esc(item)}</span>`).join('')}</div>` : ''}
      ${executionOutcomes.length ? `<div class="cp-theme-kpis">${executionOutcomes.map((item) => {
        const badgeClass = item.status === 'improved' ? 'complete' : (item.status === 'stalled' ? 'pending' : 'failed');
        return `<span><span class="cp-badge ${badgeClass}">${esc(item.label)} ${esc(item.status)}</span> ${esc(item.deltaLabel)}</span>`;
      }).join('')}</div>` : ''}
      ${blockerSignals.length ? `<div class="cp-strategy-note"><strong>Blockers:</strong> ${esc(blockerSignals.join(' | '))}</div>` : ''}
      ${growthHistory.length ? `<div class="cp-theme-history compact">${growthHistory.map((entry) => {
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc((entry.action || 'growth') + switchText)}">${esc(String(entry.action || 'growth').replace(/_/g, ' '))}</span>`;
      }).join('')}</div>` : ''}
      ${customerOpsHistory.length ? `<div class="cp-theme-history compact">${customerOpsHistory.map((entry) => {
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc((entry.type || 'customer_ops') + switchText)}">${esc(String(entry.type || 'customer_ops').replace(/_/g, ' '))}</span>`;
      }).join('')}</div>` : ''}
      ${pricingHistory.length ? `<div class="cp-theme-history compact">${pricingHistory.map((entry) => {
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc((entry.band || 'pricing') + switchText)}">${esc(String(entry.band || 'pricing').replace(/_/g, ' '))}</span>`;
      }).join('')}</div>` : ''}
    </div>
  `;
}

function renderCpPricingStatus(item, payload) {
  const task = item && item.task ? item.task : { status: 'ready' };
  const status = task.status || 'ready';
  const cls = status === 'completed' ? 'complete' : ((status === 'queued' || status === 'processing') ? 'running' : ((status === 'failed' || status === 'dead_letter') ? 'failed' : 'pending'));
  const requiresApproval = item && item.recommendation && item.recommendation.mode === 'live_price_change_requires_approval';
  const approvedLiveChange = !!(task && (task.approvedLiveChange || (task.action && task.action.approvedLiveChange)));
  const modeLine = renderCpPricingModeLine(item, task);
  return `
    <div class="cp-customer-ops-status">
      <span class="cp-badge ${cls}">${esc(status)}</span>
      ${modeLine}
      <div class="cp-signals">
        ${status === 'ready' ? `<button class="cp-inline-btn" onclick="queuePricingAction('${payload}')">Queue</button>` : ''}
        ${requiresApproval && !approvedLiveChange ? `<button class="cp-inline-btn" onclick="approveLivePricingAction('${payload}')">Approve Live Change</button>` : ''}
        ${status === 'queued' ? `<button class="cp-inline-btn" onclick="completePricingAction('${payload}')">Complete</button>` : ''}
        ${status === 'failed' || status === 'dead_letter' ? `<button class="cp-inline-btn" onclick="retryPricingAction('${payload}')">Retry</button>` : ''}
      </div>
      ${renderCpPricingTaskOutcome(task)}
    </div>
  `;
}

function renderCpPricingModeLine(item, task) {
  const recommendation = item && item.recommendation ? item.recommendation : {};
  const mode = String((task && task.mode) || (task && task.action && task.action.mode) || recommendation.mode || 'metadata_only').replace(/_/g, ' ');
  const approvedLiveChange = !!(task && (task.approvedLiveChange || (task.action && task.action.approvedLiveChange)));
  const applyResult = task && task.executionResult ? task.executionResult.applyResult : null;
  const resultLabel = applyResult
    ? (applyResult.applied ? 'applied' : `not applied: ${String(applyResult.reason || 'unknown').replace(/_/g, ' ')}`)
    : (approvedLiveChange ? 'live approved' : (recommendation.mode === 'live_price_change_requires_approval' ? 'awaiting approval' : 'pending result'));
  const badgeClass = applyResult
    ? (applyResult.applied ? 'complete' : 'pending')
    : (approvedLiveChange ? 'running' : 'pending');
  return `
    <div class="cp-theme-kpis">
      <span><strong>mode</strong> ${esc(mode)}</span>
      <span><span class="cp-badge ${badgeClass}">${esc(resultLabel)}</span></span>
    </div>
  `;
}

function renderCpPricingQuickActions(item, payload) {
  const recommendation = item && item.recommendation ? item.recommendation : {};
  const task = item && item.task ? item.task : { status: 'ready' };
  const status = task.status || 'ready';
  const approvedLiveChange = !!(task && (task.approvedLiveChange || (task.action && task.action.approvedLiveChange)));
  const requiresApproval = recommendation.mode === 'live_price_change_requires_approval';
  if (!recommendation.band || recommendation.band === 'hold') return '';
  return `
    <div class="cp-signals" style="margin-top:8px">
      ${status === 'ready' ? `<button class="cp-inline-btn" onclick="queuePricingAction('${payload}')">Queue pricing action</button>` : ''}
      ${requiresApproval && !approvedLiveChange ? `<button class="cp-inline-btn" onclick="approveLivePricingAction('${payload}')">Approve live pricing</button>` : ''}
    </div>
  `;
}

function renderCpPricingTaskOutcome(task) {
  if (!task || !task.resultSummary) return '';
  const parts = [task.resultSummary];
  if (task.nextStep) parts.push(`next: ${task.nextStep}`);
  const implementation = task.implementation || null;
  const draft = implementation && implementation.draft ? implementation.draft : null;
  const checklist = implementation && Array.isArray(implementation.checklist) ? implementation.checklist : [];
  return `
    <div class="cp-customer-ops-outcome">
      ${parts.map((part) => `<div>${esc(part)}</div>`).join('')}
      ${draft ? `
        <div class="cp-recommendation" style="margin-top:8px">
          <strong class="cp-recommendation-lead">${esc(draft.title || 'Pricing execution brief')}</strong>
          <div class="cp-strategy-note">${esc(draft.summary || '')}</div>
          <details class="cp-draft-body">
            <summary>View processed pricing brief</summary>
            <pre>${esc(draft.body || '')}</pre>
          </details>
        </div>
      ` : ''}
      ${checklist.length ? `<div class="cp-theme-checklist compact">${checklist.map((item) => `<span>${esc(item)}</span>`).join('')}</div>` : ''}
    </div>
  `;
}

async function queuePricingAction(payload) {
  await postPricingAction('/api/company/pricing/queue', payload);
}

async function completePricingAction(payload) {
  await postPricingAction('/api/company/pricing/complete', payload);
}

async function approveLivePricingAction(payload) {
  await postPricingAction('/api/company/pricing/approve-live', payload);
}

async function retryPricingAction(payload) {
  await postPricingAction('/api/company/pricing/retry', payload);
}

async function postPricingAction(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: decodeURIComponent(payload)
  });
  if (!res.ok) {
    throw new Error(`Pricing action failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

function renderCpRecipientHint(item) {
  if (item.recipientResolution === 'aggregate_public_threads' || item.recipientSource === 'community_threads') {
    return 'public-thread action';
  }
  if (item.recipientCount > 0) {
    return `${item.recipientCount} recipients`;
  }
  if (item.recipientResolution === 'no_recipients') {
    return 'no direct recipients yet';
  }
  if (item.recipientResolution === 'missing_slug') {
    return 'missing product context';
  }
  return 'recipient resolution pending';
}

function renderCpCustomerOpsDeliveryType(item) {
  if (!item) return '';
  if (item.recipientResolution === 'aggregate_public_threads' || item.recipientSource === 'community_threads') {
    return '<span class="cp-badge waiting">public response</span>';
  }
  if (item.recipientCount > 0) {
    return '<span class="cp-badge complete">direct outreach</span>';
  }
  return '<span class="cp-badge pending">recipient lookup</span>';
}

function renderCpCustomerOpsSwitch(item) {
  if (!item || !item.themeSwitchedFrom || item.themeSwitchedFrom === item.type) return '';
  const fromLabel = String(item.themeSwitchedFrom || '').replace(/_/g, ' ');
  const toLabel = String(item.type || '').replace(/_/g, ' ');
  return `<div class="cp-theme-switch"><span class="cp-badge waiting">playbook switched</span><span>${esc(fromLabel)} -> ${esc(toLabel)}</span></div>`;
}

function renderCpCustomerOpsHistory(item) {
  const history = item && Array.isArray(item.history) ? item.history : [];
  if (!history.length) return '';
  return `
    <div class="cp-theme-history compact">
      ${history.map((entry) => {
        const label = String(entry.type || 'customer_ops').replace(/_/g, ' ');
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc(label + switchText)}">${esc(label)}</span>`;
      }).join('')}
    </div>
  `;
}

function renderCpLifecycleDraft(item) {
  const draft = item && item.draft ? item.draft : null;
  if (!draft) return `<div class="cp-recommendation">${esc(item.recommendation || '')}</div>`;
  if (draft.channel === 'public_thread') {
    return `
      <div class="cp-recommendation">
        <strong class="cp-recommendation-lead">PUBLIC Reply Pack</strong>
        <div class="cp-strategy-note"><strong>Use case:</strong> ${esc(draft.preview || '')}</div>
        ${draft.publicReply ? `<details class="cp-draft-body"><summary>View suggested public reply</summary><pre>${esc(draft.publicReply)}</pre></details>` : ''}
        ${Array.isArray(draft.operatorNotes) && draft.operatorNotes.length ? `<div class="cp-theme-kpis">${draft.operatorNotes.map((note) => `<span>${esc(note)}</span>`).join('')}</div>` : ''}
      </div>
    `;
  }
  return `
    <div class="cp-recommendation">
      <strong class="cp-recommendation-lead">${esc((draft.channel || 'email').toUpperCase())} Draft</strong>
      <div class="cp-strategy-note"><strong>Subject:</strong> ${esc(draft.subject || '')}</div>
      <div class="cp-strategy-note"><strong>Preview:</strong> ${esc(draft.preview || '')}</div>
      <details class="cp-draft-body">
        <summary>View draft body</summary>
        <pre>${esc(draft.body || '')}</pre>
      </details>
    </div>
  `;
}

function renderCpCustomerOpsStatus(item) {
  const task = item && item.task ? item.task : { status: 'ready' };
  const status = task.status || 'ready';
  const cls = status === 'completed'
    ? 'complete'
    : ((status === 'queued' || status === 'processing') ? 'running' : ((status === 'failed' || status === 'dead_letter') ? 'failed' : 'pending'));
  const isPublicThread = item && (item.recipientResolution === 'aggregate_public_threads' || item.recipientSource === 'community_threads');
  const actionPayload = encodeURIComponent(JSON.stringify({
    date: item.date,
    slug: item.slug,
    type: item.type,
    audience: item.audience,
    title: item.title,
    productName: item.productName,
    priority: item.priority,
    count: item.count,
    reason: item.reason,
    recommendation: item.recommendation,
    draft: item.draft || null,
    recipients: item.recipients || [],
    recipientCount: item.recipientCount || 0,
    recipientSource: item.recipientSource || null,
    recipientResolution: item.recipientResolution || null,
    publicReplyUrl: task.publicReplyUrl || null
  }));

  return `
    <div class="cp-customer-ops-status">
      <span class="cp-badge ${cls}">${esc(status)}</span>
      <div class="cp-signals">
        ${status === 'ready' ? `<button class="cp-inline-btn" onclick="queueCustomerOpsAction('${actionPayload}')">Queue</button>` : ''}
        ${status === 'queued' ? `<button class="cp-inline-btn" onclick="completeCustomerOpsAction('${actionPayload}')">Complete</button>` : ''}
        ${status === 'failed' || status === 'dead_letter' ? `<button class="cp-inline-btn" onclick="retryCustomerOpsAction('${actionPayload}')">Retry</button>` : ''}
        ${status === 'completed' && isPublicThread && !task.publicReplyPosted ? `<button class="cp-inline-btn" onclick="markCustomerOpsPublicPosted('${actionPayload}')">Mark Posted</button>` : ''}
        ${status === 'completed' && isPublicThread && task.publicReplyPosted ? `<span class="cp-badge complete">posted live</span>` : ''}
      </div>
    </div>
  `;
}

function renderCpCustomerOpsOutcome(item) {
  const task = item && item.task ? item.task : null;
  if (!task) return '';

  const parts = [];
  if (item.outcome && item.outcome.targetMetric && ['communityQuestions', 'communityComplaints', 'communityFlagged', 'communityFeatureRequests'].includes(item.outcome.targetMetric)) {
    const labels = {
      communityQuestions: 'public questions',
      communityComplaints: 'public complaints',
      communityFlagged: 'flagged community replies',
      communityFeatureRequests: 'community feature requests'
    };
    const label = labels[item.outcome.targetMetric] || item.outcome.targetMetric;
    if (item.outcome.improved && item.outcome.delta !== 0) {
      parts.push(`${label} down by ${Math.abs(item.outcome.delta)}`);
    } else if (item.outcome.stalled || item.outcome.delta === 0) {
      parts.push(`${label} flat after public response`);
    } else if (item.outcome.delta !== 0) {
      parts.push(`${label} up by ${Math.abs(item.outcome.delta)}`);
    }
  }
  if (item.outcome && Array.isArray(item.outcome.highlights) && item.outcome.highlights.length) {
    parts.push(...item.outcome.highlights);
  }
  if (task.delivery && task.delivery.mode) {
    parts.push(`delivery: ${task.delivery.mode}`);
  }
  if (task.delivery && task.delivery.reason) {
    parts.push(`state: ${task.delivery.reason.replace(/_/g, ' ')}`);
  }
  if (task.publicReplyPosted) {
    parts.push('public clarification marked as posted');
  }
  if (task.publicReplyUrl) {
    parts.push(task.publicReplyUrl);
  }
  if (task.resultSummary) {
    parts.push(task.resultSummary);
  }
  if (task.nextStep) {
    parts.push(`next: ${task.nextStep}`);
  }
  if (!parts.length && task.status === 'completed') {
    parts.push('worker finished this lifecycle task');
  }
  const publicPack = task.publicReplyPack || null;
  if (!parts.length && !publicPack) return '';

  return `
    <div class="cp-customer-ops-outcome">
      ${parts.map((part) => `<div>${esc(part)}</div>`).join('')}
      ${publicPack ? `<details class="cp-draft-body"><summary>View processed public reply pack</summary><pre>${esc(publicPack.reply || '')}</pre>${Array.isArray(publicPack.operatorNotes) && publicPack.operatorNotes.length ? `<div class="cp-theme-kpis">${publicPack.operatorNotes.map((note) => `<span>${esc(note)}</span>`).join('')}</div>` : ''}</details>` : ''}
    </div>
  `;
}

async function queueCustomerOpsAction(payload) {
  await postCustomerOpsAction('/api/company/customer-ops/queue', payload);
}

async function completeCustomerOpsAction(payload) {
  await postCustomerOpsAction('/api/company/customer-ops/complete', payload);
}

async function markCustomerOpsPublicPosted(payload) {
  await postCustomerOpsAction('/api/company/customer-ops/mark-public-posted', payload);
}

async function retryCustomerOpsAction(payload) {
  await postCustomerOpsAction('/api/company/customer-ops/retry', payload);
}

async function postCustomerOpsAction(url, payload) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: decodeURIComponent(payload)
  });
  if (!res.ok) {
    throw new Error(`Customer ops action failed: ${res.status}`);
  }
  companyHash = '';
  await loadCompanyPanel(true);
}

function renderCpValidation(products) {
  const ranked = [...products].sort((a, b) => (b.topScore || 0) - (a.topScore || 0));
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Research</th><th>Demand</th><th>Signals</th></tr></thead>
        <tbody>${ranked.map(product => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
            <td class="cp-score-cell">${renderCpScoreBar(product.topScore || 0, 10)}</td>
            <td class="cp-score-cell">${renderCpScoreBar(product.demandScore || 0, 100)}</td>
            <td><div class="cp-signals"><span>${product.qualifiedLeads || 0} qualified</span><span>${product.signups} signups</span><span>${product.pilotInterests || 0} pilots</span></div></td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpScoreBar(value, max) {
  const ratio = max > 0 ? value / max : 0;
  const cls = ratio >= 0.8 ? 'high' : (ratio >= 0.5 ? 'mid' : 'low');
  return `
    <div class="cp-score-line">
      <div class="cp-score-bar"><div class="cp-score-fill ${cls}" style="width:${Math.max(0, Math.min(100, ratio * 100))}%"></div></div>
      <div class="cp-score-num">${max === 10 ? value.toFixed(1) : Math.round(value)}</div>
    </div>
  `;
}

function renderCpBuildHealth(products) {
  const ranked = [...products]
    .filter((product) => {
      if (!buildHealthContractDriftOnly) return true;
      const drift = product.buildContractDrift || null;
      if (!drift) return false;
      return ['missingRoutes', 'missingEntities', 'missingUiStates', 'missingUiElements', 'other']
        .some((key) => Array.isArray(drift[key]) && drift[key].length > 0);
    })
    .sort((a, b) => (b.factoryScore || 0) - (a.factoryScore || 0));
  if (!ranked.length) {
    return `
      <div style="padding:16px">
        <div class="cp-empty">${buildHealthContractDriftOnly ? 'No products currently have contract drift.' : 'No build health data yet.'}</div>
      </div>
    `;
  }
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Factory Score</th><th>Build</th><th>Debug</th><th>Iterate</th><th>Contract</th><th>Blockers</th></tr></thead>
        <tbody>${ranked.map(product => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
            <td class="cp-score-cell">${renderCpScoreBar(product.factoryScore || 0, 100)}</td>
            <td><span class="cp-badge ${esc(product.buildStatus)}">${esc(product.buildStatus)}</span></td>
            <td><span class="cp-badge ${esc((product.steps.find(s => s.key === 'debug') || {}).status || 'pending')}">${esc((product.steps.find(s => s.key === 'debug') || {}).status || 'pending')}</span></td>
            <td><span class="cp-badge ${esc((product.steps.find(s => s.key === 'iterate') || {}).status || 'pending')}">${esc((product.steps.find(s => s.key === 'iterate') || {}).status || 'pending')}</span></td>
            <td>${renderCpContractStatus(product.buildContract, product.buildContractDrift, product.deployDiagnostics, true)}</td>
            <td>${renderCpBlockers(product)}${hasContractDrift(product) ? `<div style="margin-top:8px" class="cp-signals"><button class="cp-inline-btn" onclick="openProductRepair('${product.date}')">Inspect</button><button class="cp-inline-btn" onclick="queueContractRepair('${product.date}')">Queue Contract Repair</button></div>` : ''}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpBlockers(product) {
  const blockers = product.factoryBlockers || [];
  if (product.pipelineRunIssue) {
    blockers.unshift(`${product.pipelineRunIssue.step} ${product.pipelineRunIssue.type}: ${product.pipelineRunIssue.detail || 'agent run requires review'}`);
  }
  if (!blockers.length) return '<span class="cp-badge complete">None</span>';
  return `<div class="cp-signals">${blockers.slice(0, 2).map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function hasContractDrift(product) {
  const drift = product && product.buildContractDrift ? product.buildContractDrift : null;
  if (!drift) return false;
  return ['missingRoutes', 'missingEntities', 'missingUiStates', 'missingUiElements', 'other']
    .some((key) => Array.isArray(drift[key]) && drift[key].length > 0);
}

function renderCpPostLaunch(products) {
  const ranked = [...products].sort((a, b) => (b.postLaunchScore || 0) - (a.postLaunchScore || 0));
  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Post-Launch</th><th>Support</th><th>Feedback</th><th>Billing</th><th>Lifecycle</th><th>Blockers</th></tr></thead>
        <tbody>${ranked.map(product => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a></td>
            <td class="cp-score-cell">${renderCpScoreBar(product.postLaunchScore || 0, 100)}</td>
            <td><div class="cp-signals"><span>${product.supportRequests ? product.supportRequests.total : 0} total</span><span>${product.supportRequests ? product.supportRequests.unanswered : 0} unanswered</span></div></td>
            <td><div class="cp-signals"><span>${product.feedbackSummary && product.feedbackSummary.total || 0} feedback</span><span>${product.feedbackSummary && product.feedbackSummary.byCategory && (product.feedbackSummary.byCategory.bug || 0) || 0} bugs</span></div></td>
            <td>${renderCpBillingState(product.billing, product.revenueSignal)}</td>
            <td>${renderCpLifecycleState(product.lifecycle)}</td>
            <td>${(product.postLaunchBlockers || []).length ? `<div class="cp-signals">${product.postLaunchBlockers.slice(0, 2).map(item => `<span>${esc(item)}</span>`).join('')}</div>` : '<span class="cp-badge complete">None</span>'}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpBillingState(billing, revenue) {
  const signals = [];
  if (revenue && revenue.count) signals.push(`${revenue.count} subs`);
  if (revenue && revenue.mrr) signals.push(`${fmtMoney(revenue.mrr)} MRR`);
  if (billing && billing.lastSubscriptionStatus) signals.push(billing.lastSubscriptionStatus);
  if (billing && billing.paymentFailures) signals.push(`${billing.paymentFailures} failed payment${billing.paymentFailures === 1 ? '' : 's'}`);
  if (!signals.length) return '<span class="cp-badge pending">No billing events</span>';
  return `<div class="cp-signals">${signals.map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpLifecycleState(lifecycle) {
  if (!lifecycle) return '<span class="cp-badge pending">No customer lifecycle data</span>';
  const signals = [];
  if (lifecycle.active) signals.push(`${lifecycle.active} active`);
  if (lifecycle.trialing) signals.push(`${lifecycle.trialing} trialing`);
  if (lifecycle.checkoutCompleted) signals.push(`${lifecycle.checkoutCompleted} just converted`);
  if (lifecycle.pastDue) signals.push(`${lifecycle.pastDue} past due`);
  if (lifecycle.canceled) signals.push(`${lifecycle.canceled} canceled`);
  if (!signals.length) return '<span class="cp-badge pending">No lifecycle events</span>';
  return `<div class="cp-signals">${signals.map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpIterationPriority(items) {
  if (!items.length) {
    return '<div style="padding:16px"><div class="cp-empty">No eligible post-launch iteration targets yet.</div></div>';
  }

  return `
    <div class="cp-table-wrap">
      <table class="cp-table">
        <thead><tr><th>Product</th><th>Priority</th><th>Status</th><th>Drivers</th><th>Revenue Risk</th><th>Recommendation</th><th>Breakdown</th></tr></thead>
        <tbody>${items.map(item => `
          <tr>
            <td><a class="cp-link" onclick="openProduct('${item.date}')">${esc(item.name)}</a></td>
            <td class="cp-score-cell">${renderCpScoreBar(item.score || 0, 100)}</td>
            <td>
              <div class="cp-signals">
                <span>${esc(item.deployStatus || 'pending')}</span>
                <span>${esc(item.iterateStatus || 'pending')}</span>
              </div>
              <div class="cp-iteration-theme-row">${renderCpActionClass(item.actionClass)}</div>
              ${renderCpThemeSwitch(item.themeSwitchedFrom, item.actionClass)}
              ${renderCpThemeHistory(item.themeHistory, true)}
            </td>
            <td>${item.reasons && item.reasons.length ? `<div class="cp-signals">${item.reasons.slice(0, 3).map(reason => `<span>${esc(reason)}</span>`).join('')}</div>` : '<span class="cp-badge complete">Baseline</span>'}</td>
            <td>${renderCpIterationLifecycle(item.revenue, item.lifecycle)}</td>
            <td>
              <div class="cp-recommendation"><strong class="cp-recommendation-lead">Next move</strong>${esc(item.recommendation || 'Monitor and improve based on new signal.')}</div>
              ${item.strategyNote ? `<div class="cp-strategy-note">${esc(item.strategyNote)}</div>` : ''}
              ${renderCpUsageDropoff(item.usage, item.actionClass)}
              ${renderCpFeatureDiagnosis(item.featureSignals)}
              ${renderCpMarketPressure(item.communitySnapshot, item.competitorSnapshot)}
              ${renderCpPricingHint(item.pricingRecommendation, item.briefPricing)}
              ${['pricing_optimization', 'pricing_recovery'].includes(item.actionClass) ? renderCpPricingQuickActions({
                recommendation: item.pricingRecommendation,
                task: item.pricingTask
              }, encodeURIComponent(JSON.stringify({
                date: item.date,
                slug: item.slug,
                productName: item.name,
                band: item.pricingRecommendation && item.pricingRecommendation.band,
                targetPrice: item.pricingRecommendation && item.pricingRecommendation.targetPrice,
                currentPrice: item.pricingRecommendation && item.pricingRecommendation.currentPrice || null,
                mode: item.pricingRecommendation && item.pricingRecommendation.mode || 'metadata_only',
                confidence: item.pricingRecommendation && item.pricingRecommendation.confidence,
                reasons: item.pricingRecommendation && item.pricingRecommendation.reasons || [],
                strategyNote: item.pricingRecommendation && item.pricingRecommendation.strategyNote || '',
                switchedFrom: item.pricingRecommendation && item.pricingRecommendation.switchedFrom || null,
                draft: item.pricingDraft || null
              }))) : ''}
              ${['pricing_optimization', 'pricing_recovery'].includes(item.actionClass) ? renderCpPricingHistory(item.pricingHistory, item.pricingRecommendation) : ''}
              ${renderCpPricingPriorityImpact(item.pricingImpact, item.pricingImpactSignal)}
              ${item.actionClass === 'architecture_redesign' ? renderCpRedesignPlan(item.redesignPlan) : ''}
              ${item.deployStatus === 'deployed' ? renderCpDeployVerification(item.deployVerification, item.deployVerificationRun, item.deployVerificationResult, item.deployVerificationMemory, item.deployDiagnostics, item.deployAgentLogs, { date: item.date, slug: item.slug, name: item.name }) : ''}
              ${renderCpProfitabilityImpact(item.profitability)}
              ${renderCpLifecycleOpsImpact(item.lifecycleOpsImpact)}
              ${renderCpAutomationState(item.automationState, item.verification, item.stageRequirements)}
              ${renderCpThemeChecklist(item.actionClass, true)}
              ${renderCpThemeKpis(item.kpis)}
              ${renderCpKpiImpact(item.kpiImpact, true)}
            </td>
            <td>${renderCpPriorityBreakdown(item.breakdown)}</td>
          </tr>
        `).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCpActionClass(actionClass) {
  const label = String(actionClass || 'core_experience').replace(/_/g, ' ');
  const cls = ['billing_recovery', 'retention_recovery', 'churn_prevention', 'revenue_protection', 'pricing_recovery'].includes(actionClass)
    ? 'failed'
    : (['support_clearance', 'launch_readiness', 'distribution_scaling', 'scale_paid_traction', 'onboarding_conversion', 'pricing_optimization', 'architecture_redesign'].includes(actionClass)
      ? 'running'
      : 'pending');
  return `<span class="cp-badge ${cls}">${esc(label)}</span>`;
}

function renderCpThemeSwitch(themeSwitchedFrom, actionClass) {
  if (!themeSwitchedFrom || themeSwitchedFrom === actionClass) return '';
  const fromLabel = String(themeSwitchedFrom).replace(/_/g, ' ');
  const toLabel = String(actionClass || 'core_experience').replace(/_/g, ' ');
  return `<div class="cp-theme-switch"><span class="cp-badge waiting">theme switched</span><span>${esc(fromLabel)} -> ${esc(toLabel)}</span></div>`;
}

function renderCpUsageDropoff(usage, actionClass) {
  if (!usage) return '';
  const signals = [];
  if (actionClass === 'onboarding_conversion' && Number(usage.signedUp || 0) > 0) {
    signals.push(`${usage.signedUp || 0} signed up -> ${usage.activated || 0} activated (${usage.activationRate || 0}% activation)`);
  }
  if (actionClass === 'core_experience' && Number(usage.activated || 0) > 0) {
    signals.push(`${usage.activated || 0} activated -> ${usage.repeatUsers || 0} repeat (${usage.repeatRate || 0}% repeat)`);
  }
  if (actionClass === 'architecture_redesign' && Number(usage.signedUp || 0) > 0) {
    signals.push(`${usage.signedUp || 0} signed up -> ${usage.activated || 0} activated -> ${usage.repeatUsers || 0} repeat`);
  }
  if (!signals.length && Number(usage.authPromptedUsers || 0) > 0 && Number(usage.signedUp || 0) === 0) {
    signals.push(`${usage.authPromptedUsers || 0} auth prompted -> 0 signed up`);
  }
  if (!signals.length) return '';
  return `<div class="cp-usage-dropoff">${signals.map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpFeatureDiagnosis(featureSignals) {
  if (!featureSignals) return '';
  const signals = [];
  if (featureSignals.completionGapFeature) {
    const feature = featureSignals.completionGapFeature;
    signals.push(`${feature.label} ${feature.starts || 0} starts -> ${feature.completions || 0} completions`);
  }
  if (featureSignals.failureHeavyFeature) {
    const feature = featureSignals.failureHeavyFeature;
    signals.push(`${feature.label} ${feature.failures || 0} failures`);
  }
  if (featureSignals.repeatDriver) {
    const feature = featureSignals.repeatDriver;
    signals.push(`${feature.label} driving repeat with ${feature.completions || 0} completions`);
  }
  if (!signals.length) return '';
  return `<div class="cp-usage-dropoff">${signals.map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpMarketPressure(communitySnapshot, competitorSnapshot) {
  const signals = [];
  if (communitySnapshot) {
    const complaints = Number((communitySnapshot.byFlag && communitySnapshot.byFlag.complaint) || 0);
    const questions = Number((communitySnapshot.byFlag && communitySnapshot.byFlag.question) || 0);
    const featureRequests = Number((communitySnapshot.byFlag && communitySnapshot.byFlag.feature_request) || 0);
    if (communitySnapshot.flaggedReplies) {
      signals.push(`${communitySnapshot.flaggedReplies} flagged community replies`);
    }
    if (complaints > 0) signals.push(`${complaints} complaint signal${complaints === 1 ? '' : 's'}`);
    if (questions > 0) signals.push(`${questions} public question${questions === 1 ? '' : 's'}`);
    if (featureRequests > 0) signals.push(`${featureRequests} community feature request${featureRequests === 1 ? '' : 's'}`);
  }
  if (competitorSnapshot && competitorSnapshot.hasBrief) {
    signals.push(`${competitorSnapshot.mentionCount || 0} competitor mention${Number(competitorSnapshot.mentionCount || 0) === 1 ? '' : 's'}`);
    signals.push(`${competitorSnapshot.competitorsTracked || 0} tracked rival${Number(competitorSnapshot.competitorsTracked || 0) === 1 ? '' : 's'}`);
  }
  if (!signals.length) return '';
  return `<div class="cp-market-pressure">${signals.map((item) => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpPricingHint(pricingRecommendation, briefPricing) {
  if (!pricingRecommendation || pricingRecommendation.band === 'hold') return '';
  const range = briefPricing && briefPricing.range
    ? `$${briefPricing.range.low}-${briefPricing.range.high}`
    : 'researched range';
  const target = pricingRecommendation.targetPrice ? `$${pricingRecommendation.targetPrice}/mo` : range;
  const label = String(pricingRecommendation.band || 'hold').replace(/_/g, ' ');
  return `
    <div class="cp-usage-dropoff">
      <span>pricing ${esc(label)}</span>
      <span>target ${esc(target)}</span>
      <span>${esc(pricingRecommendation.confidence || 'low')} confidence</span>
    </div>
  `;
}

function renderCpPricingPriorityImpact(pricingImpact, pricingImpactSignal) {
  if (!pricingImpact || !pricingImpact.latest) return '';
  const highlights = Array.isArray(pricingImpact.highlights) ? pricingImpact.highlights.slice(0, 2) : [];
  const badgeClass = pricingImpactSignal > 0 ? 'complete' : (pricingImpactSignal < 0 ? 'failed' : 'pending');
  const badgeLabel = pricingImpactSignal > 0
    ? 'pricing improving'
    : (pricingImpactSignal < 0 ? 'pricing hurting conversion' : 'pricing flat');
  return `
    <div class="cp-kpi-impact compact">
      <div class="cp-theme-kpis">
        <span><span class="cp-badge ${badgeClass}">${esc(badgeLabel)}</span></span>
        ${highlights.map((item) => `<span>${esc(item)}</span>`).join('')}
      </div>
    </div>
  `;
}

function renderCpProfitabilityImpact(profitability) {
  if (!profitability || !profitability.status) return '';
  const label = String(profitability.status).replace(/_/g, ' ');
  return `
    <div class="cp-kpi-impact compact">
      <div class="cp-theme-kpis">
        <span><strong>margin</strong>${esc(String(profitability.margin || 0))}%</span>
        <span><strong>contribution</strong>${esc(fmtMoney(profitability.contribution || 0))}</span>
        <span><strong>status</strong>${esc(label)}</span>
      </div>
    </div>
  `;
}

function renderCpThemeHistory(history, compact = false) {
  if (!Array.isArray(history) || !history.length) return '';
  const cls = compact ? 'cp-theme-history compact' : 'cp-theme-history';
  return `
    <div class="${cls}">
      ${history.map((entry) => {
        const label = String(entry.actionClass || 'core_experience').replace(/_/g, ' ');
        const switchText = entry.switchedFrom ? ` from ${String(entry.switchedFrom).replace(/_/g, ' ')}` : '';
        return `<span title="${esc(label + switchText)}">${esc(label)}</span>`;
      }).join('')}
    </div>
  `;
}

function getThemeChecklist(actionClass) {
  const checklistMap = {
    billing_recovery: ['Reduce payment friction', 'Clarify upgrade value', 'Make recovery paths obvious'],
    retention_recovery: ['Help past-due users succeed again', 'Reduce core workflow friction', 'Clarify next steps after login'],
    churn_prevention: ['Address cancellation causes', 'Improve onboarding/activation', 'Remove repeat frustrations'],
    revenue_protection: ['Fix paid-user bugs first', 'Protect premium workflows', 'Avoid unrelated feature expansion'],
    retention_support: ['Reduce repeated support questions', 'Improve empty/error states', 'Smooth customer experience'],
    scale_paid_traction: ['Improve paid conversion', 'Strengthen retention', 'Scale the best channel carefully'],
    pricing_optimization: ['Test stronger pricing carefully', 'Improve plan packaging and value framing', 'Protect conversion while raising revenue'],
    pricing_recovery: ['Reduce offer friction', 'Clarify pricing and plan fit', 'Repair conversion before another price increase'],
    bug_fixing: ['Fix visible bugs first', 'Stabilize core workflows', 'Defer polish-only work'],
    support_clearance: ['Answer recurring confusion in-product', 'Add clearer guidance', 'Reduce manual support load'],
    launch_readiness: ['Finish deploy blockers', 'Verify monetization path', 'Improve trust/onboarding basics'],
    distribution_scaling: ['Improve activation from incoming traffic', 'Tighten landing-to-product continuity', 'Increase conversion on strong channels'],
    feature_delivery: ['Ship the most-requested improvement', 'Keep scope tight', 'Avoid destabilizing the product'],
    architecture_redesign: ['Simplify the core workflow', 'Remove duplicated or competing paths', 'Fix root structure before more patching'],
    finish_launch: ['Complete shippability work', 'Connect demand to monetization', 'Avoid extra marketing before launch'],
    onboarding_conversion: ['Improve first-run clarity', 'Make activation easier', 'Reduce early drop-off'],
    core_experience: ['Improve the core workflow', 'Reduce user friction', 'Favor real-user value over extras']
  };
  return checklistMap[actionClass] || checklistMap.core_experience;
}

function renderCpThemeChecklist(actionClass, compact = false) {
  const items = getThemeChecklist(actionClass);
  const cls = compact ? 'cp-theme-checklist compact' : 'cp-theme-checklist';
  return `<div class="${cls}">${items.map(item => `<span>${esc(item)}</span>`).join('')}</div>`;
}

function renderCpThemeKpis(kpis) {
  if (!Array.isArray(kpis) || !kpis.length) return '';
  return `<div class="cp-theme-kpis">${kpis.map((kpi) => `<span><strong>${esc(String(kpi.value))}</strong> ${esc(kpi.label)}</span>`).join('')}</div>`;
}

function renderCpKpiImpact(kpiImpact, compact = false) {
  if (!kpiImpact) return '';
  const highlights = Array.isArray(kpiImpact.highlights) ? kpiImpact.highlights : [];
  const deltas = kpiImpact.deltas || {};
  const deltaEntries = Object.entries(deltas).filter(([, value]) => value !== 0).slice(0, compact ? 3 : 6);
  if (!highlights.length && !deltaEntries.length) {
    return `<div class="cp-kpi-impact ${compact ? 'compact' : ''}"><span class="cp-badge pending">No KPI movement yet</span></div>`;
  }
  return `
    <div class="cp-kpi-impact ${compact ? 'compact' : ''}">
      <div class="cp-recommendation-lead">Measured Impact</div>
      ${highlights.length ? `<div class="cp-theme-kpis">${highlights.map(item => `<span><strong>+</strong> ${esc(item)}</span>`).join('')}</div>` : ''}
      ${deltaEntries.length ? `<div class="cp-signals">${deltaEntries.map(([key, value]) => `<span>${esc(formatImpactKey(key))}: ${esc(formatImpactDelta(value))}</span>`).join('')}</div>` : ''}
    </div>
  `;
}

function renderCpLifecycleOpsImpact(impact) {
  if (!impact) return '';
  const metricLabel = String(impact.targetMetric || 'metric').replace(/([A-Z])/g, ' $1').toLowerCase();
  const stateLabel = impact.improved
    ? 'lifecycle improving'
    : (impact.stalled ? 'lifecycle flat' : 'lifecycle slipping');
  const badgeClass = impact.improved ? 'complete' : (impact.stalled ? 'pending' : 'failed');
  const deltaLabel = `${impact.before} -> ${impact.after}`;
  const summary = impact.improved
    ? `Customer ops improved ${metricLabel}.`
    : (impact.stalled
      ? `Customer ops has not moved ${metricLabel} yet.`
      : `Customer ops did not improve ${metricLabel}.`);

  return `
    <div class="cp-kpi-impact compact">
      <div class="cp-theme-kpis">
        <span><strong>${esc(deltaLabel)}</strong> ${esc(metricLabel)}</span>
        <span><span class="cp-badge ${badgeClass}">${esc(stateLabel)}</span></span>
      </div>
      <div class="cp-strategy-note">${esc(summary)}</div>
    </div>
  `;
}

function formatImpactKey(key) {
  return String(key).replace(/([A-Z])/g, ' $1').toLowerCase();
}

function formatImpactDelta(value) {
  const num = Number(value || 0);
  return `${num > 0 ? '+' : ''}${num}`;
}

function renderCpPriorityBreakdown(breakdown) {
  if (!breakdown) return '<span class="cp-empty">None</span>';
  const entries = Object.entries(breakdown).filter(([, value]) => value > 0);
  if (!entries.length) return '<span class="cp-badge pending">Low signal</span>';
  return `<div class="cp-signals cp-priority-breakdown">${entries.map(([key, value]) => `<span>${esc(key.replace(/([A-Z])/g, ' $1').toLowerCase())}: ${Math.round(value)}</span>`).join('')}</div>`;
}

function renderCpRevenueSignal(revenue) {
  if (!revenue || (!revenue.count && !revenue.mrr)) {
    return '<span class="cp-badge pending">No direct revenue</span>';
  }
  return `<div class="cp-signals"><span>${revenue.count || 0} subs</span><span>${fmtMoney(revenue.mrr || 0)} MRR</span></div>`;
}

function renderCpIterationLifecycle(revenue, lifecycle) {
  const activeSubs = revenue && revenue.count ? revenue.count : 0;
  const mrr = revenue && revenue.mrr ? revenue.mrr : 0;
  const paymentFailures = lifecycle && lifecycle.paymentFailures ? lifecycle.paymentFailures : 0;
  const status = lifecycle && lifecycle.lastSubscriptionStatus ? lifecycle.lastSubscriptionStatus : '';
  const riskClass = paymentFailures > 0 || status === 'past_due' || status === 'unpaid'
    ? 'failed'
    : (status === 'canceled' ? 'running' : (activeSubs > 0 ? 'complete' : 'pending'));
  const riskLabel = paymentFailures > 0
    ? `${paymentFailures} payment failure${paymentFailures === 1 ? '' : 's'}`
    : (status ? status.replace(/_/g, ' ') : (activeSubs > 0 ? 'paying customers' : 'no direct revenue'));

  return `
    <div class="cp-iteration-risk">
      <span class="cp-badge ${riskClass}">${esc(riskLabel)}</span>
      <div class="cp-signals">
        <span>${activeSubs} subs</span>
        <span>${fmtMoney(mrr)} MRR</span>
      </div>
    </div>
  `;
}

function renderCpDeploy(products) {
  const groups = {
    deployed: products.filter(p => p.deployStatus === 'deployed'),
    ready: products.filter(p => p.deployStatus === 'ready'),
    pending: products.filter(p => !['deployed', 'ready'].includes(p.deployStatus))
  };

  return `
    <div class="cp-deploy-grid" style="padding:16px">
      ${['deployed', 'ready', 'pending'].map(key => `
        <div class="cp-deploy-group">
          <div class="cp-deploy-head ${key}">${key === 'deployed' ? 'Deployed' : key === 'ready' ? 'Ready To Deploy' : 'Not Yet Built'}</div>
          ${groups[key].length ? groups[key].map(product => `
            <div class="cp-deploy-item">
              <div>
                <a class="cp-link" onclick="openProduct('${product.date}')">${esc(product.name)}</a>
                <div class="cp-deploy-meta">${product.liveUrl ? esc(product.liveUrl) : esc(product.currentStep)}</div>
                ${product.deployVerification ? renderCpDeployVerification(product.deployVerification, product.deployVerificationRun, product.deployVerificationResult, product.deployVerificationMemory, product.deployDiagnostics, product.deployAgentLogs, { date: product.date, slug: product.slug, name: product.name }) : ''}
              </div>
              <span class="cp-badge ${esc(product.deployStatus)}">${esc(product.deployStatus)}</span>
            </div>
          `).join('') : '<div class="cp-empty">None</div>'}
        </div>
      `).join('')}
    </div>
  `;
}

function renderCpRevenue(data) {
  const totals = data.totals || {};
  const revenue = totals.revenue || {};
  return `
    <div style="padding:16px;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
      <div class="cp-stat"><div class="cp-stat-value">${fmtMoney(revenue.mrr || 0)}</div><div class="cp-stat-label">Monthly Recurring Revenue</div></div>
      <div class="cp-stat"><div class="cp-stat-value">${revenue.count || 0}</div><div class="cp-stat-label">Subscriptions</div></div>
      <div class="cp-stat"><div class="cp-stat-value">${totals.qualifiedLeads || 0}</div><div class="cp-stat-label">Qualified Leads</div></div>
      <div class="cp-stat"><div class="cp-stat-value">${totals.pilotInterests || 0}</div><div class="cp-stat-label">Pilot Interest</div></div>
      <div class="cp-stat"><div class="cp-stat-value">${totals.signups || 0}</div><div class="cp-stat-label">Total Signups</div></div>
    </div>
  `;
}

// ===== FEEDBACK TAB =====
async function loadFeedbackPage() {
  const el = document.getElementById('feedbackPage');
  el.innerHTML = '<p class="muted">Loading feedback data...</p>';

  try {
    const res = await fetch('/api/feedback');
    const data = await res.json();
    const products = data.products || [];

    if (products.length === 0) {
      el.innerHTML = '<div class="card"><h3>No Feedback Yet</h3><p class="muted">Feedback will appear here once deployed products start receiving user input.</p></div>';
      return;
    }

    let html = '<h2>Customer Feedback</h2>';

    for (const p of products) {
      const name = p.slug.replace(/^\d{4}-\d{2}-\d{2}-/, '').split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

      html += '<div class="card" style="margin-bottom:16px">';
      html += '<h3>' + name + '</h3>';
      html += '<div style="display:flex;gap:16px;margin-bottom:12px;flex-wrap:wrap">';
      html += '<span class="badge">Total: ' + p.total + '</span>';

      var typeColors = { form: '#6366f1', email_reply: '#10b981', telemetry: '#64748b', bug_report: '#ef4444' };
      for (var type in (p.byType || {})) {
        var color = typeColors[type] || '#64748b';
        html += '<span class="badge" style="background:' + color + '20;color:' + color + ';border:1px solid ' + color + '40">' + type.replace('_', ' ') + ': ' + p.byType[type] + '</span>';
      }
      html += '</div>';

      var catColors = { bug: '#ef4444', feature_request: '#8b5cf6', ux_issue: '#f59e0b', praise: '#10b981', general: '#64748b', error: '#ef4444', usage: '#3b82f6' };
      if (Object.keys(p.byCategory || {}).length > 0) {
        html += '<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">';
        for (var cat in p.byCategory) {
          var c = catColors[cat] || '#64748b';
          html += '<span style="font-size:12px;color:' + c + '">' + cat.replace('_', ' ') + ': ' + p.byCategory[cat] + '</span>';
        }
        html += '</div>';
      }

      if (p.recent && p.recent.length > 0) {
        html += '<div style="border-top:1px solid #333;padding-top:10px;margin-top:8px">';
        html += '<h4 style="margin:0 0 8px;font-size:13px;color:#888">Recent Feedback</h4>';
        for (var i = 0; i < Math.min(p.recent.length, 8); i++) {
          var entry = p.recent[i];
          var msg = (entry.content && entry.content.message) || '(no message)';
          var entryType = entry.type.replace('_', ' ');
          var entryCat = (entry.category || '').replace('_', ' ');
          var date = entry.metadata.receivedAt ? new Date(entry.metadata.receivedAt).toLocaleDateString() : '';
          var catColor = catColors[entry.category] || '#888';

          html += '<div style="padding:6px 0;border-bottom:1px solid #222;font-size:13px">';
          html += '<span style="color:' + catColor + ';font-weight:600;text-transform:uppercase;font-size:11px">' + entryCat + '</span>';
          html += ' <span style="color:#666;font-size:11px">' + entryType + ' &middot; ' + date + '</span>';
          html += '<div style="color:#ccc;margin-top:2px">' + msg.slice(0, 200).replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>';
          html += '</div>';
        }
        html += '</div>';
      }

      html += '</div>';
    }

    el.innerHTML = html;
  } catch (err) {
    el.innerHTML = '<div class="card"><p class="muted">Failed to load feedback: ' + err.message + '</p></div>';
  }
}

// ================================================================
// PRODUCT FUNNEL
// ================================================================

async function loadFunnelPage() {
  var container = document.getElementById('funnelContainer');
  if (!container) return;
  try {
    var res = await fetch('/api/funnel/summary');
    var data = await res.json();
    var stages = data.stages || {};
    var counts = data.counts || {};

    var stageOrder = ['validate', 'build', 'deploy', 'iterate', 'graveyard'];
    var stageColors = { validate: '#3b82f6', build: '#f59e0b', deploy: '#8b5cf6', iterate: '#22c55e', graveyard: '#666' };
    var stageLabels = { validate: 'Validating', build: 'Building', deploy: 'Deploying', iterate: 'Live', graveyard: 'Graveyard' };

    var html = '<div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">';
    for (var si = 0; si < stageOrder.length; si++) {
      var s = stageOrder[si];
      html += '<div style="background:var(--bg-secondary,#1a1a2e);padding:12px 20px;border-radius:8px;border-top:3px solid ' + stageColors[s] + ';min-width:100px;text-align:center;">';
      html += '<div style="font-size:24px;font-weight:bold;color:' + stageColors[s] + ';">' + (counts[s] || 0) + '</div>';
      html += '<div style="font-size:12px;color:var(--text-muted,#888);">' + stageLabels[s] + '</div>';
      html += '</div>';
    }
    html += '<div style="background:var(--bg-secondary,#1a1a2e);padding:12px 20px;border-radius:8px;border-top:3px solid #ef4444;min-width:100px;text-align:center;">';
    html += '<div style="font-size:24px;font-weight:bold;color:#ef4444;">' + data.activeDeploys + '/' + data.maxDeploys + '</div>';
    html += '<div style="font-size:12px;color:var(--text-muted,#888);">Render Cap</div>';
    html += '</div></div>';

    // Render each stage as a section
    for (var si2 = 0; si2 < stageOrder.length; si2++) {
      var stage = stageOrder[si2];
      var items = stages[stage] || [];
      if (items.length === 0 && stage === 'graveyard') continue;

      html += '<div class="card" style="margin-bottom:12px;">';
      html += '<div class="card-header"><span class="card-title" style="color:' + stageColors[stage] + ';">' + stageLabels[stage] + ' (' + items.length + ')</span></div>';

      if (items.length === 0) {
        html += '<p class="muted" style="padding:12px;">No products in this stage</p>';
      } else {
        html += '<div style="padding:8px;">';
        for (var ii = 0; ii < items.length; ii++) {
          var item = items[ii];
          html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-bottom:1px solid var(--bg-tertiary,#0f0f23);">';
          html += '<div>';
          html += '<strong style="color:var(--text-primary,#e0e0e0);">' + esc(item.name) + '</strong>';
          html += '<span style="color:var(--text-muted,#888);font-size:12px;margin-left:8px;">' + esc(item.key) + '</span>';
          if (item.batchIndex > 0) html += '<span style="background:#3b82f6;color:#fff;padding:1px 6px;border-radius:4px;font-size:10px;margin-left:6px;">batch #' + (item.batchIndex + 1) + '</span>';
          html += '</div>';
          html += '<div style="display:flex;align-items:center;gap:12px;">';
          html += '<span style="color:var(--text-muted,#888);font-size:12px;">Score: ' + item.score + '/10</span>';
          html += '<span style="color:var(--text-muted,#888);font-size:12px;">Demand: ' + item.demandScore + '/100</span>';
          html += '<span style="color:var(--text-muted,#888);font-size:12px;">Signups: ' + item.signups + '</span>';
          if (item.liveUrl) html += '<a href="' + esc(item.liveUrl) + '" target="_blank" style="color:#22c55e;font-size:12px;">Live</a>';
          if (stage === 'validate') html += '<button class="btn btn-sm" style="background:#22c55e;color:#fff;border:none;padding:2px 8px;border-radius:4px;cursor:pointer;font-size:11px;" onclick="funnelPromote(\'' + item.key + '\')">Promote</button>';
          if (stage !== 'graveyard') html += '<button class="btn btn-sm" style="background:#ef4444;color:#fff;border:none;padding:2px 8px;border-radius:4px;cursor:pointer;font-size:11px;" onclick="funnelCull(\'' + item.key + '\')">Cull</button>';
          html += '</div></div>';
        }
        html += '</div>';
      }
      html += '</div>';
    }

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = '<p class="muted" style="padding:16px;">Failed to load funnel: ' + err.message + '</p>';
  }
}

async function funnelPromote(key) {
  if (!confirm('Promote ' + key + ' to build stage?')) return;
  try {
    await fetch('/api/pipeline/' + key + '/promote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    loadFunnelPage();
  } catch (e) { alert('Error: ' + e.message); }
}

async function funnelCull(key) {
  if (!confirm('Cull ' + key + '? This will stop all processing.')) return;
  try {
    await fetch('/api/pipeline/' + key + '/cull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"reason":"manual_cull"}' });
    loadFunnelPage();
  } catch (e) { alert('Error: ' + e.message); }
}

// ================================================================
// SOCIAL DRAFTS
// ================================================================

async function loadDraftsPage() {
  const container = document.getElementById('draftsContainer');
  if (!container) return;
  try {
    const res = await fetch('/api/social/drafts');
    const data = await res.json();
    const drafts = data.drafts || [];

    const badge = document.getElementById('draftBadge');
    if (badge) {
      if (drafts.length > 0) { badge.textContent = drafts.length; badge.style.display = 'inline'; }
      else { badge.style.display = 'none'; }
    }

    const postAllBtn = document.getElementById('postAllBtn');
    if (postAllBtn) postAllBtn.style.display = drafts.length > 0 ? 'inline-block' : 'none';

    if (drafts.length === 0) {
      container.innerHTML = '<p class="muted" style="padding:16px">No pending drafts. Drafts appear here when the content pipeline generates social posts.</p>';
      return;
    }

    const pIcons = { twitter: 'X', reddit: 'R', linkedin: 'in', hackernews: 'HN' };
    const pColors = { twitter: '#1da1f2', reddit: '#ff4500', linkedin: '#0077b5', hackernews: '#ff6600' };

    container.innerHTML = drafts.map(d => {
      const preview = Array.isArray(d.content)
        ? d.content[0].substring(0, 140)
        : (typeof d.content === 'string' ? d.content.substring(0, 140) : (d.content.title || '').substring(0, 140));
      const full = Array.isArray(d.content)
        ? d.content.map((t, i) => (i + 1) + '. ' + t).join('\n\n')
        : (typeof d.content === 'string' ? d.content : 'Title: ' + (d.content.title || '') + '\nSubreddit: r/' + (d.content.subreddit || '') + '\n\n' + (d.content.body || ''));
      const col = pColors[d.platform] || '#666';

      return '<div class="draft-card" id="draft-' + d.id + '" style="border-left:3px solid ' + col + ';padding:12px;margin:8px 0;background:var(--bg-secondary,#1a1a2e);border-radius:6px;">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'
        + '<div><span style="background:' + col + ';color:#fff;padding:2px 8px;border-radius:4px;font-size:12px;font-weight:bold;margin-right:8px;">' + (pIcons[d.platform] || d.platform) + '</span>'
        + '<span style="color:var(--text-muted,#888);font-size:12px;">' + esc(d.productName || d.slug) + ' &middot; ' + esc(d.type) + '</span></div>'
        + '<span style="color:var(--text-muted,#888);font-size:11px;">' + new Date(d.createdAt).toLocaleDateString() + '</span></div>'
        + '<div style="margin-bottom:10px;color:var(--text-primary,#e0e0e0);font-size:13px;line-height:1.5;">' + esc(preview) + (preview.length >= 140 ? '...' : '') + '</div>'
        + '<details style="margin-bottom:10px;"><summary style="cursor:pointer;color:var(--text-muted,#888);font-size:12px;">View full content</summary>'
        + '<pre style="white-space:pre-wrap;font-size:12px;padding:8px;background:var(--bg-tertiary,#0f0f23);border-radius:4px;margin-top:6px;max-height:300px;overflow-y:auto;">' + esc(full) + '</pre></details>'
        + '<div style="display:flex;gap:8px;">'
        + '<button class="btn btn-sm" style="background:#22c55e;color:#fff;border:none;padding:4px 12px;border-radius:4px;cursor:pointer;" onclick="approveDraft(\'' + d.id + '\')">Post Now</button>'
        + '<button class="btn btn-sm" style="background:#666;color:#fff;border:none;padding:4px 12px;border-radius:4px;cursor:pointer;" onclick="dismissDraft(\'' + d.id + '\')">Skip</button>'
        + '</div></div>';
    }).join('');
  } catch (err) {
    container.innerHTML = '<p class="muted" style="padding:16px">Failed to load drafts: ' + err.message + '</p>';
  }
}

async function approveDraft(id) {
  var card = document.getElementById('draft-' + id);
  if (card) card.style.opacity = '0.5';
  try {
    var res = await fetch('/api/social/drafts/' + id + '/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    var result = await res.json();
    if (result.ok) {
      if (card) { card.style.borderLeftColor = '#22c55e'; card.innerHTML = '<div style="padding:12px;color:#22c55e;">Posted! ' + (result.urls || []).join(', ') + '</div>'; }
    } else {
      alert('Post failed: ' + (result.error || 'Unknown error'));
      if (card) card.style.opacity = '1';
    }
  } catch (e) { alert('Error: ' + e.message); if (card) card.style.opacity = '1'; }
}

async function dismissDraft(id) {
  try {
    await fetch('/api/social/drafts/' + id + '/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    loadDraftsPage();
  } catch (e) { alert('Error: ' + e.message); }
}

async function postAllDrafts() {
  if (!confirm('Post all pending drafts to their platforms?')) return;
  try {
    var res = await fetch('/api/social/drafts/approve-all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    var result = await res.json();
    alert('Posted ' + result.posted + ' of ' + result.total + ' drafts.');
    loadDraftsPage();
  } catch (e) { alert('Error: ' + e.message); }
}

// Poll for new drafts (badge update)
setInterval(async function() {
  try {
    var res = await fetch('/api/social/drafts');
    var data = await res.json();
    var badge = document.getElementById('draftBadge');
    if (badge) { var c = (data.drafts || []).length; if (c > 0) { badge.textContent = c; badge.style.display = 'inline'; } else { badge.style.display = 'none'; } }
  } catch (e) { /* ignore */ }
}, 60000);

// ===== INIT =====
document.addEventListener('DOMContentLoaded', () => {
  loadLive();
  setInterval(() => {
    if (activeTabId() === 'live') loadLive();
  }, 3000);
  setInterval(() => {
    if (activeTabId() === 'company') loadCompanyPanel();
  }, 30000);
});
