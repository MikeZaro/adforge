const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');
const { BASE_DIR } = require('../../shared/config');
const { WORKER_STATUS_FILE } = require('../../shared/paths');
const { loadPipelineState, savePipelineState, getPipelineDayState } = require('../../services/pipeline/pipelineState');
const { listSubscriptions, summarizeSubscriptionsByProduct } = require('../../services/integrations/stripeService');
const { normalizeWaitlistData, summarizeWaitlist } = require('../../services/integrations/waitlistService');
const { getFeedbackSummary } = require('../../services/feedback/feedbackStore');
const { loadChannelScores } = require('../../services/pipeline/channelScoring');
const { rankPastIterationCandidates } = require('../../services/pipeline/pipelineService');
const { aggregateProductUsageBySlug } = require('../../services/analytics/productUsageAnalytics');
const { buildLifecycleActions, attachLifecycleDrafts } = require('../../services/automation/lifecycleAutomation');
const { buildActionId, enrichCustomerOpsActions, setCustomerOpsStatus, loadCustomerOpsState, markCustomerOpsPublicPosted, retryCustomerOpsTask, retryCustomerOpsLane } = require('../../services/automation/customerOpsQueue');
const { enrichCustomerOpsRecipients } = require('../../services/automation/customerOpsRecipients');
const { processQueuedCustomerOpsTasks } = require('../../services/automation/customerOpsProcessor');
const { buildGrowthQueue } = require('../../services/automation/growthDecisionEngine');
const { buildGrowthActionId, enrichGrowthQueueActions, setGrowthActionStatus, retryGrowthAction, retryGrowthLane } = require('../../services/automation/growthQueue');
const { processQueuedGrowthTasks } = require('../../services/automation/growthQueueProcessor');
const { buildPricingActionId, enrichPricingActions, loadPricingQueueState, setPricingActionStatus, retryPricingAction, retryPricingLane } = require('../../services/automation/pricingQueue');
const { loadGrowthExecutionConfig } = require('../../services/automation/growthExecution');
const { processQueuedPricingTasks } = require('../../services/automation/pricingProcessor');
const { getRecentFactoryEvents, recordFactoryEvent } = require('../../services/observability/factoryEvents');
const { buildPortfolioAllocations } = require('../../services/automation/portfolioAllocation');
const { normalizeScope, loadIncidentAcks, acknowledgeIncident, clearIncidentAcknowledgement } = require('../../services/observability/incidentAcks');
const { buildPricingIntelligence } = require('../../services/pricing/pricingIntelligence');
const { loadProxyUsageCostsByProduct, buildCostIntelligence } = require('../../services/analytics/costIntelligence');
const { buildDeployVerificationResultArtifact, buildDeployVerificationRunArtifact } = require('../../services/pipeline/stepHandlerUtils');
const { parseSpecContract } = require('../../shared/specAcceptance');
const { readBuildContract } = require('../../shared/buildContract');
const { buildStageRequirementSummary, buildVerificationSummary } = require('../../services/pipeline/pipelineIntegrity');

const router = express.Router();
const WAITLIST_DIR = path.join(BASE_DIR, 'products', 'waitlists');
const SUPPORT_DIR = path.join(BASE_DIR, 'dashboard', 'support');
const PROXY_DB_PATH = path.join(BASE_DIR, 'services', 'proxy', 'data', 'proxy.db');
const TASKS_DIR = path.join(BASE_DIR, 'dashboard', 'tasks');

let revenueCache = { fetchedAt: 0, data: { count: 0, mrr: 0 } };

const STEPS = ['research', 'marketingPlan', 'landingPage', 'content', 'monitor', 'spec', 'build', 'debug', 'deploy', 'iterate'];

function computeFactoryScore(day) {
  let score = 0;
  const breakdown = {
    build: 0,
    debug: 0,
    compliance: 0,
    deployApproval: 0,
    deploy: 0,
    revenuePath: 0
  };

  if (day.build && day.build.status === 'complete') { score += 20; breakdown.build = 20; }
  if (day.debug && day.debug.status === 'complete') { score += 20; breakdown.debug = 20; }
  if (day.debug && day.debug.factoryCompliance) {
    breakdown.compliance = day.debug.factoryCompliance.passed ? 25 : Math.max(5, 25 - (day.debug.factoryCompliance.critical * 5));
    score += breakdown.compliance;
  }
  if (day.approvedForDeploy) { score += 10; breakdown.deployApproval = 10; }
  if (day.deploy && day.deploy.status === 'complete') { score += 15; breakdown.deploy = 15; }

  const hasRevenuePath =
    (day.debug && day.debug.status === 'complete') &&
    (day.build && day.build.status === 'complete');
  if (hasRevenuePath) { score += 10; breakdown.revenuePath = 10; }

  return {
    total: Math.max(0, Math.min(100, score)),
    breakdown
  };
}

function buildExecutionOutcomeSummary(executionOutcomes = {}) {
  const laneOrder = [
    ['growth', 'growth'],
    ['pricing', 'pricing'],
    ['customerOps', 'customer ops']
  ];

  return laneOrder
    .map(([key, label]) => {
      const outcome = executionOutcomes && executionOutcomes[key] ? executionOutcomes[key] : null;
      if (!outcome) return null;
      const deltas = outcome.deltas || {};
      const nonZeroDelta = Object.entries(deltas).find(([, value]) => Number(value || 0) !== 0) || null;
      return {
        lane: key,
        label,
        status: outcome.improved ? 'improved' : (outcome.stalled ? 'stalled' : 'slipping'),
        primaryMetric: outcome.targetMetric || outcome.action || outcome.band || outcome.type || null,
        deltaLabel: nonZeroDelta
          ? `${String(nonZeroDelta[0]).replace(/([A-Z])/g, ' $1').toLowerCase()} ${Number(nonZeroDelta[1]) > 0 ? '+' : ''}${Number(nonZeroDelta[1])}`
          : 'no visible KPI movement'
      };
    })
    .filter(Boolean);
}

function loadSupportRequests(slug) {
  if (!slug || !fs.existsSync(SUPPORT_DIR)) return [];
  try {
    return fs.readdirSync(SUPPORT_DIR)
      .filter(name => name.endsWith('.json'))
      .map(name => JSON.parse(fs.readFileSync(path.join(SUPPORT_DIR, name), 'utf8')))
      .filter(entry => entry && entry.slug === slug);
  } catch (e) {
    return [];
  }
}

function computePostLaunchScore(product, feedbackSummary, supportRequests, channelScores) {
  const breakdown = {
    distribution: 0,
    feedbackHealth: 0,
    supportLoad: 0,
    revenueReadiness: 0
  };

  const relatedChannels = (channelScores.channels || []).filter(channel =>
    Array.isArray(channel.products) && channel.products.includes(product.slug)
  );
  const bestChannelScore = relatedChannels.reduce((max, channel) => Math.max(max, channel.score || 0), 0);
  breakdown.distribution = Math.min(bestChannelScore, 25);

  const bugs = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureRequests = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  breakdown.feedbackHealth = Math.max(0, 25 - (bugs * 5)) + Math.min(featureRequests, 5);
  breakdown.feedbackHealth = Math.min(breakdown.feedbackHealth, 25);

  const unanswered = supportRequests.filter(entry => entry.status !== 'answered').length;
  breakdown.supportLoad = Math.max(0, 25 - (unanswered * 5));

  if (product.deployStatus === 'deployed') breakdown.revenueReadiness += 8;
  if (product.factoryScore >= 70) breakdown.revenueReadiness += 7;
  if (product.pilotInterests > 0) breakdown.revenueReadiness += 5;
  if (product.revenueSignal && product.revenueSignal.count > 0) breakdown.revenueReadiness += 5;

  const total = Object.values(breakdown).reduce((sum, value) => sum + value, 0);
  const blockers = [];
  if (bestChannelScore < 10) blockers.push('Weak distribution traction');
  if (bugs > 0) blockers.push(`${bugs} bug/error feedback item(s)`);
  if (unanswered > 0) blockers.push(`${unanswered} unanswered support request(s)`);
  if (product.deployStatus !== 'deployed') blockers.push('Not deployed yet');
  if (!product.revenueSignal || product.revenueSignal.count === 0) blockers.push('No attributed subscriptions yet');

  return {
    total: Math.max(0, Math.min(100, total)),
    breakdown,
    blockers
  };
}

function loadBuildContractSummary(date, slug, dayState = {}) {
  if (!date) return null;
  const file = dayState.spec && dayState.spec.buildContractFile
    ? path.join(BASE_DIR, dayState.spec.buildContractFile)
    : path.join(BASE_DIR, 'mvp', `${date}-build-contract.json`);
  if (!fs.existsSync(file)) return null;

  try {
    const contract = readBuildContract(file);
    if (!contract) return null;

    return {
      file: path.relative(BASE_DIR, file).replace(/\\/g, '/'),
      archetype: contract.archetype || null,
      productName: contract.productName || null,
      requiredPages: Array.isArray(contract.requiredPages)
        ? contract.requiredPages.map((page) => page.path).filter(Boolean)
        : [],
      requiredRoutes: Array.isArray(contract.requiredApiRoutes)
        ? contract.requiredApiRoutes.map((route) => `${route.method} ${route.path}`)
        : [],
      requiredEntities: Array.isArray(contract.requiredEntities)
        ? contract.requiredEntities.map((entity) => entity.name || entity.displayName).filter(Boolean)
        : [],
      requiredModules: Array.isArray(contract.requiredModules) ? contract.requiredModules : [],
      requiredUiStates: Array.isArray(contract.requiredUiStates) ? contract.requiredUiStates : [],
      requiredWorkflowChecks: Array.isArray(contract.requiredWorkflowChecks) ? contract.requiredWorkflowChecks : [],
      sourceFeatures: Array.isArray(contract.sourceFeatures)
        ? contract.sourceFeatures.map((feature) => feature.name).filter(Boolean)
        : []
    };
  } catch (error) {
    return {
      file: path.relative(BASE_DIR, file).replace(/\\/g, '/'),
      error: error.message
    };
  }
}

function buildContractDriftSummary(dayState = {}, buildContractSummary = null) {
  const compliance = dayState.debug && dayState.debug.factoryCompliance ? dayState.debug.factoryCompliance : null;
  const findings = compliance && Array.isArray(compliance.findings) ? compliance.findings : [];
  const contractFindings = findings.filter((finding) => finding && finding.area === 'contract');

  const summary = {
    passed: contractFindings.length === 0,
    totalIssues: contractFindings.length,
    missingRoutes: [],
    missingEntities: [],
    missingUiStates: [],
    missingUiElements: [],
    otherContractIssues: []
  };

  for (const finding of contractFindings) {
    const message = String(finding.message || '');

    if (/Build contract route not implemented:\s*(.+)$/i.test(message)) {
      const match = message.match(/Build contract route not implemented:\s*(.+)$/i);
      if (match) summary.missingRoutes.push(match[1].trim());
      continue;
    }

    if (/Build contract entity not clearly represented in schema:\s*(.+)$/i.test(message)) {
      const match = message.match(/Build contract entity not clearly represented in schema:\s*(.+)$/i);
      if (match) summary.missingEntities.push(match[1].trim());
      continue;
    }

    if (/Build contract UI state missing:\s*(.+)$/i.test(message)) {
      const match = message.match(/Build contract UI state missing:\s*(.+)$/i);
      if (match) summary.missingUiStates.push(match[1].trim());
      continue;
    }

    if (/Build contract UI element missing.*:\s*(.+)$/i.test(message)) {
      const match = message.match(/Build contract UI element missing.*:\s*(.+)$/i);
      if (match) summary.missingUiElements.push(match[1].trim());
      continue;
    }

    summary.otherContractIssues.push(message);
  }

  summary.missingRoutes = Array.from(new Set(summary.missingRoutes));
  summary.missingEntities = Array.from(new Set(summary.missingEntities));
  summary.missingUiStates = Array.from(new Set(summary.missingUiStates));
  summary.missingUiElements = Array.from(new Set(summary.missingUiElements));
  summary.otherContractIssues = Array.from(new Set(summary.otherContractIssues));

  if (buildContractSummary) {
    summary.required = {
      routes: buildContractSummary.requiredRoutes || [],
      entities: buildContractSummary.requiredEntities || [],
      uiStates: buildContractSummary.requiredUiStates || [],
      modules: buildContractSummary.requiredModules || []
    };
  }

  return summary;
}

function loadWaitlist(slug) {
  if (!slug) return [];
  const file = path.join(WAITLIST_DIR, `${slug}.json`);
  if (!fs.existsSync(file)) return [];

  try {
    return normalizeWaitlistData(JSON.parse(fs.readFileSync(file, 'utf8'))).emails;
  } catch (e) {
    return [];
  }
}

