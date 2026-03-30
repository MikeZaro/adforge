#!/usr/bin/env node
/**
 * Backfill Knowledge — Ingests all existing research files and pipeline outcomes
 * into the structured niche intelligence layer.
 * Usage: node scripts/backfill-knowledge.js
 */

const fs = require('fs');
const path = require('path');
const { normalizeResearch } = require('../services/knowledge/normalizer');
const { recordOutcome } = require('../services/knowledge/learningLoop');
const { listNiches } = require('../services/knowledge/nicheStore');
const { listPainPoints } = require('../services/knowledge/painPointStore');

const BASE_DIR = path.join(__dirname, '..');
const RESEARCH_DIR = path.join(BASE_DIR, 'research');

console.log('\n=== BACKFILL KNOWLEDGE BASE ===\n');

// Phase 1: Ingest all research files
console.log('Phase 1: Ingesting research files...');
const researchFiles = fs.readdirSync(RESEARCH_DIR)
  .filter(f => f.endsWith('-pain-points.md'))
  .sort();

let totalPainPoints = 0;
let totalEvidence = 0;

for (const file of researchFiles) {
  const filePath = path.join(RESEARCH_DIR, file);
  console.log(`  Processing: ${file}`);
  try {
    const result = normalizeResearch(filePath);
    if (result.nicheSlug) {
      console.log(`    → niche: ${result.nicheSlug}, ${result.painPointCount} pain points, ${result.evidenceCount} evidence`);
      totalPainPoints += result.painPointCount;
      totalEvidence += result.evidenceCount;
    } else {
      console.log(`    → skipped (no pain points parsed)`);
    }
  } catch (e) {
    console.error(`    → ERROR: ${e.message}`);
  }
}

// Phase 2: Record outcomes from pipeline state
console.log('\nPhase 2: Recording pipeline outcomes...');
try {
  const { loadPipelineState } = require('../services/pipeline/pipelineState');
  const state = loadPipelineState();
  let outcomes = 0;

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState || !dayState.slug) continue;
    if (!dayState.outcomes) continue;

    // Only record outcomes for products that have progressed past research
    if (dayState.outcomes.buildSucceeded || dayState.outcomes.deployed || dayState.funnelStage === 'graveyard') {
      try {
        const result = recordOutcome(date, dayState);
        if (result) {
          console.log(`  ${date}: ${dayState.topProduct || dayState.slug} → ${result.funnel_stage_reached}`);
          outcomes++;
        }
      } catch (e) {
        console.log(`  ${date}: skipped (${e.message})`);
      }
    }
  }
  console.log(`  ${outcomes} outcomes recorded`);
} catch (e) {
  console.error(`  Pipeline state error: ${e.message}`);
}

// Summary
console.log('\n=== SUMMARY ===');
const niches = listNiches();
console.log(`Niches: ${niches.length}`);
for (const { slug, name } of niches) {
  const pps = listPainPoints(slug);
  console.log(`  ${name} (${slug}): ${pps.length} pain points`);
}
console.log(`Total pain points: ${totalPainPoints}`);
console.log(`Total evidence: ${totalEvidence}`);
console.log('\nBackfill complete.');
