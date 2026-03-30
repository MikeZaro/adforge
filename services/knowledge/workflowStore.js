/**
 * Workflow Pattern Store — CRUD for workflow patterns.
 */

const fs = require('fs');
const path = require('path');
const { validate } = require('./schemaValidator');
const { getNicheDir, slugify } = require('./nicheStore');

function saveWorkflow(nicheSlug, workflow) {
  if (!workflow.slug) workflow.slug = slugify(workflow.name);
  if (!workflow.id) workflow.id = `wf-${workflow.slug}`;
  if (!workflow.niche_id) workflow.niche_id = `niche-${nicheSlug}`;
  if (!workflow.created_at) workflow.created_at = new Date().toISOString();
  workflow.updated_at = new Date().toISOString();

  const { valid, errors } = validate('workflow-pattern', workflow);
  if (!valid) {
    console.error('[knowledge] Invalid workflow:', errors);
    return null;
  }

  const dir = path.join(getNicheDir(nicheSlug), 'workflows');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${workflow.slug}.json`), JSON.stringify(workflow, null, 2), 'utf8');
  return workflow;
}

function loadWorkflow(nicheSlug, wfSlug) {
  const file = path.join(getNicheDir(nicheSlug), 'workflows', `${wfSlug}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function listWorkflows(nicheSlug) {
  const dir = path.join(getNicheDir(nicheSlug), 'workflows');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; }
    })
    .filter(Boolean);
}

module.exports = { saveWorkflow, loadWorkflow, listWorkflows };