function loadRedesignPlan(date, slug) {
  if (!date || !slug) return null;
  try {
    const file = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'REDESIGN-PLAN.md');
    if (!fs.existsSync(file)) return null;
    const content = fs.readFileSync(file, 'utf8');
    const previewMatch = content.match(/## First Implementation Slice\s+([\s\S]*?)(?:\n## |\s*$)/);
    return {
      file: `builds/${date}-${slug}/REDESIGN-PLAN.md`,
      preview: previewMatch ? previewMatch[1].trim().replace(/\s+/g, ' ').slice(0, 220) : content.replace(/\s+/g, ' ').slice(0, 220),
      content
    };
  } catch (e) {
    return null;
  }
}

function loadDeployVerification(date, slug) {
  if (!date || !slug) return null;
  try {
    const file = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'DEPLOY-VERIFY.md');
    if (!fs.existsSync(file)) return null;
    const content = fs.readFileSync(file, 'utf8');
    const preview = content
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .slice(0, 6)
      .join(' ');
    return {
      file: `builds/${date}-${slug}/DEPLOY-VERIFY.md`,
      preview: preview.slice(0, 260),
      content
    };
  } catch (e) {
    return null;
  }
}

function loadDeployVerificationResult(date, slug) {
  if (!date || !slug) return null;
  try {
    const file = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'DEPLOY-VERIFY-RESULT.json');
    if (!fs.existsSync(file)) return null;
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    const checks = Array.isArray(result.checks) ? result.checks.filter(Boolean) : [];
    return {
      file: `builds/${date}-${slug}/DEPLOY-VERIFY-RESULT.json`,
      status: result.status || 'failed',
      completedAt: result.completedAt || null,
      notes: result.notes || '',
      checks,
      preview: `${result.status === 'passed' ? 'passed' : 'failed'}${checks.length ? ` • ${checks.slice(0, 3).join(', ')}` : ''}`.slice(0, 260),
      content: result
    };
  } catch (e) {
    return null;
  }
}

function loadDeployVerificationRun(date, slug) {
  if (!date || !slug) return null;
  try {
    const file = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'DEPLOY-VERIFY-RUN.json');
    if (!fs.existsSync(file)) return null;
    const run = JSON.parse(fs.readFileSync(file, 'utf8'));
    const checks = Array.isArray(run.checks) ? run.checks.filter(Boolean) : [];
    const evidence = Array.isArray(run.evidence) ? run.evidence.filter(Boolean) : [];
    return {
      file: `builds/${date}-${slug}/DEPLOY-VERIFY-RUN.json`,
      ranAt: run.ranAt || null,
      checks,
      evidence,
      summary: run.summary || '',
      preview: `${checks.length} automated checks attempted${evidence.length ? ` • ${evidence[0]}` : ''}`.slice(0, 260),
      content: run
    };
  } catch (e) {
    return null;
  }
}

function loadDeployVerificationHistory(dayState = {}) {
  const deploy = dayState.deploy || {};
  const history = Array.isArray(deploy.verificationHistory) ? deploy.verificationHistory.slice(-5) : [];
  const failedRuns = history.filter((entry) => entry.type === 'run' && entry.outcome === 'weak').length;
  const failedResults = history.filter((entry) => entry.type === 'result' && entry.outcome === 'failed').length;
  const latest = history[history.length - 1] || null;
  let recommendedAction = 'run_verification';
  if (failedResults >= 2 || failedRuns >= 2) {
    recommendedAction = 'inspect_product';
  } else if (latest && latest.type === 'result' && latest.outcome === 'failed') {
    recommendedAction = 'inspect_product';
  }
  return {
    history,
    strategyNote: deploy.verificationStrategyNote || buildDeployVerificationStrategy(dayState),
    recommendedAction,
    recoveryOutcome: buildDeployRecoveryOutcome(dayState)
  };
}

function loadDeployDiagnostics(date, slug, dayState = {}) {
  if (!date || !slug) return null;
  try {
    const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
    const reportFile = path.join(buildDir, 'DEPLOY-REPORT.md');
    const metaFile = path.join(buildDir, 'DEPLOY-META.json');
    const contractStatusFile = path.join(buildDir, 'CONTRACT-STATUS.md');
    const contractStatusJsonFile = path.join(buildDir, 'CONTRACT-STATUS.json');
    const reportContent = fs.existsSync(reportFile) ? fs.readFileSync(reportFile, 'utf8') : '';
    const reportPreview = reportContent
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'))
      .slice(0, 6)
      .join(' ')
      .slice(0, 260);
    let meta = null;
    let contractStatus = null;
    try {
      if (fs.existsSync(metaFile)) meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    } catch (e) {}
    try {
      if (fs.existsSync(contractStatusJsonFile)) contractStatus = JSON.parse(fs.readFileSync(contractStatusJsonFile, 'utf8'));
    } catch (e) {}
    const complianceFindings = dayState.debug && dayState.debug.factoryCompliance && Array.isArray(dayState.debug.factoryCompliance.findings)
      ? dayState.debug.factoryCompliance.findings.slice(0, 5).map((finding) => finding.message)
      : [];
    return {
      reportFile: fs.existsSync(reportFile) ? `builds/${date}-${slug}/DEPLOY-REPORT.md` : null,
      reportPreview,
      metaFile: fs.existsSync(metaFile) ? `builds/${date}-${slug}/DEPLOY-META.json` : null,
      liveUrl: (meta && meta.liveUrl) || (dayState.deploy && dayState.deploy.liveUrl) || null,
      githubRepo: meta && meta.githubRepo ? meta.githubRepo : null,
      renderServiceId: (meta && meta.renderServiceId) || (dayState.deploy && dayState.deploy.renderServiceId) || null,
      statusText: meta && meta.statusText ? meta.statusText : null,
      notes: Array.isArray(meta && meta.notes) ? meta.notes.slice(0, 4) : [],
      complianceFindings,
      contractStatusFile: fs.existsSync(contractStatusFile) ? `builds/${date}-${slug}/CONTRACT-STATUS.md` : null,
      contractStatusJsonFile: fs.existsSync(contractStatusJsonFile) ? `builds/${date}-${slug}/CONTRACT-STATUS.json` : null,
      contractStatus
    };
  } catch (e) {
    return null;
  }
}

function loadDeployAgentLogs(date, slug) {
  if (!date || !slug || !fs.existsSync(TASKS_DIR)) return [];
  const prefixes = [
    `coder-${date}`,
    `debugger-${date}`,
    `fixer-${date}`,
    `reviewer-${date}`,
    `improver-${date}`
  ];
  try {
    return fs.readdirSync(TASKS_DIR)
      .filter((name) => name.endsWith('.log'))
      .filter((name) => prefixes.some((prefix) => name.startsWith(prefix)))
      .map((name) => {
        const full = path.join(TASKS_DIR, name);
        const content = fs.readFileSync(full, 'utf8');
        const lines = content.split('\n').filter(Boolean);
        return {
          file: `dashboard/tasks/${name}`,
          label: name.replace(/\.log$/, ''),
          preview: lines.slice(-8).join('\n').slice(0, 500)
        };
      })
      .sort((a, b) => b.label.localeCompare(a.label))
      .slice(0, 4);
  } catch (e) {
    return [];
  }
}

function buildDeployVerificationStrategy(dayState = {}) {
  const deploy = dayState.deploy || {};
  const history = Array.isArray(deploy.verificationHistory) ? deploy.verificationHistory.slice(-5) : [];
  const latest = history[history.length - 1] || null;
  if (!latest) {
    return 'No deploy verification history yet. Start with a lightweight live probe before trusting this asset to scale.';
  }
  const failedRuns = history.filter((entry) => entry.type === 'run' && entry.outcome === 'weak').length;
  const failedResults = history.filter((entry) => entry.type === 'result' && entry.outcome === 'failed').length;
  if (failedResults >= 2 || failedRuns >= 2) {
    return 'Recent deploy verification keeps failing or staying weak. Inspect deploy/runtime/auth wiring before rerunning the same probe.';
  }
  if (latest.type === 'result' && latest.outcome === 'failed') {
    return 'The last deploy verification failed. Fix shipped-product issues before another scale or monetization push.';
  }
  if (latest.type === 'run' && latest.outcome === 'weak') {
    return 'The last automated deploy verification looked weak. Probe again only after inspecting the deployed experience and key routes.';
  }
  if (latest.type === 'result' && latest.outcome === 'passed') {
    return 'The last deploy verification passed. Keep this as a confidence check before heavier scaling decisions.';
  }
  return 'Deploy verification is active. Keep using the live probe to validate shipped-product confidence.';
}

function appendDeployVerificationHistory(dayState, entry) {
  if (!dayState.deploy) dayState.deploy = { status: 'pending' };
  if (!Array.isArray(dayState.deploy.verificationHistory)) dayState.deploy.verificationHistory = [];
  const history = dayState.deploy.verificationHistory;
  history.push({
    at: new Date().toISOString(),
    ...entry
  });
  if (history.length > 10) {
    dayState.deploy.verificationHistory = history.slice(-10);
  }
  dayState.deploy.verificationStrategyNote = buildDeployVerificationStrategy(dayState);
}

function buildDeployRecoveryPlan(dayState = {}, date, slug) {
  const activePaid = Number(dayState.billing && dayState.billing.activeSubscriptions || 0);
  const actionClass = activePaid > 0 ? 'revenue_protection' : 'bug_fixing';
  const recommendation = activePaid > 0
    ? 'Live deploy verification failed on a paying product. Review the shipped experience and protect revenue before more growth or pricing work.'
    : 'Live deploy verification failed after launch. Review the shipped product and fix the deployed experience before scaling further.';
  const strategyNote = 'Queued from deploy diagnostics after repeated weak or failed live verification.';
  return {
    date,
    slug,
    actionClass,
    recommendation,
    strategyNote
  };
}

function scoreDeployVerificationSnapshot(snapshot = {}) {
  if (!snapshot || typeof snapshot !== 'object') return 0;
  let score = 0;
  if (snapshot.resultStatus === 'failed') score += 3;
  if (snapshot.runOutcome === 'weak' || snapshot.runOutcome === 'failed') score += 2;
  if (snapshot.keywordMisses > 0) score += Math.min(3, Number(snapshot.keywordMisses || 0));
  if (snapshot.routeFailures > 0) score += Math.min(3, Number(snapshot.routeFailures || 0));
  return score;
}

