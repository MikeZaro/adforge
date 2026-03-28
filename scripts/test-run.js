#!/usr/bin/env node
/**
 * Test Run — Fast-tracks today's product through the entire pipeline.
 * Bypasses funnel validation gates so the product goes straight through.
 * Usage: node scripts/test-run.js
 */

const fs = require('fs');
const path = require('path');
const { loadPipelineState, savePipelineState, getPipelineDayState } = require('../services/pipeline/pipelineState');

const today = new Date().toISOString().split('T')[0];
console.log(`\n=== TEST RUN: ${today} ===\n`);

function getStatus() {
  const state = loadPipelineState();
  const ds = state[today];
  if (!ds) return { phase: 'no_state', detail: 'No pipeline state for today' };

  const steps = {
    research: ds.research?.status || 'pending',
    marketing: ds.marketingPlan?.status || 'pending',
    landing: ds.landingPage?.status || 'pending',
    content: ds.content?.status || 'pending',
    social: ds.socialPost?.status || 'pending',
    spec: ds.spec?.status || 'pending',
    build: ds.build?.status || 'pending',
    debug: ds.debug?.status || 'pending',
    deploy: ds.deploy?.status || 'pending',
    iterate: ds.iterate?.status || 'pending'
  };

  // Find current phase
  let phase = 'waiting';
  if (steps.research !== 'complete') phase = `research: ${steps.research}`;
  else if (steps.marketing !== 'complete') phase = `marketing: ${steps.marketing}`;
  else if (steps.landing !== 'complete' || steps.content !== 'complete') phase = `landing: ${steps.landing}, content: ${steps.content}`;
  else if (steps.spec !== 'complete') phase = `spec: ${steps.spec}`;
  else if (steps.build !== 'complete') phase = `build: ${steps.build}`;
  else if (steps.debug !== 'complete') phase = `debug: ${steps.debug}`;
  else if (steps.deploy !== 'complete') phase = `deploy: ${steps.deploy}`;
  else if (steps.iterate !== 'pending') phase = `iterate: ${steps.iterate}`;
  else phase = 'all_complete';

  return {
    phase,
    slug: ds.slug || null,
    product: ds.topProduct || null,
    score: ds.topScore || null,
    funnel: ds.funnelStage || 'unknown',
    approved: ds.approved || false,
    deployApproved: ds.approvedForDeploy || false,
    steps
  };
}

function fastTrack() {
  const state = loadPipelineState();
  const ds = getPipelineDayState(state, today);

  if (!ds.slug) {
    console.log('  No slug yet — research hasn\'t completed. Waiting...');
    return false;
  }

  let changed = false;

  // Auto-approve the product
  if (!ds.approved) {
    ds.approved = true;
    ds.approvedAt = new Date().toISOString();
    console.log('  [FAST-TRACK] approved = true');
    changed = true;
  }

  // Skip funnel validation — go straight to build
  if (ds.funnelStage === 'research' || ds.funnelStage === 'validate') {
    ds.funnelStage = 'build';
    ds.funnelStageChangedAt = new Date().toISOString();
    console.log('  [FAST-TRACK] funnelStage = build');
    changed = true;
  }

  // Force demand gate
  if (!ds.monitor) ds.monitor = { status: 'pending', signups: 0, threshold: 50 };
  if (!ds.monitor.forceBuild) {
    ds.monitor.forceBuild = true;
    console.log('  [FAST-TRACK] monitor.forceBuild = true');
    changed = true;
  }

  // Approve for deploy
  if (!ds.approvedForDeploy) {
    ds.approvedForDeploy = true;
    ds.approvedForDeployAt = new Date().toISOString();
    console.log('  [FAST-TRACK] approvedForDeploy = true');
    changed = true;
  }

  if (changed) {
    savePipelineState(state);
    console.log('  State saved.\n');
  }

  return true;
}

// Poll loop
let iteration = 0;
const interval = setInterval(() => {
  iteration++;
  const status = getStatus();

  console.log(`[${new Date().toLocaleTimeString()}] ${status.phase}`);
  if (status.slug) console.log(`  Product: ${status.product} (${status.slug}), score: ${status.score}, funnel: ${status.funnel}`);

  // Fast-track once we have a slug
  if (status.slug) fastTrack();

  // Check if we're done
  if (status.steps.deploy === 'complete') {
    console.log('\n=== DEPLOY COMPLETE ===');
    console.log(`Product: ${status.product}`);
    const state = loadPipelineState();
    const ds = state[today];
    if (ds.deploy?.liveUrl) console.log(`Live URL: ${ds.deploy.liveUrl}`);
    if (ds.deploy?.githubRepo) console.log(`GitHub: ${ds.deploy.githubRepo}`);
    console.log('\nThe product will now enter the iteration loop for continuous improvement.');
    clearInterval(interval);
    process.exit(0);
  }

  // Check for failures
  for (const [step, val] of Object.entries(status.steps)) {
    if (val === 'failed') {
      console.log(`\n  WARNING: ${step} FAILED — check logs at dashboard/tasks/`);
    }
  }

  // Timeout after 4 hours
  if (iteration > 480) {
    console.log('\nTimeout after 4 hours. Check dashboard for status.');
    clearInterval(interval);
    process.exit(1);
  }
}, 30000); // Check every 30 seconds

// Initial check
const initial = getStatus();
console.log(`Current: ${initial.phase}`);
if (initial.slug) {
  console.log(`Product: ${initial.product} (${initial.slug})`);
  fastTrack();
} else {
  console.log('Waiting for research to complete...\n');
}
