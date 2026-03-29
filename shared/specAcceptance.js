const fs = require('fs');
const path = require('path');

function readSpec(specPath) {
  if (!specPath || !fs.existsSync(specPath)) return '';
  return fs.readFileSync(specPath, 'utf8');
}

function extractSection(content, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = content.match(new RegExp(`## ${escaped}\\n([\\s\\S]*?)(?=\\n## [^#]|$)`));
  return match ? match[1] : '';
}

function parseSpecContract(specPath) {
  const content = readSpec(specPath);
  const contract = {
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
  if (!content) return contract;

  const titleMatch = content.match(/^# MVP Spec:\s*(.+)$/m);
  if (titleMatch) contract.productName = titleMatch[1].trim();

  const routeRegex = /\b(GET|POST|PUT|DELETE|PATCH)\s+(\/[^\s,`|)}\]]+)/gi;
  let match;
  while ((match = routeRegex.exec(content)) !== null) {
    const method = match[1].toUpperCase();
    const route = match[2].replace(/`/g, '');
    if (!route.includes(':') && !route.includes('{')) {
      const key = `${method} ${route}`;
      if (!contract.endpoints.find(endpoint => `${endpoint.method} ${endpoint.route}` === key)) {
        contract.endpoints.push({ method, route });
      }
    }
  }

  const endpointBlockRegex = /###\s+`(GET|POST|PUT|DELETE|PATCH)\s+([^`]+)`([\s\S]*?)(?=\n###\s+`|\n##\s|$)/g;
  while ((match = endpointBlockRegex.exec(content)) !== null) {
    const method = match[1].toUpperCase();
    const route = match[2].trim();
    const block = match[3];
    const requestMatch = block.match(/Request body:[\s\S]*?```json\s*([\s\S]*?)```/i);
    if (requestMatch) {
      const rawJson = requestMatch[1].replace(/\/\/.*$/gm, '').trim();
      try {
        contract.requestBodies[`${method} ${route}`] = JSON.parse(rawJson);
      } catch (error) {
        // Ignore malformed example JSON and keep the rest of the contract.
      }
    }
  }

  const pageRegex = /(?:navigate to|visit|go to|opens?)\s+(\/[a-z0-9/_-]+)/gi;
  while ((match = pageRegex.exec(content)) !== null) {
    const page = match[1];
    if (!page.startsWith('/api') && !contract.pages.includes(page)) {
      contract.pages.push(page);
    }
  }

  const htmlPageRegex = /public\/([a-z0-9_-]+)\.html/gi;
  while ((match = htmlPageRegex.exec(content)) !== null) {
    const page = match[1] === 'index' ? '/' : `/${match[1]}`;
    if (!contract.pages.includes(page)) contract.pages.push(page);
  }
  if (!contract.pages.includes('/')) contract.pages.unshift('/');

  const controlPatterns = [
    /click\s+"([^"]+)"/gi,
    /click\s+'([^']+)'/gi,
    /shows?\s+"([^"]+)"/gi,
    /shows?\s+'([^']+)'/gi,
    /option to\s+"([^"]+)"/gi,
    /button\s*(?:label)?[:\s]+"([^"]+)"/gi,
    /button\s*(?:label)?[:\s]+'([^']+)'/gi
  ];
  for (const pattern of controlPatterns) {
    while ((match = pattern.exec(content)) !== null) {
      const label = match[1].trim();
      if (label && !contract.uiControls.includes(label)) contract.uiControls.push(label);
    }
  }

  const keywordSources = [
    ...Array.from(content.matchAll(/\*\*What:\*\*\s*(.+)/g)).map(m => m[1]),
    ...Array.from(content.matchAll(/- \*\*Purpose:\*\*\s*(.+)/g)).map(m => m[1]),
    ...contract.uiControls
  ];
  contract.uiKeywords = keywordSources
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length >= 5)
    .filter((word, index, arr) => arr.indexOf(word) === index)
    .slice(0, 24);

  const successSection = extractSection(content, 'Success Criteria');
  if (successSection) {
    const lines = successSection
      .split('\n')
      .map(line => line.trim())
      .filter(line => /^- |\d+\.\s/.test(line))
      .map(line => line.replace(/^-\s+/, '').replace(/^\d+\.\s+/, '').trim())
      .filter(Boolean);
    contract.successCriteria = lines;
  }

  const uxStatesSection = extractSection(content, 'UX States');
  if (uxStatesSection) {
    contract.uxStates = uxStatesSection
      .split('\n')
      .map(line => line.trim())
      .filter(line => /^- |\d+\.\s/.test(line))
      .map(line => line.replace(/^-\s+/, '').replace(/^\d+\.\s+/, '').trim())
      .filter(Boolean);
  }

  const authBillingSection = extractSection(content, 'Auth & Billing Expectations');
  if (authBillingSection) {
    contract.authBillingExpectations = authBillingSection
      .split('\n')
      .map(line => line.trim())
      .filter(line => /^- |\d+\.\s/.test(line))
      .map(line => line.replace(/^-\s+/, '').replace(/^\d+\.\s+/, '').trim())
      .filter(Boolean);
  }

  const coreFeatureSection = extractSection(content, 'Core Features (MVP)');
  if (coreFeatureSection) {
    const featureBlocks = coreFeatureSection.split(/###\s+Feature\s+\d+:\s*/);
    for (const block of featureBlocks) {
      if (!block.trim()) continue;
      const lines = block.trim().split('\n');
      const name = (lines.shift() || '').trim();
      const bullets = lines
        .map(line => line.trim())
        .filter(line => line.startsWith('-'))
        .map(line => line.replace(/^-+\s*/, '').trim());
      contract.coreFeatures.push({ name, bullets });
    }
  }

  contract.scenarios = parseSpecScenariosFromContent(content);
  return contract;
}