function summarizeDeployVerificationSnapshot(snapshot = {}) {
  const parts = [];
  if (snapshot.resultStatus) parts.push(`result ${snapshot.resultStatus}`);
  if (snapshot.runOutcome && snapshot.runOutcome !== 'unknown') parts.push(`probe ${snapshot.runOutcome}`);
  if (snapshot.keywordMisses > 0) parts.push(`${snapshot.keywordMisses} keyword miss${snapshot.keywordMisses === 1 ? '' : 'es'}`);
  if (snapshot.routeFailures > 0) parts.push(`${snapshot.routeFailures} route issue${snapshot.routeFailures === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' • ') : 'limited verification evidence';
}

function buildDeployVerificationSnapshot(dayState = {}, run = null, result = null) {
  const checks = run && Array.isArray(run.checks) ? run.checks : [];
  const evidence = run && Array.isArray(run.evidence) ? run.evidence : [];
  const weakEvidenceCount = evidence.filter((item) => /weak|failed:/i.test(String(item || ''))).length;
  const keywordHitMatch = evidence
    .map((item) => String(item || '').match(/spec keyword hits:\s*(\d+)\/(\d+)/i))
    .find(Boolean);
  const routeFailureCount = evidence.filter((item) => /route probe .*failed:|spec GET probe .*failed:/i.test(String(item || ''))).length;
  const keywordMisses = keywordHitMatch
    ? Math.max(0, Number(keywordHitMatch[2] || 0) - Number(keywordHitMatch[1] || 0))
    : 0;
  const runOutcome = result && result.status === 'failed'
    ? 'failed'
    : ((weakEvidenceCount > 0 || /weak/i.test(run && run.summary || '')) ? 'weak' : (run ? 'ok' : 'unknown'));
  const snapshot = {
    at: new Date().toISOString(),
    resultStatus: result && result.status ? String(result.status) : null,
    runOutcome,
    keywordMisses,
    routeFailures: routeFailureCount,
    checksAttempted: checks.length
  };
  snapshot.summary = result && result.preview
    ? result.preview
    : (run && run.summary ? run.summary : summarizeDeployVerificationSnapshot(snapshot));
  snapshot.score = scoreDeployVerificationSnapshot(snapshot);
  return snapshot;
}

function buildDeployRecoveryOutcome(dayState = {}) {
  const deploy = dayState.deploy || {};
  const recovery = deploy.recoveryTracking || null;
  if (!recovery || !recovery.baseline) return null;

  const slug = dayState.slug || (dayState.spec && dayState.spec.slug) || '';
  const date = dayState.date || '';
  const run = date && slug ? loadDeployVerificationRun(date, slug) : null;
  const result = date && slug ? loadDeployVerificationResult(date, slug) : null;
  if (!run && !result) {
    return {
      status: 'awaiting_verification',
      summary: 'Recovery was queued, but no follow-up deploy verification has been recorded yet.',
      baselineSummary: summarizeDeployVerificationSnapshot(recovery.baseline)
    };
  }

  const latestSnapshot = buildDeployVerificationSnapshot(dayState, run, result);
  const baselineScore = scoreDeployVerificationSnapshot(recovery.baseline);
  const latestScore = scoreDeployVerificationSnapshot(latestSnapshot);
  const improved = latestScore < baselineScore || (
    recovery.baseline.resultStatus === 'failed' &&
    latestSnapshot.resultStatus === 'passed'
  );
  const worsened = latestScore > baselineScore;
  return {
    status: improved ? 'improved' : (worsened ? 'worsened' : 'flat'),
    summary: improved
      ? `Deploy recovery improved live verification from ${summarizeDeployVerificationSnapshot(recovery.baseline)} to ${summarizeDeployVerificationSnapshot(latestSnapshot)}.`
      : (worsened
        ? `Deploy recovery has not helped yet. Verification worsened from ${summarizeDeployVerificationSnapshot(recovery.baseline)} to ${summarizeDeployVerificationSnapshot(latestSnapshot)}.`
        : `Deploy recovery has not moved live verification yet. Current signal is still ${summarizeDeployVerificationSnapshot(latestSnapshot)}.`),
    queuedAt: recovery.queuedAt || null,
    baselineSummary: summarizeDeployVerificationSnapshot(recovery.baseline),
    latestSummary: summarizeDeployVerificationSnapshot(latestSnapshot)
  };
}

async function executeLiveVerificationProbe(liveUrl, options = {}) {
  if (!liveUrl) {
    return {
      attempted: false,
      checks: [],
      evidence: [],
      summary: 'No live URL available for verification probe.'
    };
  }

  const fetchImpl = options.fetchImpl || global.fetch;
  const expectedKeywords = Array.isArray(options.expectedKeywords) ? options.expectedKeywords.filter(Boolean) : [];
  const expectedAuthBillingRoutes = Array.isArray(options.expectedAuthBillingRoutes) ? options.expectedAuthBillingRoutes.filter(Boolean) : [];
  const expectedGetRoutes = Array.isArray(options.expectedGetRoutes) ? options.expectedGetRoutes.filter(Boolean) : [];
  if (typeof fetchImpl !== 'function') {
    return {
      attempted: false,
      checks: ['live URL reachability'],
      evidence: ['runtime fetch unavailable for live probe'],
      summary: 'Live verification probe skipped because fetch is unavailable in this runtime.'
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = options.timeoutMs || 5000;
  const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(liveUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller ? controller.signal : undefined
    });
    const contentType = response.headers && typeof response.headers.get === 'function'
      ? String(response.headers.get('content-type') || '')
      : '';
    const body = typeof response.text === 'function' ? await response.text() : '';
    const looksHtml = /text\/html|application\/xhtml\+xml/i.test(contentType) || /<html|<!doctype html/i.test(body);
    const lowerBody = body.toLowerCase();
    const keywordHits = expectedKeywords.filter((keyword) => lowerBody.includes(String(keyword).toLowerCase()));
    const discoveredRoutes = discoverAuthBillingRoutesFromHtml(body, liveUrl, expectedAuthBillingRoutes);
    const routeProbe = await probeAuthBillingRoutes(discoveredRoutes, liveUrl, fetchImpl, timeoutMs);
    const getRouteProbe = await probeReadOnlyGetRoutes(expectedGetRoutes, liveUrl, fetchImpl, timeoutMs);
    const evidence = [
      `live probe status: ${response.status}`,
      `live probe content-type: ${contentType || 'unknown'}`
    ];
    if (looksHtml) evidence.push('live probe returned HTML');
    if (expectedKeywords.length) {
      evidence.push(`spec keyword hits: ${keywordHits.length}/${expectedKeywords.length}`);
      if (keywordHits.length) {
        evidence.push(`matched keywords: ${keywordHits.slice(0, 4).join(', ')}`);
      }
    }
    evidence.push(...routeProbe.evidence);
    evidence.push(...getRouteProbe.evidence);
    return {
      attempted: true,
      checks: ['live URL reachability', 'html response']
        .concat(expectedKeywords.length ? ['spec ui keyword match'] : [])
        .concat(routeProbe.checks)
        .concat(getRouteProbe.checks),
      evidence,
      summary: looksHtml
        ? (expectedKeywords.length
          ? `Live verification probe reached the deployed URL, confirmed an HTML response, matched ${keywordHits.length} spec-derived UI keywords, checked ${routeProbe.probedCount} auth/billing routes, and probed ${getRouteProbe.probedCount} spec GET routes.`
          : `Live verification probe reached the deployed URL, confirmed an HTML response, checked ${routeProbe.probedCount} auth/billing routes, and probed ${getRouteProbe.probedCount} spec GET routes.`)
        : 'Live verification probe reached the deployed URL, but HTML evidence was weak.'
    };
  } catch (error) {
    return {
      attempted: true,
      checks: ['live URL reachability'],
      evidence: [`live probe failed: ${error.message}`],
      summary: 'Live verification probe could not confirm the deployed URL.'
    };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function discoverAuthBillingRoutesFromHtml(html, liveUrl, expectedRoutes = []) {
  const base = new URL(liveUrl);
  const candidates = new Set(expectedRoutes);
  const hrefRegex = /href="([^"]+)"/gi;
  const srcRegex = /src="([^"]+)"/gi;
  const fetchRegex = /fetch\(\s*['"`]([^'"`]+)['"`]/gi;
  const text = String(html || '');
  const collect = (regex) => {
    let match;
    while ((match = regex.exec(text)) !== null) {
      const value = String(match[1] || '').trim();
      if (/auth|login|signup|register|billing|checkout|upgrade|pricing|subscribe/i.test(value)) {
        try {
          const url = new URL(value, base);
          if (url.origin === base.origin) candidates.add(url.pathname);
        } catch (_) {}
      }
    }
  };
  collect(hrefRegex);
  collect(srcRegex);
  collect(fetchRegex);

  [
    '/billing/config',
    '/billing/checkout',
    '/api/waitlist/count'
  ].forEach((route) => candidates.add(route));

  return Array.from(candidates).filter(Boolean).slice(0, 6);
}

async function probeAuthBillingRoutes(routes, liveUrl, fetchImpl, timeoutMs) {
  const evidence = [];
  const checks = [];
  let probedCount = 0;
  const base = new URL(liveUrl);
  for (const route of routes) {
    try {
      const target = new URL(route, base).toString();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      const response = await fetchImpl(target, {
        method: 'GET',
        redirect: 'manual',
        signal: controller ? controller.signal : undefined
      });
      if (timeout) clearTimeout(timeout);
      probedCount += 1;
      evidence.push(`route probe ${route}: ${response.status}`);
    } catch (error) {
      probedCount += 1;
      evidence.push(`route probe ${route} failed: ${error.message}`);
    }
  }
  if (probedCount > 0) {
    checks.push('auth/billing route reachability');
  }
  return { checks, evidence, probedCount };
}

async function probeReadOnlyGetRoutes(routes, liveUrl, fetchImpl, timeoutMs) {
  const evidence = [];
  const checks = [];
  let probedCount = 0;
  const base = new URL(liveUrl);
  for (const route of routes) {
    try {
      const target = new URL(route, base).toString();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      const response = await fetchImpl(target, {
        method: 'GET',
        redirect: 'manual',
        signal: controller ? controller.signal : undefined
      });
      if (timeout) clearTimeout(timeout);
      probedCount += 1;
      evidence.push(`spec GET probe ${route}: ${response.status}`);
    } catch (error) {
      probedCount += 1;
      evidence.push(`spec GET probe ${route} failed: ${error.message}`);
    }
  }
  if (probedCount > 0) {
    checks.push('spec get route reachability');
  }
  return { checks, evidence, probedCount };
}

function countBySource(entries) {
  const counts = { organic: 0, social: 0, referral: 0, direct: 0, email: 0, paid: 0, unknown: 0 };
  for (const entry of entries) {
    const key = entry.sourceType || 'unknown';
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function getCurrentStep(day) {
  if (!day) return 'Pending';
  if (day.skipped) return 'Skipped';
  if (day.deploy && day.deploy.status === 'complete') return 'Deployed';
  if (day.monitor && day.monitor.status === 'needs_review') return 'Needs Review';
  if (day.monitor && day.monitor.status === 'gate_passed' && (!day.spec || day.spec.status === 'pending')) return 'Ready for Build';
  const blockedStep = STEPS.find((step) => day[step] && day[step].runIssue);
  if (blockedStep) return `${blockedStep} blocked`;

  for (const step of STEPS) {
    const status = day[step] && day[step].status;
    if (status === 'running' || status === 'waiting' || status === 'active' || status === 'reviewing' || status === 'improving' || status === 'testing' || status === 'redeploying' || status === 'review_next') {
      return step;
    }
  }

  for (let i = STEPS.length - 1; i >= 0; i--) {
    const status = day[STEPS[i]] && day[STEPS[i]].status;
    if (status === 'complete' || status === 'gate_passed' || status === 'paused') {
      return STEPS[i];
    }
  }

  return 'Pending';
}

function computeProgress(day) {
  return STEPS.reduce((sum, step) => {
    const status = day[step] && day[step].status;
    return sum + ((status === 'complete' || status === 'gate_passed' || status === 'paused') ? 1 : 0);
  }, 0);
}

function buildStatus(day) {
  const build = day.build && day.build.status;
  const debug = day.debug && day.debug.status;
  const iterate = day.iterate && day.iterate.status;
  const buildRunIssue = day.build && day.build.runIssue;
  const debugRunIssue = day.debug && day.debug.runIssue;

  if (build === 'running' || debug === 'running' || ['reviewing', 'improving', 'testing', 'redeploying'].includes(iterate)) return 'building';
  if (buildRunIssue || debugRunIssue) return 'blocked';
  if (build === 'complete' && debug === 'complete') return 'healthy';
  if (build === 'failed' || debug === 'failed') return 'failed';
  if (day.monitor && ['waiting', 'needs_review', 'gate_passed'].includes(day.monitor.status) && (!day.build || day.build.status === 'pending')) return 'queued';
  return 'idle';
}

function summarizePipelineRunIssue(day) {
  if (!day) return null;
  for (const step of STEPS) {
    if (day[step] && day[step].runIssue) {
      return {
        step,
        ...day[step].runIssue
      };
    }
  }
  return null;
}

function deployStatus(day) {
  if (day.deploy && day.deploy.status === 'complete') return 'deployed';
  if (day.debug && day.debug.status === 'complete' && !day.approvedForDeploy) return 'ready';
  if (day.build && day.build.status === 'complete') return 'awaiting_debug';
  return 'pending';
}

function buildThemeKpis(actionClass, day, revenueSignal, lifecycle, supportRequests, feedbackSummary) {
  const unansweredSupport = supportRequests.filter(entry => entry.status !== 'answered').length;
  const bugCount = (feedbackSummary.byCategory && ((feedbackSummary.byCategory.bug || 0) + (feedbackSummary.byCategory.error || 0))) || 0;
  const featureCount = (feedbackSummary.byCategory && (feedbackSummary.byCategory.feature_request || 0)) || 0;
  const qualifiedLeads = day.monitor && day.monitor.qualifiedLeads || 0;
  const signups = day.monitor && day.monitor.signups || 0;
  const uniquePageViews = day.monitor && day.monitor.uniquePageViews || 0;
  const repliesOrClicks = day.monitor && day.monitor.repliesOrClicks || 0;
  const pilotInterests = day.monitor && day.monitor.pilotInterests || 0;
  const paymentFailures = day.billing && day.billing.paymentFailures || 0;
  const activeCustomers = lifecycle && lifecycle.active || revenueSignal.count || 0;
  const pastDueCustomers = lifecycle && lifecycle.pastDue || 0;
  const canceledCustomers = lifecycle && lifecycle.canceled || 0;
  const checkoutCompleted = lifecycle && lifecycle.checkoutCompleted || 0;
  const conversionRate = uniquePageViews > 0 ? Math.round((signups / uniquePageViews) * 100) : 0;
  const activationRate = signups > 0 ? Math.round((repliesOrClicks / signups) * 100) : 0;

  const base = [
    { label: 'Active Paid', value: activeCustomers },
    { label: 'Support Backlog', value: unansweredSupport },
    { label: 'Bug Pressure', value: bugCount }
  ];

  const map = {
    billing_recovery: [
      { label: 'Payment Failures', value: paymentFailures },
      { label: 'Past Due', value: pastDueCustomers },
      { label: 'Active Paid', value: activeCustomers }
    ],
    retention_recovery: [
      { label: 'Past Due', value: pastDueCustomers },
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    churn_prevention: [
      { label: 'Canceled', value: canceledCustomers },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Support Backlog', value: unansweredSupport }
    ],
    revenue_protection: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Payment Failures', value: paymentFailures }
    ],
    retention_support: [
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Active Paid', value: activeCustomers },
      { label: 'Just Converted', value: checkoutCompleted }
    ],
    scale_paid_traction: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'MRR', value: `$${Math.round(revenueSignal.mrr || 0)}` },
      { label: 'Conversion Rate', value: `${conversionRate}%` }
    ],
    pricing_optimization: [
      { label: 'Active Paid', value: activeCustomers },
      { label: 'MRR', value: `$${Math.round(revenueSignal.mrr || 0)}` },
      { label: 'Payment Failures', value: paymentFailures }
    ],
    pricing_recovery: [
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Payment Failures', value: paymentFailures },
      { label: 'Qualified Leads', value: qualifiedLeads }
    ],
    bug_fixing: [
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Feature Pressure', value: featureCount }
    ],
    support_clearance: [
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Active Paid', value: activeCustomers }
    ],
    launch_readiness: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Pilot Interest', value: pilotInterests },
      { label: 'Conversion Rate', value: `${conversionRate}%` }
    ],
    distribution_scaling: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    feature_delivery: [
      { label: 'Feature Pressure', value: featureCount },
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Active Paid', value: activeCustomers }
    ],
    architecture_redesign: [
      { label: 'Bug Pressure', value: bugCount },
      { label: 'Support Backlog', value: unansweredSupport },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    finish_launch: [
      { label: 'Qualified Leads', value: qualifiedLeads },
      { label: 'Pilot Interest', value: pilotInterests },
      { label: 'Unique Views', value: uniquePageViews }
    ],
    onboarding_conversion: [
      { label: 'Signups', value: signups },
      { label: 'Conversion Rate', value: `${conversionRate}%` },
      { label: 'Activation Rate', value: `${activationRate}%` }
    ],
    core_experience: base
  };

  return map[actionClass] || base;
}

function buildCustomerOpsCurrentSnapshot(product) {
  const usage = product && product.usage ? product.usage : {};
  const retention = product && product.retention ? product.retention : {};
  const lifecycle = product && product.lifecycle ? product.lifecycle : {};
  const community = product && product.communitySnapshot ? product.communitySnapshot : {};
  const communityFlags = community.byFlag || {};
  return {
    signedUp: usage.signedUp || 0,
    activated: usage.activated || 0,
    repeatUsers: usage.repeatUsers || 0,
    activePaid: lifecycle.active || 0,
    pastDue: lifecycle.pastDue || 0,
    canceled: lifecycle.canceled || 0,
    dormantUsers: retention.dormantUsers || 0,
    churnRiskUsers: retention.churnRiskUsers || 0,
    paidUsers: usage.paidUsers || 0,
    communityFlagged: community.flaggedReplies || 0,
    communityQuestions: communityFlags.question || 0,
    communityComplaints: communityFlags.complaint || 0,
    communityFeatureRequests: communityFlags.feature_request || 0
  };
}

function buildCustomerOpsOutcome(action, task, product) {
  const baseline = (task && task.action && task.action.baselineSnapshot)
    || action.baselineSnapshot
    || null;
  const targetMetric = (task && task.action && task.action.targetMetric)
    || action.targetMetric
    || null;
  if (!baseline || !targetMetric || !product) return null;

  const current = buildCustomerOpsCurrentSnapshot(product);
  const before = Number(baseline[targetMetric] || 0);
  const after = Number(current[targetMetric] || 0);
  const delta = after - before;
  const invert = new Set(['pastDue', 'canceled', 'dormantUsers', 'churnRiskUsers']);
  const improved = invert.has(targetMetric) ? delta < 0 : delta > 0;
  const metricLabels = {
    signedUp: 'signed up',
    activated: 'activated',
    repeatUsers: 'repeat users',
    activePaid: 'active paid',
    pastDue: 'past due',
    canceled: 'canceled',
    dormantUsers: 'dormant users',
    churnRiskUsers: 'churn-risk users',
    paidUsers: 'paid users',
    communityFlagged: 'flagged community replies',
    communityQuestions: 'public questions',
    communityComplaints: 'public complaints',
    communityFeatureRequests: 'community feature requests'
  };

  const highlights = [];
  if (improved && delta !== 0) {
    const value = Math.abs(delta);
    const direction = invert.has(targetMetric) ? 'down' : 'up';
    highlights.push(`${metricLabels[targetMetric] || targetMetric} ${direction} by ${value}`);
  }
  if (!improved && delta !== 0) {
    const value = Math.abs(delta);
    const direction = invert.has(targetMetric) ? 'up' : 'down';
    highlights.push(`${metricLabels[targetMetric] || targetMetric} moved ${direction} by ${value}`);
  }

  return {
    targetMetric,
    before,
    after,
    delta,
    improved,
    highlights
  };
}

function summarizeAutomationHealth(customerOpsQueue, growthQueue, pricingIntelligence) {
  const allTasks = []
    .concat((customerOpsQueue || []).map((item) => ({ lane: 'customer_ops', task: item.task || {} })))
    .concat((growthQueue || []).map((item) => ({ lane: 'growth', task: item.task || {} })))
    .concat((pricingIntelligence || []).map((item) => ({ lane: 'pricing', task: item.task || {} })));

  const summary = {
    queued: 0,
    processing: 0,
    failed: 0,
    deadLetter: 0,
    runIssues: 0,
    byLane: {
      customer_ops: { failed: 0, deadLetter: 0 },
      growth: { failed: 0, deadLetter: 0 },
      pricing: { failed: 0, deadLetter: 0 }
    }
  };

  allTasks.forEach(({ lane, task }) => {
    const status = task.status || 'ready';
    if (status === 'queued') summary.queued += 1;
    if (status === 'processing') summary.processing += 1;
    if (status === 'failed') {
      summary.failed += 1;
      summary.byLane[lane].failed += 1;
    }
    if (status === 'dead_letter') {
      summary.deadLetter += 1;
      summary.byLane[lane].deadLetter += 1;
    }
  });

  return summary;
}

function buildAgentRunIssueReview(recentEvents = []) {
  const retryEvents = (recentEvents || [])
    .filter((event) => event.type === 'ops.recovery_action.pipeline_step_retry')
    .map((event) => ({
      date: event.payload && event.payload.date ? event.payload.date : null,
      step: event.payload && event.payload.step ? event.payload.step : null,
      at: new Date(event.at || 0).getTime()
    }))
    .filter((item) => item.date && item.step && item.at);

  const issues = (recentEvents || [])
    .filter((event) => String(event.type || '').startsWith('ops.agent_run_issue.'))
    .map((event) => {
      const payload = event.payload || {};
      const issueAt = new Date(event.at || 0).getTime();
      const retriesForStep = retryEvents.filter((retry) =>
        retry.date === payload.date &&
        retry.step === payload.step &&
        retry.at >= issueAt
      );
      const resolvedForStep = (recentEvents || [])
        .filter((candidate) =>
          candidate.type === 'ops.agent_run_issue_resolved' &&
          candidate.payload &&
          candidate.payload.date === payload.date &&
          candidate.payload.step === payload.step &&
          new Date(candidate.at || 0).getTime() >= issueAt
        )
        .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())[0] || null;
      return {
        type: String(event.type || '').replace(/^ops\.agent_run_issue\./, ''),
        runId: payload.runId || '',
        agentType: payload.type || '',
        label: payload.label || '',
        date: payload.date || null,
        step: payload.step || null,
        detail: payload.detail || '',
        artifactPath: payload.artifactPath || null,
        at: event.at || null,
        recovery: {
          retryCount: retriesForStep.length,
          lastRetryAt: retriesForStep.length ? new Date(Math.max(...retriesForStep.map((item) => item.at))).toISOString() : null,
          resolvedAfterRetry: !!resolvedForStep
        }
      };
    });

  const resolvedByRun = new Map(
    (recentEvents || [])
      .filter((event) => event.type === 'ops.agent_run_issue_resolved')
      .map((event) => [event.payload && event.payload.runId ? event.payload.runId : '', new Date(event.at || 0).getTime()])
  );

  return issues
    .filter((item) => {
      const issueAt = new Date(item.at || 0).getTime();
      const resolvedAt = resolvedByRun.get(item.runId) || 0;
      return !!item.runId && (!resolvedAt || resolvedAt < issueAt);
    })
    .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())
    .slice(0, 10);
}

