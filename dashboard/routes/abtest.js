const express = require('express');
const router = express.Router();

let abTestManager = null;
try {
  abTestManager = require('../../services/pipeline/abTestManager');
} catch (e) {
  console.warn('[abtest] abTestManager not available:', e.message);
}

// GET /api/abtest/:slug/assign — return variant assignments for active landing tests
router.get('/api/abtest/:slug/assign', (req, res) => {
  if (!abTestManager) return res.json({ variants: null });

  try {
    const slug = req.params.slug;
    const activeTests = abTestManager.getActiveTests(slug);

    if (activeTests.length === 0) return res.json({ variants: null });

    const variants = {};
    const testIds = {};
    for (const test of activeTests) {
      const variant = abTestManager.assignVariant(test.id);
      if (variant) {
        variants[test.variable] = variant;
        testIds[test.variable] = test.id;
      }
    }

    res.json({ variants, testIds, slug });
  } catch (error) {
    res.json({ variants: null, error: error.message });
  }
});

// POST /api/abtest/:slug/convert — record a conversion event for variant assignments
router.post('/api/abtest/:slug/convert', express.json(), (req, res) => {
  if (!abTestManager) return res.json({ recorded: false });

  try {
    const assignment = req.body.assignment;
    if (!assignment || !assignment.testIds || !assignment.variants) {
      return res.json({ recorded: false });
    }

    for (const [variable, testId] of Object.entries(assignment.testIds)) {
      const variantName = assignment.variants[variable];
      if (variantName) {
        abTestManager.recordResult(testId, variantName, {
          engagement: 1,
          impressions: 1,
          conversions: 1
        });
      }
    }

    res.json({ recorded: true });
  } catch (error) {
    res.json({ recorded: false, error: error.message });
  }
});

// GET /api/abtest/:slug/results — current test results
router.get('/api/abtest/:slug/results', (req, res) => {
  if (!abTestManager) return res.json({ tests: [] });

  try {
    const slug = req.params.slug;
    const tests = abTestManager.getActiveTests(slug);

    // Also include completed tests
    const allTests = require('../../services/pipeline/abTestManager');
    const testsFile = require('path').join(require('../../shared/config').BASE_DIR, 'knowledge', 'ab-tests.json');
    const fs = require('fs');
    let all = [];
    if (fs.existsSync(testsFile)) {
      all = JSON.parse(fs.readFileSync(testsFile, 'utf8')).filter(t => t.slug === slug);
    }

    res.json({ tests: all });
  } catch (error) {
    res.json({ tests: [], error: error.message });
  }
});

module.exports = router;