function parseSpecScenarios(specPath) {
  return parseSpecContract(specPath).scenarios;
}

function parseSpecScenariosFromContent(content) {
  const scenarioSection = content.match(/## Test Scenarios\n([\s\S]*?)(?=\n## [^#]|$)/);
  if (!scenarioSection) return [];

  const scenarios = [];
  const featureBlocks = scenarioSection[1].split(/### Feature:\s*/);

  for (const block of featureBlocks) {
    if (!block.trim()) continue;

    const nameMatch = block.match(/^(.+?)(?:\n|$)/);
    if (!nameMatch) continue;

    const name = nameMatch[1].trim();
    const steps = [];
    const assertions = [];

    const setupMatches = block.matchAll(/- \*\*Setup:\*\*\s*(.*)/gi);
    for (const setup of setupMatches) {
      const step = parseStepLine(setup[1].trim());
      if (step) steps.push({ type: 'setup', ...step });
    }

    const actionMatch = block.match(/- \*\*Action:\*\*\s*(.*)/i);
    if (actionMatch) {
      const step = parseStepLine(actionMatch[1].trim());
      if (step) steps.push({ type: 'action', ...step });
    }

    const assertMatches = block.matchAll(/- \*\*Assert:\*\*\s*(.*)/gi);
    for (const assertion of assertMatches) {
      assertions.push(parseAssertion(assertion[1].trim()));
    }

    if (steps.length > 0) {
      scenarios.push({ name, steps, assertions });
    }
  }

  return scenarios;
}

function parseStepLine(line) {
  const match = line.match(/(GET|POST|PUT|DELETE|PATCH)\s+(\/\S+)(?:\s+with\s+body\s+(.+))?/i);
  if (!match) {
    if (/none|no setup/i.test(line)) return null;
    return null;
  }

  let body = null;
  if (match[3]) {
    try {
      body = JSON.parse(match[3].trim());
    } catch (error) {
      const jsonMatch = match[3].match(/(\{[\s\S]*\})/);
      if (jsonMatch) {
        try {
          body = JSON.parse(jsonMatch[1]);
        } catch (error2) {
          body = null;
        }
      }
    }
  }

  return { method: match[1].toUpperCase(), route: match[2], body };
}

function parseAssertion(line) {
  const assertions = [];
  const parts = line.split(/\s+AND\s+/i);

  for (const part of parts) {
    const trimmed = part.trim();

    const containsMatch = trimmed.match(/(?:response\s+)?contains\s+["']([^"']+)["']/i);
    if (containsMatch) {
      assertions.push({ type: 'contains', value: containsMatch[1] });
      continue;
    }

    const notContainsMatch = trimmed.match(/(?:response\s+)?(?:does\s+)?NOT\s+contain[s]?\s+["']([^"']+)["']/i);
    if (notContainsMatch) {
      assertions.push({ type: 'not_contains', value: notContainsMatch[1] });
      continue;
    }

    const lengthMatch = trimmed.match(/length\s*>\s*(\d+)/i);
    if (lengthMatch) {
      assertions.push({ type: 'min_length', value: parseInt(lengthMatch[1], 10) });
      continue;
    }

    const statusMatch = trimmed.match(/status\s+(\d+)/i);
    if (statusMatch) {
      assertions.push({ type: 'status', value: parseInt(statusMatch[1], 10) });
      continue;
    }
  }

  return assertions.length === 1 ? assertions[0] : { type: 'compound', checks: assertions };
}

function acceptanceArtifactPathForSpec(specPath) {
  if (!specPath) return null;
  const dir = path.dirname(specPath);
  const base = path.basename(specPath).replace(/-spec\.md$/i, '-acceptance.json');
  return path.join(dir, base);
}

function writeSpecAcceptanceArtifact(specPath, outputPath = acceptanceArtifactPathForSpec(specPath)) {
  const contract = parseSpecContract(specPath);
  if (!outputPath) return null;
  fs.writeFileSync(outputPath, JSON.stringify(contract, null, 2));
  return { outputPath, contract };
}

module.exports = {
  acceptanceArtifactPathForSpec,
  parseSpecContract,
  parseSpecScenarios,
  writeSpecAcceptanceArtifact
};