function buildDeadLetterReview(customerOpsQueue, growthQueue, pricingIntelligence) {
  const items = []
    .concat((customerOpsQueue || []).map((item) => ({
      lane: 'customer_ops',
      productName: item.productName || item.slug || 'Unknown product',
      slug: item.slug || null,
      title: item.title || item.type || 'Customer ops task',
      task: item.task || {}
    })))
    .concat((growthQueue || []).map((item) => ({
      lane: 'growth',
      productName: item.productName || item.slug || 'Unknown product',
      slug: item.slug || null,
      title: item.recommendation || item.action || 'Growth task',
      task: item.task || {}
    })))
    .concat((pricingIntelligence || []).map((item) => ({
      lane: 'pricing',
      productName: item.name || item.slug || 'Unknown product',
      slug: item.slug || null,
      title: (item.recommendation && item.recommendation.band) || 'Pricing task',
      task: item.task || {}
    })));

  return items
    .filter((item) => ['failed', 'dead_letter'].includes(item.task.status))
    .map((item) => ({
      lane: item.lane,
      productName: item.productName,
      slug: item.slug,
      title: item.title,
      status: item.task.status || 'failed',
      attempts: item.task.attempts || 0,
      retryCount: item.task.retryCount || 0,
      retryAfter: item.task.retryAfter || null,
      error: item.task.error || '',
      updatedAt: item.task.updatedAt || item.task.failedAt || null
    }))
    .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
    .slice(0, 12);
}

function buildRuntimeHealth(recentEvents = []) {
  const workerStatus = fs.existsSync(WORKER_STATUS_FILE)
    ? JSON.parse(fs.readFileSync(WORKER_STATUS_FILE, 'utf8'))
    : null;

  const now = Date.now();
  const workerUpdatedAt = workerStatus && workerStatus.updatedAt ? new Date(workerStatus.updatedAt).getTime() : null;
  const workerLagMinutes = workerUpdatedAt ? Math.round((now - workerUpdatedAt) / 60000) : null;
  const workerFresh = workerLagMinutes !== null ? workerLagMinutes <= 2 : false;

  const latestByTypePrefix = (prefixes) => {
    const match = recentEvents.find((event) => prefixes.some((prefix) => String(event.type || '').startsWith(prefix)));
    return match ? match.at : null;
  };

  const customerOpsAt = latestByTypePrefix(['customer_ops.completed', 'customer_ops.processing_started']);
  const growthAt = latestByTypePrefix(['growth.completed', 'growth.processing_started']);
  const pricingAt = latestByTypePrefix(['pricing.completed', 'pricing.processing_started']);

  const buildLane = (label, at) => {
    const ts = at ? new Date(at).getTime() : null;
    const lagMinutes = ts ? Math.round((now - ts) / 60000) : null;
    return {
      label,
      at: at || null,
      lagMinutes,
      stale: lagMinutes !== null ? lagMinutes > 10 : true
    };
  };

  return {
    worker: {
      status: workerStatus && workerStatus.status ? workerStatus.status : 'unknown',
      updatedAt: workerStatus && workerStatus.updatedAt ? workerStatus.updatedAt : null,
      lagMinutes: workerLagMinutes,
      fresh: workerFresh
    },
    lanes: [
      buildLane('Customer Ops', customerOpsAt),
      buildLane('Growth', growthAt),
      buildLane('Pricing', pricingAt)
    ]
  };
}

function getRecoveryConditionStats(scope, recentEvents = []) {
  const normalizedScope = normalizeScope(scope);
  const recommendationType = `ops.recovery_recommendation.${normalizedScope}`;
  const incidentType = `ops.incident.${normalizedScope}`;
  const matching = recentEvents
    .filter((event) => event.type === recommendationType || event.type === incidentType)
    .sort((a, b) => new Date(a.at || 0).getTime() - new Date(b.at || 0).getTime());

  const firstAt = matching.length ? matching[0].at : null;
  const firstTs = firstAt ? new Date(firstAt).getTime() : null;
  const unresolvedMinutes = firstTs ? Math.max(0, Math.round((Date.now() - firstTs) / 60000)) : 0;

  return {
    count: matching.length,
    firstAt,
    unresolvedMinutes
  };
}

