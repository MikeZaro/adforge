const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const { buildRedesignTask } = require('../services/pipeline/iterationPrompts');
const { loadRedesignPlan } = require('../dashboard/routes/company.js').__test;

function runRedesignPromptShapeTest() {
  const prompt = buildRedesignTask({
    today: '2026-03-29',
    slug: 'demo-product',
    productName: 'Demo Product',
    reviewContent: '## Improvements\n1. [HIGH][BUG] app.js: simplify the main flow',
    postLaunchContext: '## POST-LAUNCH BUSINESS CONTEXT\n- Iteration theme: architecture redesign',
    fileList: '- builds/2026-03-29-demo-product/public/app.js'
  });

  assert.match(prompt, /REDESIGN-PLAN\.md/);
  assert.match(prompt, /## Structural Problems/);
  assert.match(prompt, /## First Implementation Slice/);
  assert.match(prompt, /Favor simplification over expansion/i);
}

function runRedesignPlanLoaderTest() {
  const date = '2099-01-01';
  const slug = 'redesign-loader-test';
  const buildDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`);
  const file = path.join(buildDir, 'REDESIGN-PLAN.md');

  try {
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(file, `# Redesign Plan: Loader Test

## Structural Problems
- too many competing flows

## First Implementation Slice
- Collapse the duplicate onboarding and result rendering paths into one shared flow.
`, 'utf8');

    const plan = loadRedesignPlan(date, slug);
    assert.ok(plan);
    assert.equal(plan.file, `builds/${date}-${slug}/REDESIGN-PLAN.md`);
    assert.match(plan.preview || '', /Collapse the duplicate onboarding/i);
    assert.match(plan.content || '', /Structural Problems/);
  } finally {
    if (fs.existsSync(buildDir)) {
      fs.rmSync(buildDir, { recursive: true, force: true });
    }
  }
}

module.exports = {
  runRedesignPromptShapeTest,
  runRedesignPlanLoaderTest
};
