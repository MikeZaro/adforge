const fs = require('fs');
const path = require('path');
const { parseSpecContract } = require('./specAcceptance');

const CONTRACTS_DIR = path.join(__dirname, '..', 'templates', 'contracts');

function buildContractArtifactPathForSpec(specPath) {
  if (!specPath) return null;
  const dir = path.dirname(specPath);
  const base = path.basename(specPath).replace(/-spec\.md$/i, '-build-contract.json');
  return path.join(dir, base);
}

function loadArchetypeTemplate(archetype = 'internal_workflow_app') {
  const fileName = `${String(archetype || '').replace(/_/g, '-')}.contract.json`;
  const templatePath = path.join(CONTRACTS_DIR, fileName);
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Unknown archetype template: ${archetype}`);
  }
  return JSON.parse(fs.readFileSync(templatePath, 'utf8'));
}

function inferArchetypeFromSpecContent(content = '') {
  const text = String(content || '').toLowerCase();
  if (/queue|review|approval|triage|intake|workflow|routing|status/.test(text)) {
    return 'internal_workflow_app';
  }
  return 'internal_workflow_app';
}

function uniqueBy(items, keyFn) {
  const seen = new Set();
  const output = [];
  for (const item of items) {
    const key = keyFn(item);
    if (!seen.has(key)) {
      seen.add(key);
      output.push(item);
    }
  }
  return output;
}

function titleToToken(value = '', fallback = 'field') {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    || fallback;
}

function extractEntitySections(content = '') {
  const matches = Array.from(content.matchAll(/###\s+Entity:\s*([^\n]+)\n([\s\S]*?)(?=\n###\s+Entity:|\n##\s|$)/g));
  return matches.map((match) => {
    const name = match[1].trim();
    const block = match[2];
    const fields = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^- /.test(line) || /^\d+\.\s/.test(line))
      .map((line) => line.replace(/^-+\s*/, '').replace(/^\d+\.\s*/, '').trim())
      .map((line) => line.split(/[:—-]/)[0].trim())
      .map((line) => titleToToken(line))
      .filter(Boolean);
    return {
      name: titleToToken(name),
      displayName: name,
      fields: uniqueBy(fields, (field) => field)
    };
  });
}

function inferEntitiesFromRequestBodies(specContract, fallbackArchetype) {
  const requestBodies = specContract.requestBodies || {};
  const keys = Object.keys(requestBodies);
  if (!keys.length) {
    return fallbackArchetype === 'internal_workflow_app'
      ? [
          {
            name: 'workflow_item',
            fields: ['id', 'status', 'input_payload', 'result_payload', 'created_at', 'updated_at']
          },
          {
            name: 'workflow_event',
            fields: ['id', 'workflow_item_id', 'event_type', 'event_payload', 'created_at']
          }
        ]
      : [];
  }

  const mergedFields = uniqueBy(
    keys.flatMap((key) => Object.keys(requestBodies[key] || {}).map((field) => titleToToken(field))),
    (field) => field
  );

  return [
    {
      name: fallbackArchetype === 'internal_workflow_app' ? 'workflow_item' : 'primary_record',
      fields: uniqueBy(['id', ...mergedFields, 'status', 'created_at', 'updated_at'], (field) => field)
    }
  ];
}

function derivePages(template, specContract) {
  const pages = Array.isArray(template.requiredPages) ? [...template.requiredPages] : [];
  for (const page of specContract.pages || []) {
    if (!pages.find((entry) => entry.path === page)) {
      pages.push({
        path: page,
        purpose: page === '/' ? 'Primary product UI' : 'Spec-derived product page',
        requiredElements: page === '/' ? ['hero', 'main-form', 'loading-state', 'error-state', 'result-state'] : []
      });
    }
  }
  return pages;
}

function deriveApiRoutes(template, specContract) {
  const templateRoutes = Array.isArray(template.requiredApiRoutes) ? [...template.requiredApiRoutes] : [];
  const specRoutes = (specContract.endpoints || []).map((endpoint) => ({
    method: endpoint.method,
    path: endpoint.route,
    purpose: endpoint.route.includes('/review')
      ? 'Review or update a workflow item'
      : endpoint.route.includes('/intake')
        ? 'Create or submit a workflow item'
        : 'Spec-derived API route'
  }));
  return uniqueBy([...specRoutes, ...templateRoutes], (route) => `${route.method} ${route.path}`);
}

function deriveModules(template, specContract, rawContent) {
  const modules = new Set(template.requiredModules || []);
  const text = `${rawContent || ''}\n${(specContract.authBillingExpectations || []).join('\n')}`.toLowerCase();

  if ((specContract.pages || []).some((page) => page === '/admin')) modules.add('admin_stats');
  if (/upload|file|document/.test(text)) modules.add('file_upload');
  if (/queue|review|approval|triage/.test(text)) modules.add('review_queue');
  if (/search|filter|table|list/.test(text)) modules.add('search_filter');

  return Array.from(modules);
}

function deriveWorkflowChecks(template, specContract) {
  const checks = new Set(template.requiredWorkflowChecks || []);
  for (const scenario of specContract.scenarios || []) {
    checks.add(`scenario:${scenario.name}`);
  }
  return Array.from(checks);
}

function parseBuildContract(specPath, options = {}) {
  const content = specPath && fs.existsSync(specPath) ? fs.readFileSync(specPath, 'utf8') : '';
  const archetype = options.archetype || inferArchetypeFromSpecContent(content);
  const template = loadArchetypeTemplate(archetype);
  const specContract = specPath ? parseSpecContract(specPath) : {
    productName: null,
    endpoints: [],
    pages: [],
    requestBodies: {},
    uiControls: [],
    uiKeywords: [],
    successCriteria: [],
    uxStates: [],
    authBillingExpectations: [],
    coreFeatures: [],
    scenarios: []
  };
  const productNameMatch = content.match(/^# MVP Spec:\s*(.+)$/m);
  const productName = productNameMatch ? productNameMatch[1].trim() : null;
  const entitySections = extractEntitySections(content);
  const requiredEntities = entitySections.length > 0
    ? entitySections
    : inferEntitiesFromRequestBodies(specContract, archetype);

  return {
    ...template,
    productName,
    requiredPages: derivePages(template, specContract),
    requiredApiRoutes: deriveApiRoutes(template, specContract),
    requiredEntities,
    requiredModules: deriveModules(template, specContract, content),
    requiredUiStates: uniqueBy([...(specContract.uxStates || []), ...(template.requiredUiStates || [])], (item) => item),
    requiredAuthBehavior: uniqueBy([...(specContract.authBillingExpectations || []), ...(template.requiredAuthBehavior || [])], (item) => item),
    requiredBillingBehavior: uniqueBy([...(specContract.authBillingExpectations || []).filter((item) => /billing|upgrade|plan|payment|usage/i.test(item)), ...(template.requiredBillingBehavior || [])], (item) => item),
    requiredWorkflowChecks: deriveWorkflowChecks(template, specContract),
    sourceFeatures: specContract.coreFeatures || [],
    sourceUiControls: specContract.uiControls || [],
    sourceKeywords: specContract.uiKeywords || [],
    generatedFrom: specPath ? path.basename(specPath) : null,
    generatedAt: new Date().toISOString()
  };
}

function readBuildContract(contractPath) {
  if (!contractPath || !fs.existsSync(contractPath)) return null;
  return JSON.parse(fs.readFileSync(contractPath, 'utf8'));
}

function validateBuildContract(contract) {
  const issues = [];
  const value = contract || {};

  if (!value.archetype) issues.push('Missing archetype');
  if (!Array.isArray(value.requiredPages) || value.requiredPages.length === 0) issues.push('Missing requiredPages');
  if (!Array.isArray(value.requiredApiRoutes) || value.requiredApiRoutes.length === 0) issues.push('Missing requiredApiRoutes');
  if (!Array.isArray(value.requiredEntities) || value.requiredEntities.length === 0) issues.push('Missing requiredEntities');
  if (!Array.isArray(value.requiredModules) || value.requiredModules.length === 0) issues.push('Missing requiredModules');
  if (!Array.isArray(value.requiredUiStates) || value.requiredUiStates.length === 0) issues.push('Missing requiredUiStates');
  if (!value.deliveryRules || typeof value.deliveryRules !== 'object') issues.push('Missing deliveryRules');

  return {
    valid: issues.length === 0,
    issues
  };
}

function writeBuildContractArtifact(specPath, outputPath = buildContractArtifactPathForSpec(specPath), options = {}) {
  const contract = parseBuildContract(specPath, options);
  const validation = validateBuildContract(contract);
  if (!validation.valid) {
    throw new Error(`Invalid build contract: ${validation.issues.join('; ')}`);
  }
  if (!outputPath) return null;
  fs.writeFileSync(outputPath, JSON.stringify(contract, null, 2));
  return { outputPath, contract };
}

module.exports = {
  buildContractArtifactPathForSpec,
  inferArchetypeFromSpecContent,
  loadArchetypeTemplate,
  parseBuildContract,
  readBuildContract,
  validateBuildContract,
  writeBuildContractArtifact
};