function buildRecoveryRecommendations(runtimeHealth, automationHealth, recentEvents = [], ackState = {}, agentRunIssueReview = []) {
  const recommendations = [];
  const worker = runtimeHealth && runtimeHealth.worker ? runtimeHealth.worker : null;
  const lanes = runtimeHealth && Array.isArray(runtimeHealth.lanes) ? runtimeHealth.lanes : [];

  if (!worker || !worker.fresh) {
    const stats = getRecoveryConditionStats('worker', recentEvents);
    const escalated = stats.unresolvedMinutes >= 30 || stats.count >= 3;
    const scopeKey = normalizeScope('worker');
    const ack = ackState[scopeKey] || null;
    const acked = !!(ack && ack.acknowledgedAt && stats.firstAt && new Date(ack.acknowledgedAt).getTime() >= new Date(stats.firstAt).getTime());
    recommendations.push({
      level: escalated ? 'critical' : 'warning',
      scope: 'worker',
      scopeKey,
      incident: escalated,
      acknowledged: acked,
      acknowledgedAt: acked ? ack.acknowledgedAt : null,
      acknowledgementOwner: acked ? (ack.owner || '') : '',
      acknowledgementNote: acked ? (ack.note || '') : '',
      lastAttempt: buildRecoveryAttemptSummary(scopeKey, recentEvents),
      recoveryEffectiveness: buildRecoveryEffectiveness(scopeKey, recentEvents),
      strategyNote: buildIncidentStrategyNote(scopeKey, recentEvents),
      history: buildIncidentHistory(scopeKey, recentEvents),
      ageMinutes: stats.unresolvedMinutes,
      message: escalated
        ? 'Worker heartbeat has stayed stale long enough to be treated as an ops incident. Check the worker process and restore automation.'
        : 'Worker heartbeat looks stale. Check the worker process and restart automation if needed.',
      action: {
        type: 'worker_check',
        label: 'Check Worker'
      }
    });
  }

  lanes.forEach((lane) => {
    if (lane && lane.stale) {
      const laneKey = normalizeScope(lane.label);
      const stats = getRecoveryConditionStats(lane.label, recentEvents);
      const escalated = stats.unresolvedMinutes >= 45 || stats.count >= 3;
      const ack = ackState[laneKey] || null;
      const acked = !!(ack && ack.acknowledgedAt && stats.firstAt && new Date(ack.acknowledgedAt).getTime() >= new Date(stats.firstAt).getTime());
      const recoveryEffectiveness = buildRecoveryEffectiveness(laneKey, recentEvents);
      const stuck = !!(recoveryEffectiveness && recoveryEffectiveness.stuck);
      recommendations.push({
        level: escalated ? 'critical' : 'warning',
        scope: lane.label,
        scopeKey: laneKey,
        incident: escalated,
        acknowledged: acked,
        acknowledgedAt: acked ? ack.acknowledgedAt : null,
        acknowledgementOwner: acked ? (ack.owner || '') : '',
        acknowledgementNote: acked ? (ack.note || '') : '',
        lastAttempt: buildRecoveryAttemptSummary(laneKey, recentEvents),
        recoveryEffectiveness,
        strategyNote: buildIncidentStrategyNote(laneKey, recentEvents),
        history: buildIncidentHistory(laneKey, recentEvents),
        ageMinutes: stats.unresolvedMinutes,
        message: stuck
          ? `${lane.label} lane remains stale and repeated recovery runs are not helping. Inspect runtime, logs, and queue state before retrying again.`
          : (escalated
            ? `${lane.label} lane has remained stale and now needs incident-level attention. Re-run the lane and verify worker activity.`
            : `${lane.label} lane looks stale. Verify queue processing and recent worker activity.`),
        action: stuck
          ? {
              type: 'inspect_lane',
              lane: laneKey,
              label: `Inspect ${lane.label}`
            }
          : {
              type: 'run_lane_now',
              lane: laneKey,
              label: `Run ${lane.label} Now`
            }
      });
    }
  });

  if (automationHealth && automationHealth.deadLetter > 0) {
    const stats = getRecoveryConditionStats('dead_letter', recentEvents);
    const escalated = stats.unresolvedMinutes >= 60 || stats.count >= 3 || automationHealth.deadLetter >= 5;
    const scopeKey = normalizeScope('dead_letter');
    const ack = ackState[scopeKey] || null;
    const acked = !!(ack && ack.acknowledgedAt && stats.firstAt && new Date(ack.acknowledgedAt).getTime() >= new Date(stats.firstAt).getTime());
    recommendations.push({
      level: escalated ? 'critical' : 'warning',
      scope: 'dead_letter',
      scopeKey,
      incident: escalated,
      acknowledged: acked,
      acknowledgedAt: acked ? ack.acknowledgedAt : null,
      acknowledgementOwner: acked ? (ack.owner || '') : '',
      acknowledgementNote: acked ? (ack.note || '') : '',
      lastAttempt: null,
      recoveryEffectiveness: null,
      strategyNote: buildIncidentStrategyNote(scopeKey, recentEvents),
      history: buildIncidentHistory(scopeKey, recentEvents),
      ageMinutes: stats.unresolvedMinutes,
      message: escalated
        ? `${automationHealth.deadLetter} automation task(s) remain in dead-letter state and now need incident-level review before more retries.`
        : `${automationHealth.deadLetter} automation task(s) are in dead-letter state and need review before more retries.`,
      action: {
        type: 'review_dead_letter',
        label: 'Review Dead Letter'
      }
    });
  }

  if (automationHealth && automationHealth.runIssues > 0) {
    const stats = getRecoveryConditionStats('agent_run', recentEvents);
    const escalated = stats.unresolvedMinutes >= 30 || stats.count >= 3 || automationHealth.runIssues >= 3;
    const leadIssue = Array.isArray(agentRunIssueReview) && agentRunIssueReview.length ? agentRunIssueReview[0] : null;
    const scopeKey = normalizeScope('agent_run');
    const ack = ackState[scopeKey] || null;
    const acked = !!(ack && ack.acknowledgedAt && stats.firstAt && new Date(ack.acknowledgedAt).getTime() >= new Date(stats.firstAt).getTime());
    const buildAgentRunRecoveryAction = (issue) => {
      if (!issue || !issue.date || !issue.step) {
        return {
          type: 'review_agent_runs',
          label: 'Review Run Issues'
        };
      }
      const retryCount = Number(issue.recovery && issue.recovery.retryCount || 0);
      const stuckAfterRetry = retryCount >= 2 && !(issue.recovery && issue.recovery.resolvedAfterRetry);
      if (issue.step === 'spec') {
        if (stuckAfterRetry) {
          return {
            type: 'open_product',
            date: issue.date,
            label: 'Inspect Spec'
          };
        }
        return {
          type: 'retry_pipeline_step',
          date: issue.date,
          step: issue.step,
          label: 'Retry Spec'
        };
      }
      if (issue.step === 'build') {
        if (issue.type === 'failed' && !stuckAfterRetry) {
          return {
            type: 'retry_pipeline_step',
            date: issue.date,
            step: issue.step,
            label: 'Retry Build'
          };
        }
        return {
          type: 'open_product',
          date: issue.date,
          label: 'Inspect Build'
        };
      }
      if (issue.step === 'debug') {
        if (issue.type === 'failed' || stuckAfterRetry) {
          return {
            type: 'open_product',
            date: issue.date,
            label: 'Review Debug'
          };
        }
        return {
          type: 'retry_pipeline_step',
          date: issue.date,
          step: issue.step,
          label: 'Retry Debug'
        };
      }
      return {
        type: 'retry_pipeline_step',
        date: issue.date,
        step: issue.step,
        label: `Retry ${String(issue.step).replace(/([A-Z])/g, ' $1').trim()}`
      };
    };

    recommendations.push({
      level: escalated ? 'critical' : 'warning',
      scope: 'agent_run',
      scopeKey,
      incident: escalated,
      acknowledged: acked,
      acknowledgedAt: acked ? ack.acknowledgedAt : null,
      acknowledgementOwner: acked ? (ack.owner || '') : '',
      acknowledgementNote: acked ? (ack.note || '') : '',
      lastAttempt: null,
      recoveryEffectiveness: null,
      strategyNote: buildIncidentStrategyNote(scopeKey, recentEvents),
      history: buildIncidentHistory(scopeKey, recentEvents),
      ageMinutes: stats.unresolvedMinutes,
      message: escalated
        ? `${automationHealth.runIssues} agent run(s) exited without a healthy artifact outcome and now need incident-level review.`
        : `${automationHealth.runIssues} agent run(s) exited with failed or stalled artifact reconciliation and need review.`,
      strategyNote: leadIssue && leadIssue.recovery && leadIssue.recovery.retryCount
        ? (leadIssue.recovery.resolvedAfterRetry
          ? `This step has recovered after retry before, so another targeted retry is still reasonable.`
          : `This step has already been retried ${leadIssue.recovery.retryCount} time(s) without recovery, so the factory is biasing toward inspection sooner.`)
        : buildIncidentStrategyNote(scopeKey, recentEvents),
      action: buildAgentRunRecoveryAction(leadIssue)
    });
  }

  return recommendations.slice(0, 6);
}

