const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../shared/config');
const { computePostLaunchPriority } = require('../services/pipeline/pipelineService');

function runArchitectureRedesignPriorityTest() {
  const slug = `arch-redesign-test-${Date.now()}`;
  const date = '2026-03-29';
  const feedbackDir = path.join(BASE_DIR, 'products', 'feedback', slug);
  const supportDir = path.join(BASE_DIR, 'dashboard', 'support');
  const supportFiles = [];

  try {
    fs.mkdirSync(feedbackDir, { recursive: true });
    fs.mkdirSync(supportDir, { recursive: true });

    const feedbackEntries = Array.from({ length: 4 }).map((_, index) => ({
      id: `fb-${index}`,
      slug,
      type: 'form',
      category: 'bug',
      content: { message: `Bug ${index}` },
      source: {},
      metadata: {
        receivedAt: new Date().toISOString(),
        processed: false,
        priority: null
      }
    }));
    fs.writeFileSync(path.join(feedbackDir, 'raw.json'), JSON.stringify(feedbackEntries, null, 2), 'utf8');

    for (let i = 0; i < 4; i += 1) {
      const file = path.join(supportDir, `${slug}-support-${i}.json`);
      supportFiles.push(file);
      fs.writeFileSync(file, JSON.stringify({
        slug,
        status: 'open',
        message: `Support issue ${i}`
      }, null, 2), 'utf8');
    }

    const dayState = {
      slug,
      topProduct: 'Architecture Redesign Test',
      monitor: {
        qualifiedLeads: 3,
        signups: 8,
        uniquePageViews: 120,
        repliesOrClicks: 2,
        pilotInterests: 1
      },
      iterate: {
        status: 'waiting_for_signals',
        priorityActionClass: 'bug_fixing'
      },
      billing: {
        monthlyPrice: 29,
        activeSubscriptions: 0,
        activeMrr: 0,
        paymentFailures: 0,
        lastSubscriptionStatus: ''
      }
    };

    const usageBySlug = {
      [slug]: {
        signedUp: 8,
        activated: 2,
        activationRate: 25,
        repeatUsers: 1,
        repeatRate: 12,
        featureUsage: {
          topFeatures: [
            {
              label: 'Core Workflow',
              users: 5,
              starts: 8,
              completions: 2,
              failures: 4
            }
          ],
          topWorkflows: []
        }
      }
    };

    const result = computePostLaunchPriority(
      dayState,
      date,
      { channels: [] },
      {},
      usageBySlug,
      { actions: {} },
      {}
    );

    assert.equal(result.actionClass, 'architecture_redesign');
    assert.match(result.recommendation, /redesign/i);
    assert.ok(result.reasons.some((reason) => /structural friction/i.test(reason)));
  } finally {
    if (fs.existsSync(feedbackDir)) {
      fs.rmSync(feedbackDir, { recursive: true, force: true });
    }
    supportFiles.forEach((file) => {
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
      }
    });
  }
}

module.exports = {
  runArchitectureRedesignPriorityTest
};