function emitRecoveryRecommendationEvents(recommendations, recentEvents = []) {
  const lookbackMs = 30 * 60 * 1000;
  const incidentLookbackMs = 60 * 60 * 1000;
  const now = Date.now();

  recommendations.forEach((item) => {
    const type = `ops.recovery_recommendation.${String(item.scope || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const recentlyLogged = recentEvents.some((event) => {
      if (event.type !== type) return false;
      const at = new Date(event.at || 0).getTime();
      if (!at || Number.isNaN(at)) return false;
      return (now - at) < lookbackMs;
    });

    if (!recentlyLogged) {
      recordFactoryEvent(type, {
        scope: item.scope || 'general',
        message: item.message || '',
        level: item.level || 'warning',
        incident: !!item.incident,
        ageMinutes: item.ageMinutes || 0
      }, item.level === 'critical' ? 'error' : 'warning');
    }

    if (item.incident) {
      const incidentType = `ops.incident.${String(item.scope || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      const recentlyLoggedIncident = recentEvents.some((event) => {
        if (event.type !== incidentType) return false;
        const at = new Date(event.at || 0).getTime();
        if (!at || Number.isNaN(at)) return false;
        return (now - at) < incidentLookbackMs;
      });

      if (!recentlyLoggedIncident) {
        recordFactoryEvent(incidentType, {
          scope: item.scope || 'general',
          message: item.message || '',
          ageMinutes: item.ageMinutes || 0
        }, 'error');
      }
    }
  });
}

function emitRecoveredIncidentEvents(recommendations, recentEvents = []) {
  const lookbackMs = 60 * 60 * 1000;
  const now = Date.now();
  const activeScopes = new Set(
    (recommendations || []).map((item) => normalizeScope(item.scope || 'general'))
  );
  const latestByType = new Map();

  recentEvents.forEach((event) => {
    if (!event || !event.type) return;
    const existing = latestByType.get(event.type);
    const eventTs = new Date(event.at || 0).getTime();
    const existingTs = existing ? new Date(existing.at || 0).getTime() : 0;
    if (!existing || eventTs > existingTs) {
      latestByType.set(event.type, event);
    }
  });

  Array.from(latestByType.entries()).forEach(([type, event]) => {
    if (!String(type).startsWith('ops.incident.')) return;

    const scope = normalizeScope(String(type).replace(/^ops\.incident\./, ''));
    if (activeScopes.has(scope)) return;

    const resolvedType = `ops.incident_resolved.${scope}`;
    const latestResolved = latestByType.get(resolvedType);
    const incidentAt = new Date(event.at || 0).getTime();
    const resolvedAt = latestResolved ? new Date(latestResolved.at || 0).getTime() : 0;

    if (!incidentAt || Number.isNaN(incidentAt)) return;
    if (resolvedAt && resolvedAt >= incidentAt) return;
    if ((now - incidentAt) > (7 * 24 * 60 * 60 * 1000)) return;
    if (latestResolved && (now - resolvedAt) < lookbackMs) return;

    recordFactoryEvent(resolvedType, {
      scope,
      resolvedFrom: type,
      incidentAt: event.at || null,
      message: `Recovered incident for ${scope.replace(/_/g, ' ')}.`
    }, 'info');
  });
}

function buildRecoveryHistory(recentEvents = []) {
  return (recentEvents || [])
    .filter((event) => String(event.type || '').startsWith('ops.incident_resolved.'))
    .map((event) => ({
      scope: event.payload && event.payload.scope ? event.payload.scope : String(event.type || '').replace(/^ops\.incident_resolved\./, ''),
      at: event.at || null,
      message: event.payload && event.payload.message ? event.payload.message : 'Recovered incident.',
      incidentAt: event.payload && event.payload.incidentAt ? event.payload.incidentAt : null
    }))
    .slice(0, 6);
}

function buildIncidentAcknowledgementSummary(recommendations = []) {
  return (recommendations || [])
    .filter((item) => item.acknowledged)
    .map((item) => ({
      scope: item.scopeKey || normalizeScope(item.scope),
      label: item.scope || 'incident',
      acknowledgedAt: item.acknowledgedAt || null,
      owner: item.acknowledgementOwner || '',
      note: item.acknowledgementNote || ''
    }))
    .slice(0, 6);
}

function findLatestEventByTypes(recentEvents = [], types = []) {
  return (recentEvents || []).find((event) => types.includes(event.type));
}

function buildRecoveryAttemptSummary(scope, recentEvents = []) {
  const normalizedScope = normalizeScope(scope);
  const laneTypeMap = {
    customer_ops: {
      action: ['ops.recovery_action.customer_ops_run_now'],
      outcome: ['customer_ops.failed', 'customer_ops.completed', 'customer_ops.processing_started']
    },
    growth: {
      action: ['ops.recovery_action.growth_run_now'],
      outcome: ['growth.failed', 'growth.completed', 'growth.processing_started']
    },
    pricing: {
      action: ['ops.recovery_action.pricing_run_now'],
      outcome: ['pricing.failed', 'pricing.completed', 'pricing.processing_started']
    }
  };

  if (!laneTypeMap[normalizedScope]) return null;

  const latestAction = findLatestEventByTypes(recentEvents, laneTypeMap[normalizedScope].action);
  const latestOutcome = findLatestEventByTypes(recentEvents, laneTypeMap[normalizedScope].outcome);
  if (!latestAction && !latestOutcome) return null;

  let status = 'unknown';
  if (latestOutcome) {
    if (String(latestOutcome.type).endsWith('.failed')) status = 'failed';
    else if (String(latestOutcome.type).endsWith('.completed')) status = 'completed';
    else if (String(latestOutcome.type).endsWith('.processing_started')) status = 'processing';
  }

  return {
    actionAt: latestAction ? latestAction.at || null : null,
    outcomeAt: latestOutcome ? latestOutcome.at || null : null,
    status,
    detail: latestOutcome && latestOutcome.payload
      ? (latestOutcome.payload.error || latestOutcome.payload.outputPath || latestOutcome.payload.actionType || latestOutcome.payload.band || '')
      : ''
  };
}

function buildRecoveryEffectiveness(scope, recentEvents = []) {
  const normalizedScope = normalizeScope(scope);
  const laneTypeMap = {
    customer_ops: ['ops.recovery_action.customer_ops_run_now', 'customer_ops.failed', 'customer_ops.completed'],
    growth: ['ops.recovery_action.growth_run_now', 'growth.failed', 'growth.completed'],
    pricing: ['ops.recovery_action.pricing_run_now', 'pricing.failed', 'pricing.completed']
  };

  const relevantTypes = laneTypeMap[normalizedScope];
  if (!relevantTypes) return null;

  const matching = (recentEvents || [])
    .filter((event) => relevantTypes.includes(event.type))
    .slice(0, 12);

  const failureCount = matching.filter((event) => String(event.type).endsWith('.failed')).length;
  const successCount = matching.filter((event) => String(event.type).endsWith('.completed')).length;
  const runCount = matching.filter((event) => String(event.type).startsWith('ops.recovery_action.')).length;
  const stuck = runCount >= 2 && failureCount >= 2 && successCount === 0;

  return {
    runCount,
    failureCount,
    successCount,
    stuck,
    recommendation: stuck
      ? 'Recovery attempts are not improving this lane. Check worker/runtime logs before retrying again.'
      : (failureCount > successCount && failureCount >= 1
        ? 'Recent recovery attempts are mixed or failing. Verify the underlying queue cause before repeating run-now.'
        : '')
  };
}

function buildIncidentStrategyNote(scope, recentEvents = []) {
  const normalizedScope = normalizeScope(scope);
  const effectiveness = buildRecoveryEffectiveness(normalizedScope, recentEvents);
  if (normalizedScope === 'worker') {
    return 'Keep worker heartbeat healthy and treat stale runtime as an infrastructure issue before retrying lane work.';
  }
  if (normalizedScope === 'dead_letter') {
    return 'Use dead-letter review to inspect repeated failures before allowing more retries.';
  }
  if (effectiveness && effectiveness.stuck) {
    return 'Repeated run-now attempts are failing. Shift from rerun to inspection and root-cause analysis.';
  }
  if (effectiveness && effectiveness.failureCount > effectiveness.successCount) {
    return 'Recovery is unstable. Verify queue state and runtime freshness before repeating automation.';
  }
  return 'Use run-now only when runtime looks healthy and the lane appears temporarily stale.';
}

function buildIncidentHistory(scope, recentEvents = []) {
  const normalizedScope = normalizeScope(scope);
  const scopeTypes = [
    `ops.recovery_recommendation.${normalizedScope}`,
    `ops.incident.${normalizedScope}`,
    `ops.incident_resolved.${normalizedScope}`,
    `ops.incident_acknowledged.${normalizedScope}`,
    `ops.incident_ack_cleared.${normalizedScope}`
  ];
  const actionTypes = {
    customer_ops: ['ops.recovery_action.customer_ops_run_now'],
    growth: ['ops.recovery_action.growth_run_now'],
    pricing: ['ops.recovery_action.pricing_run_now']
  };

  const types = scopeTypes.concat(actionTypes[normalizedScope] || []);
  return (recentEvents || [])
    .filter((event) => types.includes(event.type))
    .slice(0, 5)
    .map((event) => ({
      type: event.type,
      at: event.at || null,
      label: String(event.type || '')
        .replace(/^ops\./, '')
        .replace(/^customer_ops\./, 'customer ops ')
        .replace(/^growth\./, 'growth ')
        .replace(/^pricing\./, 'pricing ')
        .replace(/_/g, ' ')
    }));
}

async function getRevenueSummary() {
  const now = Date.now();
  if (now - revenueCache.fetchedAt < 60000) {
    return revenueCache.data;
  }

  try {
    const subscriptions = await listSubscriptions();
    const mrr = subscriptions.reduce((sum, sub) => {
      const items = sub.items && sub.items.data ? sub.items.data : [];
      return sum + items.reduce((itemSum, item) => itemSum + ((item.price && item.price.unit_amount) || 0), 0);
    }, 0);

    revenueCache = {
      fetchedAt: now,
      data: {
        count: subscriptions.length,
        mrr: Math.round((mrr / 100) * 100) / 100
      }
    };
  } catch (e) {
    revenueCache = { fetchedAt: now, data: { count: 0, mrr: 0 } };
  }

  return revenueCache.data;
}

async function loadProxyLifecycleBySlug() {
  if (!fs.existsSync(PROXY_DB_PATH)) return {};
  let SQL;
  try {
    SQL = require('sql.js');
  } catch (e) {
    return {};
  }

  try {
    const SQLLib = await SQL();
    const buf = fs.readFileSync(PROXY_DB_PATH);
    const db = new SQLLib.Database(buf);
    const result = db.exec(`
      SELECT
        COALESCE(subscription_product_slug, 'unknown') as slug,
        COALESCE(subscription_status, 'none') as status,
        COUNT(*) as count
      FROM users
      WHERE subscription_product_slug IS NOT NULL AND subscription_product_slug != ''
      GROUP BY subscription_product_slug, subscription_status
    `);

    const bySlug = {};
    if (result.length === 0 || !result[0].values) return bySlug;

    for (const [slug, status, count] of result[0].values) {
      if (!bySlug[slug]) {
        bySlug[slug] = {
          total: 0,
          active: 0,
          trialing: 0,
          pastDue: 0,
          canceled: 0,
          checkoutCompleted: 0,
          paymentMethodOnly: 0
        };
      }
      bySlug[slug].total += count;
      if (status === 'active') bySlug[slug].active += count;
      else if (status === 'trialing') bySlug[slug].trialing += count;
      else if (status === 'past_due') bySlug[slug].pastDue += count;
      else if (status === 'canceled') bySlug[slug].canceled += count;
      else if (status === 'checkout_completed') bySlug[slug].checkoutCompleted += count;
      else if (status === 'payment_method_added') bySlug[slug].paymentMethodOnly += count;
    }

    return bySlug;
  } catch (e) {
    return {};
  }
}

router.get('/api/company-overview', async (req, res) => {
  try {
    const state = loadPipelineState();
    const subscriptions = await listSubscriptions();
    const revenue = await getRevenueSummary();
    const revenueBySlug = summarizeSubscriptionsByProduct(subscriptions);
    const lifecycleBySlug = await loadProxyLifecycleBySlug();
    const channelScores = loadChannelScores();
    const usageBySlug = await aggregateProductUsageBySlug();

    const products = Object.entries(state)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, day]) => {
        const slug = day.slug || (day.spec && day.spec.slug) || null;
        const waitlist = loadWaitlist(slug);
        const waitlistSummary = summarizeWaitlist(waitlist);
        const sourceCounts = countBySource(waitlist);
        const signups = waitlist.length;
        const pilotInterests = day.monitor && day.monitor.pilotInterests || waitlist.filter(w => w.pilotInterest).length;
        const progress = computeProgress(day);
        const revenueSignal = revenueBySlug[slug] || { count: 0, mrr: 0 };
        const lifecycle = lifecycleBySlug[slug] || null;
        const usage = usageBySlug[slug] || null;
        const retention = usage ? {
          active7d: usage.active7d || 0,
          active30d: usage.active30d || 0,
          retainedUsers: usage.retainedUsers || 0,
          dormantUsers: usage.dormantUsers || 0,
          churnRiskUsers: usage.churnRiskUsers || 0,
          retentionRate: usage.retentionRate || 0,
          activeRate7d: usage.activeRate7d || 0
        } : null;

        const factory = computeFactoryScore(day);
        const feedbackSummary = getFeedbackSummary(slug || '');
        const supportRequests = loadSupportRequests(slug);
        const postLaunch = computePostLaunchScore({
          slug,
          deployStatus: deployStatus(day),
          factoryScore: factory.total,
          pilotInterests,
          signups,
          revenueSignal
        }, feedbackSummary, supportRequests, channelScores);

        const buildContract = loadBuildContractSummary(date, slug, day);
        const lifecycleState = {
          acquisition: day.acquisition || null,
          monetization: day.monetization || null,
          retentionState: day.retention || null,
          optimization: day.optimization || null
        };
        const stageRequirements = buildStageRequirementSummary(day);
        const verification = buildVerificationSummary(day);
        const automationState = {
          growthHistory: [],
          customerOpsHistory: [],
          pricingHistory: [],
          latestGrowthTask: null,
          latestCustomerOpsTask: null,
          latestPricingTask: null,
          executionOutcomes: buildExecutionOutcomeSummary(day.executionOutcomes || {})
        };
        return {
          date,
          slug,
          name: day.topProduct || (slug ? slug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : date),
          topScore: day.topScore || 0,
          demandScore: day.monitor && day.monitor.demandScore || 0,
          factoryScore: factory.total,
          factoryScoreBreakdown: factory.breakdown,
          factoryCompliance: day.debug && day.debug.factoryCompliance || null,
          factoryBlockers: day.debug && day.debug.factoryCompliance && Array.isArray(day.debug.factoryCompliance.findings)
            ? day.debug.factoryCompliance.findings.slice(0, 5).map(finding => finding.message)
            : [],
          postLaunchScore: postLaunch.total,
          postLaunchBreakdown: postLaunch.breakdown,
          postLaunchBlockers: postLaunch.blockers,
          communitySnapshot: day.iterate && day.iterate.communitySnapshot ? day.iterate.communitySnapshot : null,
          competitorSnapshot: day.iterate && day.iterate.competitorSnapshot ? day.iterate.competitorSnapshot : null,
          revenueSignal,
          billing: day.billing || null,
          lifecycle,
          usage,
          retention,
          lifecycleState,
          feedbackSummary,
          supportRequests: {
            total: supportRequests.length,
            unanswered: supportRequests.filter(entry => entry.status !== 'answered').length
          },
          currentStep: getCurrentStep(day),
          pipelineRunIssue: summarizePipelineRunIssue(day),
          progress,
          progressTotal: STEPS.length,
          status: day.skipped ? 'skipped' : (day.deploy && day.deploy.status === 'complete' ? 'deployed' : (day.monitor && day.monitor.status) || 'pending'),
          buildStatus: buildStatus(day),
          deployStatus: deployStatus(day),
          signups,
          pageViews: day.monitor && day.monitor.pageViews || 0,
          uniquePageViews: day.monitor && day.monitor.uniquePageViews || 0,
          qualifiedLeads: day.monitor && day.monitor.qualifiedLeads || waitlistSummary.qualified,
          hotLeads: waitlistSummary.hot,
          pilotInterests,
          repliesOrClicks: day.monitor && day.monitor.repliesOrClicks || 0,
          sourceCounts,
          liveUrl: day.deploy && day.deploy.liveUrl || null,
          deployDiagnostics: loadDeployDiagnostics(date, slug, day),
          deployAgentLogs: loadDeployAgentLogs(date, slug),
          deployVerification: loadDeployVerification(date, slug),
          deployVerificationRun: loadDeployVerificationRun(date, slug),
          deployVerificationResult: loadDeployVerificationResult(date, slug),
          deployVerificationMemory: loadDeployVerificationHistory(day),
          buildContract,
          buildContractDrift: buildContractDriftSummary(day, buildContract),
          stageRequirements,
          verification,
          automationState,
          approved: !!day.approved,
          approvedForDeploy: !!day.approvedForDeploy,
          steps: STEPS.map(step => ({
            key: step,
            status: day[step] && day[step].status || 'pending',
            runIssue: day[step] && day[step].runIssue ? day[step].runIssue : null
          }))
        };
      });

    const today = new Date().toISOString().split('T')[0];
    const pricingQueueState = loadPricingQueueState();
    const iterationPriority = (await rankPastIterationCandidates(state, today)).map(({ date, priority }) => {
      const day = state[date] || {};
      const slug = priority.slug || day.slug || (day.spec && day.spec.slug) || null;
      const supportRequests = loadSupportRequests(slug);
      const feedbackSummary = getFeedbackSummary(slug || '');
      const lifecycle = lifecycleBySlug[slug] || priority.lifecycle || null;
      const revenueSignal = revenueBySlug[slug] || priority.revenue || { count: 0, mrr: 0 };

      const buildContract = loadBuildContractSummary(date, slug, day);
      return {
        date,
        slug: priority.slug,
        name: priority.name,
        score: priority.score,
        breakdown: priority.breakdown,
        reasons: priority.reasons,
        actionClass: priority.actionClass || 'core_experience',
        themeSwitchedFrom: priority.themeSwitchedFrom || null,
        themeHistory: day.iterate && Array.isArray(day.iterate.themeHistory) ? day.iterate.themeHistory.slice(-5) : [],
        recommendation: priority.recommendation,
        strategyNote: priority.strategyNote || (day.iterate && day.iterate.priorityStrategyNote) || '',
        revenue: revenueSignal,
        lifecycle,
        usage: priority.usage || usageBySlug[slug] || null,
        briefPricing: priority.briefPricing || null,
        pricingRecommendation: priority.pricingRecommendation || null,
        pricingDraft: priority.pricingDraft || null,
        deployDiagnostics: loadDeployDiagnostics(date, slug, day),
        deployAgentLogs: loadDeployAgentLogs(date, slug),
        deployVerification: loadDeployVerification(date, slug),
        deployVerificationRun: loadDeployVerificationRun(date, slug),
        deployVerificationResult: loadDeployVerificationResult(date, slug),
        deployVerificationMemory: loadDeployVerificationHistory(day),
        buildContract,
        buildContractDrift: buildContractDriftSummary(day, buildContract),
        pricingHistory: slug && pricingQueueState.history ? (pricingQueueState.history[slug] || []).slice(-5) : [],
        pricingImpact: priority.pricingImpact || null,
        pricingImpactSignal: priority.pricingImpactSignal || 0,
        profitability: priority.profitability || null,
          featureSignals: priority.featureSignals || null,
          redesignPlan: loadRedesignPlan(date, slug),
          communitySnapshot: priority.communitySnapshot || null,
        competitorSnapshot: priority.competitorSnapshot || null,
        kpis: buildThemeKpis(priority.actionClass || 'core_experience', day, revenueSignal, lifecycle, supportRequests, feedbackSummary),
        kpiImpact: priority.kpiImpact || (day.iterate && day.iterate.kpiImpact ? day.iterate.kpiImpact : null),
        lifecycleOpsImpact: priority.lifecycleOpsImpact || null,
        deployStatus: priority.deployStatus,
        iterateStatus: priority.iterateStatus
      };
    });

    const totals = products.reduce((acc, product) => {
      acc.products += 1;
      acc.signups += product.signups;
      acc.qualifiedLeads += product.qualifiedLeads;
      acc.pilotInterests += product.pilotInterests;
      acc.revenueProducts += product.revenueSignal && product.revenueSignal.count > 0 ? 1 : 0;
      acc.latestGrossRevenue += product.revenueSignal && product.revenueSignal.latestGross ? product.revenueSignal.latestGross : 0;
      acc.latestStripeFees += product.revenueSignal && product.revenueSignal.latestFees ? product.revenueSignal.latestFees : 0;
      acc.latestNetRevenue += product.revenueSignal && product.revenueSignal.latestNet ? product.revenueSignal.latestNet : 0;
      acc.paymentFailures += product.billing && product.billing.paymentFailures ? product.billing.paymentFailures : 0;
      acc.activeCustomers += product.lifecycle && product.lifecycle.active ? product.lifecycle.active : 0;
      acc.pastDueCustomers += product.lifecycle && product.lifecycle.pastDue ? product.lifecycle.pastDue : 0;
      acc.activatedUsers += product.usage && product.usage.activated ? product.usage.activated : 0;
      acc.repeatUsers += product.usage && product.usage.repeatUsers ? product.usage.repeatUsers : 0;
      acc.paidUsers += product.usage && product.usage.paidUsers ? product.usage.paidUsers : 0;
      acc.retainedUsers += product.retention && product.retention.retainedUsers ? product.retention.retainedUsers : 0;
      acc.churnRiskUsers += product.retention && product.retention.churnRiskUsers ? product.retention.churnRiskUsers : 0;
      acc.dormantUsers += product.retention && product.retention.dormantUsers ? product.retention.dormantUsers : 0;
      if (product.deployStatus === 'deployed') acc.deployed += 1;
      if (product.buildStatus === 'building') acc.building += 1;
      if (['waiting', 'needs_review', 'gate_passed'].includes(product.status)) acc.validating += 1;
      return acc;
    }, {
      products: 0,
      deployed: 0,
      building: 0,
      validating: 0,
      signups: 0,
      qualifiedLeads: 0,
      pilotInterests: 0,
      revenueProducts: 0,
      latestGrossRevenue: 0,
      latestStripeFees: 0,
      latestNetRevenue: 0,
      paymentFailures: 0,
      activeCustomers: 0,
      pastDueCustomers: 0,
      activatedUsers: 0,
      repeatUsers: 0,
      paidUsers: 0,
      retainedUsers: 0,
      churnRiskUsers: 0,
      dormantUsers: 0,
      revenue
    });
    const costIntelligence = buildCostIntelligence(products, totals, {
      usageCosts: await loadProxyUsageCostsByProduct(),
      maxRenderDeploys: 5,
      queueState: { growthQueue: [], customerOpsQueue: [], pricingIntelligence: [] }
    });
    const profitabilityBySlug = Object.fromEntries((costIntelligence.byProduct || []).map((item) => [item.slug, {
      status: item.profitabilityStatus,
      margin: item.contributionMargin,
      contribution: item.netAfterKnownCosts
    }]));
    const automationBySlug = {
      customer_ops: {},
      growth: {},
      pricing: {}
    };
    const productsWithProfitability = products.map((product) => ({
      ...product,
      profitability: profitabilityBySlug[product.slug] || null
    }));
    const portfolioBySlug = Object.fromEntries(buildPortfolioAllocations(productsWithProfitability.map((product) => ({
      ...product,
      automationHealth: { failed: 0, deadLetter: 0 },
      growth: { topChannelScore: 0 }
    }))).map((item) => [item.slug, item]));
    const productsWithPortfolio = productsWithProfitability.map((product) => ({
      ...product,
      portfolio: portfolioBySlug[product.slug] || null
    }));
    const growthQueue = enrichGrowthQueueActions(buildGrowthQueue(productsWithPortfolio));
    const productBySlug = Object.fromEntries(products.map((product) => [product.slug, product]));
    const customerOpsState = loadCustomerOpsState();
    const customerOpsQueue = enrichCustomerOpsActions(
      await enrichCustomerOpsRecipients(
        attachLifecycleDrafts(buildLifecycleActions(productsWithPortfolio, { customerOpsState }))
      )
    ).map((action) => ({
      ...action,
      portfolio: portfolioBySlug[action.slug] || null,
      outcome: buildCustomerOpsOutcome(action, action.task, productBySlug[action.slug])
    }));
    const pricingIntelligence = enrichPricingActions(buildPricingIntelligence(productsWithPortfolio)).map((item) => ({
      ...item,
      portfolio: portfolioBySlug[item.slug] || null
    }));
    const usageCosts = await loadProxyUsageCostsByProduct();
    const pricingBySlug = Object.fromEntries(pricingIntelligence.map((item) => [item.slug, item]));
    const enrichedProducts = productsWithPortfolio.map((product) => ({
      ...product,
      redesignPlan: loadRedesignPlan(product.date, product.slug),
      pricingDraft: pricingBySlug[product.slug] ? pricingBySlug[product.slug].pricingDraft || null : null,
      pricingTask: pricingBySlug[product.slug] ? pricingBySlug[product.slug].task || null : null
    }));
    const enrichedIterationPriority = iterationPriority.map((item) => ({
      ...item,
      pricingDraft: pricingBySlug[item.slug] ? pricingBySlug[item.slug].pricingDraft || null : item.pricingDraft || null,
      pricingTask: pricingBySlug[item.slug] ? pricingBySlug[item.slug].task || null : null
    }));
    const finalCostIntelligence = buildCostIntelligence(enrichedProducts, totals, {
      usageCosts,
      maxRenderDeploys: 5,
      queueState: { growthQueue, customerOpsQueue, pricingIntelligence }
    });
    const recentEvents = getRecentFactoryEvents(20);
    const incidentAcks = loadIncidentAcks().acknowledgements || {};
    const automationHealth = summarizeAutomationHealth(customerOpsQueue, growthQueue, pricingIntelligence);
    const deadLetterReview = buildDeadLetterReview(customerOpsQueue, growthQueue, pricingIntelligence);
    const agentRunIssueReview = buildAgentRunIssueReview(recentEvents);
    automationHealth.runIssues = agentRunIssueReview.length;
    const runtimeHealth = buildRuntimeHealth(recentEvents);
    const recoveryRecommendations = buildRecoveryRecommendations(runtimeHealth, automationHealth, recentEvents, incidentAcks, agentRunIssueReview);
    emitRecoveryRecommendationEvents(recoveryRecommendations, recentEvents);
    emitRecoveredIncidentEvents(recoveryRecommendations, recentEvents);
    const refreshedEvents = getRecentFactoryEvents(20);
    const recoveryHistory = buildRecoveryHistory(refreshedEvents);
    const acknowledgedIncidents = buildIncidentAcknowledgementSummary(recoveryRecommendations);
    automationBySlug.customer_ops = Object.fromEntries(customerOpsQueue.map((item) => [item.slug, item.task || null]).filter(([slug]) => slug));
    automationBySlug.growth = Object.fromEntries(growthQueue.map((item) => [item.slug, item.task || null]).filter(([slug]) => slug));
    automationBySlug.pricing = Object.fromEntries(pricingIntelligence.map((item) => [item.slug, item.task || null]).filter(([slug]) => slug));
    const growthQueueState = loadGrowthQueueState();
    const customerOpsQueueState = loadCustomerOpsState();
    enrichedProducts.forEach((product) => {
      if (!product || !product.slug) return;
      product.automationState = {
        growthHistory: growthQueueState.history && growthQueueState.history[product.slug] ? growthQueueState.history[product.slug].slice(-5) : [],
        customerOpsHistory: customerOpsQueueState.history && customerOpsQueueState.history[product.slug] ? customerOpsQueueState.history[product.slug].slice(-5) : [],
        pricingHistory: pricingQueueState.history && pricingQueueState.history[product.slug] ? pricingQueueState.history[product.slug].slice(-5) : [],
        latestGrowthTask: automationBySlug.growth[product.slug] || null,
        latestCustomerOpsTask: automationBySlug.customer_ops[product.slug] || null,
        latestPricingTask: automationBySlug.pricing[product.slug] || null,
        executionOutcomes: buildExecutionOutcomeSummary((state[product.date] && state[product.date].executionOutcomes) || {})
      };
    });
    const portfolioAllocations = buildPortfolioAllocations(enrichedProducts.map((product) => {
      const growthItem = growthQueue.find((item) => item.slug === product.slug) || null;
      return {
        ...product,
        automationHealth: {
          failed: Number(
            (automationBySlug.customer_ops[product.slug] && automationBySlug.customer_ops[product.slug].status === 'failed' ? 1 : 0)
            + (automationBySlug.growth[product.slug] && automationBySlug.growth[product.slug].status === 'failed' ? 1 : 0)
            + (automationBySlug.pricing[product.slug] && automationBySlug.pricing[product.slug].status === 'failed' ? 1 : 0)
          ),
          deadLetter: Number(
            (automationBySlug.customer_ops[product.slug] && automationBySlug.customer_ops[product.slug].status === 'dead_letter' ? 1 : 0)
            + (automationBySlug.growth[product.slug] && automationBySlug.growth[product.slug].status === 'dead_letter' ? 1 : 0)
            + (automationBySlug.pricing[product.slug] && automationBySlug.pricing[product.slug].status === 'dead_letter' ? 1 : 0)
          )
        },
        growth: {
          topChannelScore: growthItem && growthItem.topChannel ? growthItem.topChannel.score : 0
        }
      };
    }));
    const finalPortfolioBySlug = Object.fromEntries(portfolioAllocations.map((item) => [item.slug, item]));
    const finalProducts = enrichedProducts.map((product) => ({
      ...product,
      portfolio: finalPortfolioBySlug[product.slug] || product.portfolio || null
    }));

    res.json({
      products: finalProducts,
      totals,
      iterationPriority: enrichedIterationPriority.map((item) => ({
        ...item,
        portfolio: finalPortfolioBySlug[item.slug] || item.portfolio || null
      })),
      portfolioAllocations,
      growthQueue,
      growthExecution: loadGrowthExecutionConfig(),
      customerOpsQueue,
      pricingIntelligence,
      automationHealth,
      deadLetterReview,
      agentRunIssueReview,
      runtimeHealth,
      recoveryRecommendations,
      recoveryHistory,
      acknowledgedIncidents,
      costIntelligence: finalCostIntelligence,
      recentEvents: refreshedEvents,
      fetchedAt: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setCustomerOpsStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      title: action.title || null,
      type: action.type || null,
      slug: action.slug || null,
      action
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setCustomerOpsStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      title: action.title || null,
      type: action.type || null,
      slug: action.slug || null,
      action
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/mark-public-posted', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = markCustomerOpsPublicPosted(action, {
      publicReplyPostedAt: new Date().toISOString(),
      publicReplyUrl: action.publicReplyUrl || null
    });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/retry', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = retryCustomerOpsTask(action);
    if (!status) return res.status(404).json({ error: 'Customer ops task not found' });
    res.json({ success: true, id: buildActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/retry-all', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const retried = retryCustomerOpsLane();
    res.json({ success: true, retried });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/customer-ops/run-now', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const processed = await processQueuedCustomerOpsTasks();
    recordFactoryEvent('ops.recovery_action.customer_ops_run_now', {
      level: 'info',
      payload: {
        source: 'dashboard',
        processed
      }
    });
    res.json({ success: true, processed });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/incidents/acknowledge', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const scope = normalizeScope(req.body && req.body.scope);
    if (!scope) return res.status(400).json({ error: 'scope is required' });
    const acknowledgement = acknowledgeIncident(scope, {
      owner: 'dashboard',
      note: req.body && req.body.note ? req.body.note : ''
    });
    recordFactoryEvent(`ops.incident_acknowledged.${scope}`, {
      scope,
      acknowledgedAt: acknowledgement.acknowledgedAt
    }, 'info');
    res.json({ success: true, acknowledgement });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/incidents/clear-ack', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const scope = normalizeScope(req.body && req.body.scope);
    if (!scope) return res.status(400).json({ error: 'scope is required' });
    clearIncidentAcknowledgement(scope);
    recordFactoryEvent(`ops.incident_ack_cleared.${scope}`, {
      scope,
      clearedAt: new Date().toISOString()
    }, 'info');
    res.json({ success: true, scope });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setGrowthActionStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      slug: action.slug || null,
      actionType: action.action || null,
      title: action.recommendation || null,
      action
    });
    res.json({ success: true, id: buildGrowthActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setGrowthActionStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      slug: action.slug || null,
      actionType: action.action || null,
      title: action.recommendation || null,
      action
    });
    res.json({ success: true, id: buildGrowthActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/retry', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = retryGrowthAction(action);
    if (!status) return res.status(404).json({ error: 'Growth task not found' });
    res.json({ success: true, id: buildGrowthActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/retry-all', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const retried = retryGrowthLane();
    res.json({ success: true, retried });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/growth/run-now', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const processed = await processQueuedGrowthTasks();
    recordFactoryEvent('ops.recovery_action.growth_run_now', {
      level: 'info',
      payload: {
        source: 'dashboard',
        processed
      }
    });
    res.json({ success: true, processed });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/queue', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      status: 'queued',
      queuedAt: new Date().toISOString(),
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'metadata_only',
      action
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'metadata_only',
      action
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/approve-live', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = setPricingActionStatus(action, {
      slug: action.slug || null,
      band: action.band || null,
      targetPrice: action.targetPrice || null,
      mode: action.mode || 'live_price_change_requires_approval',
      approvedLiveChange: true,
      approvedLiveChangeAt: new Date().toISOString(),
      action: {
        ...(action || {}),
        approvedLiveChange: true
      }
    });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/retry', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const action = req.body || {};
    const status = retryPricingAction(action);
    if (!status) return res.status(404).json({ error: 'Pricing task not found' });
    res.json({ success: true, id: buildPricingActionId(action), task: status });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/retry-all', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const retried = retryPricingLane();
    res.json({ success: true, retried });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pricing/run-now', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const processed = await processQueuedPricingTasks();
    recordFactoryEvent('ops.recovery_action.pricing_run_now', {
      level: 'info',
      payload: {
        source: 'dashboard',
        processed
      }
    });
    res.json({ success: true, processed });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/pipeline/retry-step', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const { date, step } = req.body || {};
    const allowedSteps = new Set(['research', 'marketingPlan', 'landingPage', 'content', 'spec', 'build', 'debug']);
    if (!date || !step || !allowedSteps.has(step)) {
      return res.status(400).json({ error: 'date and valid step are required' });
    }

    const state = loadPipelineState();
    const dayState = getPipelineDayState(state, date);
    if (!dayState || !dayState[step]) {
      return res.status(404).json({ error: 'Pipeline step not found' });
    }

    dayState[step].status = 'pending';
    delete dayState[step].runIssue;
    delete dayState[step].runId;
    delete dayState[step].startTime;
    if (step === 'debug') {
      delete dayState[step].fixAgent;
    }
    savePipelineState(state);

    recordFactoryEvent('ops.recovery_action.pipeline_step_retry', {
      date,
      step
    }, 'info');

    res.json({ ok: true, date, step });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/deploy-verification/complete', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const { date, slug, status, notes, checks } = req.body || {};
    if (!date || !slug || !['passed', 'failed'].includes(status)) {
      return res.status(400).json({ error: 'date, slug, and valid status are required' });
    }

    const state = loadPipelineState();
    const dayState = getPipelineDayState(state, date);
    if (!dayState.deploy || dayState.deploy.status !== 'complete') {
      return res.status(400).json({ error: 'Product must be deployed before verification can be completed' });
    }

    const productName = dayState.spec && dayState.spec.productName
      ? dayState.spec.productName
      : (dayState.topProduct ? dayState.topProduct.split('—')[0].trim() : slug);
    const result = buildDeployVerificationResultArtifact({
      today: date,
      slug,
      productName,
      status,
      notes,
      checks,
      liveUrl: dayState.deploy.liveUrl || null
    });

    dayState.deploy.verificationResultFile = result.file;
    dayState.deploy.verificationStatus = result.status;
    dayState.deploy.verificationCompletedAt = result.completedAt;
    dayState.deploy.verificationNotes = result.notes;
    appendDeployVerificationHistory(dayState, {
      type: 'result',
      outcome: result.status,
      checks: result.checks || [],
      notes: result.notes || ''
    });
    savePipelineState(state);

    recordFactoryEvent(`deploy.verification_${result.status}`, {
      date,
      slug,
      status: result.status,
      checks: result.checks,
      notes: result.notes,
      file: result.file
    }, result.status === 'passed' ? 'info' : 'warning');

    res.json({ success: true, result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/deploy-verification/run', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const { date, slug } = req.body || {};
    if (!date || !slug) {
      return res.status(400).json({ error: 'date and slug are required' });
    }

    const state = loadPipelineState();
    const dayState = getPipelineDayState(state, date);
    if (!dayState.deploy || dayState.deploy.status !== 'complete') {
      return res.status(400).json({ error: 'Product must be deployed before verification can be run' });
    }

    const productName = dayState.spec && dayState.spec.productName
      ? dayState.spec.productName
      : (dayState.topProduct ? dayState.topProduct.split('—')[0].trim() : slug);
    const specPath = path.join(BASE_DIR, 'mvp', `${date}-spec.md`);
    const contract = parseSpecContract(specPath);
    const expectedKeywords = []
      .concat((contract.uiControls || []).slice(0, 2))
      .concat((contract.uiKeywords || []).slice(0, 3))
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .filter((item, index, arr) => arr.indexOf(item) === index);
    const expectedGetRoutes = []
      .concat((contract.pages || []).filter((route) => route && route !== '/').slice(0, 2))
      .concat((contract.endpoints || [])
        .filter((endpoint) => endpoint && endpoint.method === 'GET' && endpoint.route && endpoint.route !== '/')
        .map((endpoint) => endpoint.route)
        .slice(0, 2))
      .filter(Boolean)
      .filter((route, index, arr) => arr.indexOf(route) === index);
    const checks = [
      'core workflow contract',
      'auth readiness',
      'billing readiness',
      'analytics readiness'
    ];
    const evidence = [];
    if (dayState.deploy.liveUrl) evidence.push(`live URL present: ${dayState.deploy.liveUrl}`);
    if (dayState.deploy.verificationFile) evidence.push(`verification artifact present: ${dayState.deploy.verificationFile}`);
    if (dayState.billing && dayState.billing.stripePriceId) evidence.push(`billing metadata present: ${dayState.billing.stripePriceId}`);
    if (dayState.spec && dayState.spec.acceptanceFile) evidence.push(`acceptance artifact present: ${dayState.spec.acceptanceFile}`);
    if (dayState.debug && dayState.debug.factoryCompliance && dayState.debug.factoryCompliance.passed) {
      evidence.push('factory compliance passed before deploy');
    }
    const liveProbe = await executeLiveVerificationProbe(dayState.deploy.liveUrl || null, {
      expectedKeywords,
      expectedGetRoutes
    });
    const combinedChecks = checks.concat(liveProbe.checks || []);
    const combinedEvidence = evidence.concat(liveProbe.evidence || []);

    const run = buildDeployVerificationRunArtifact({
      today: date,
      slug,
      productName,
      liveUrl: dayState.deploy.liveUrl || null,
      checks: combinedChecks,
      evidence: combinedEvidence,
      summary: liveProbe.attempted
        ? `${liveProbe.summary} Local deploy evidence was also recorded.`
        : (combinedEvidence.length
          ? `Automated deploy verification recorded ${combinedChecks.length} attempted checks using local deployment evidence.`
          : 'Automated deploy verification ran, but deployment evidence was limited.')
    });

    dayState.deploy.verificationRunFile = run.file;
    dayState.deploy.verificationRunAt = run.ranAt;
    appendDeployVerificationHistory(dayState, {
      type: 'run',
      outcome: /weak|failed:/i.test((run.evidence || []).join(' ')) ? 'weak' : 'ok',
      checks: run.checks || [],
      notes: run.summary || ''
    });
    savePipelineState(state);

    recordFactoryEvent('deploy.verification_run', {
      date,
      slug,
      checks: run.checks,
      evidence: run.evidence,
      file: run.file
    }, 'info');

    res.json({ success: true, run });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/company/deploy-verification/recover', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const { date } = req.body || {};
    if (!date) {
      return res.status(400).json({ error: 'date is required' });
    }

    const state = loadPipelineState();
    const dayState = getPipelineDayState(state, date);
    const slug = dayState.slug || (dayState.spec && dayState.spec.slug);
    if (!slug || !dayState.deploy || dayState.deploy.status !== 'complete') {
      return res.status(400).json({ error: 'A deployed product is required for deploy recovery' });
    }

    if (!dayState.iterate) {
      dayState.iterate = { status: 'pending', iteration: 0 };
    }

    const recovery = buildDeployRecoveryPlan(dayState, date, slug);
    const baselineSnapshot = buildDeployVerificationSnapshot(
      { ...dayState, date, slug },
      loadDeployVerificationRun(date, slug),
      loadDeployVerificationResult(date, slug)
    );
    dayState.iterate.status = 'review_next';
    dayState.iterate.priorityActionClass = recovery.actionClass;
    dayState.iterate.priorityRecommendation = recovery.recommendation;
    dayState.iterate.priorityStrategyNote = recovery.strategyNote;
    dayState.iterate.deployRecoveryQueuedAt = new Date().toISOString();
    dayState.deploy.recoveryTracking = {
      queuedAt: dayState.iterate.deployRecoveryQueuedAt,
      baseline: baselineSnapshot
    };
    savePipelineState(state);

    recordFactoryEvent('deploy.verification_recovery_queued', {
      date,
      slug,
      actionClass: recovery.actionClass,
      recommendation: recovery.recommendation,
      baseline: baselineSnapshot.summary
    }, 'warning');

    res.json({ success: true, recovery, baseline: baselineSnapshot });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.__test = {
  buildExecutionOutcomeSummary,
  buildAgentRunIssueReview,
  buildRecoveryRecommendations,
  loadRedesignPlan,
  loadDeployVerification,
  loadDeployVerificationResult,
  loadDeployVerificationRun,
  loadDeployVerificationHistory,
  loadDeployDiagnostics,
  loadDeployAgentLogs,
  loadBuildContractSummary,
  buildContractDriftSummary,
  buildDeployRecoveryPlan,
  buildDeployVerificationStrategy,
  buildDeployVerificationSnapshot,
  buildDeployRecoveryOutcome,
  executeLiveVerificationProbe,
  discoverAuthBillingRoutesFromHtml,
  probeReadOnlyGetRoutes
};
