const express = require('express');
const fs = require('fs');
const path = require('path');
const { loadPipelineState } = require('../../services/pipeline/pipelineState');

const BASE_DIR = path.join(__dirname, '..', '..');

const router = express.Router();

// Helper: extract a markdown section by heading name
function extractSection(md, heading) {
  const regex = new RegExp(`##\\s+${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\s*\\n([\\s\\S]*?)(?=\\n##\\s|$)`);
  const match = md.match(regex);
  return match ? match[1].trim() : '';
}

// GET /api/content
router.get('/api/content', (req, res) => {
  try {
    const state = loadPipelineState();
    const builds = [];

    const contentFiles = [
      { name: 'twitter-threads.md', label: 'Twitter/X' },
      { name: 'reddit-posts.md', label: 'Reddit' },
      { name: 'linkedin-post.md', label: 'LinkedIn' },
      { name: 'hacker-news.md', label: 'Hacker News' },
      { name: 'CONTENT-PLAN.md', label: 'Content Plan' }
    ];

    for (const date of Object.keys(state).sort().reverse()) {
      const day = state[date];
      const slug = day.spec ? day.spec.slug : null;
      if (!slug) continue;

      const contentDir = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'content');
      if (!fs.existsSync(contentDir)) continue;

      const files = [];
      for (const cf of contentFiles) {
        const filePath = path.join(contentDir, cf.name);
        if (fs.existsSync(filePath)) {
          files.push({
            name: cf.name,
            label: cf.label,
            content: fs.readFileSync(filePath, 'utf8')
          });
        }
      }

      if (files.length === 0) continue;

      builds.push({
        date,
        productName: day.spec.productName || slug,
        files
      });
    }

    res.json({ builds });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/marketing-plans
router.get('/api/marketing-plans', (req, res) => {
  try {
    const state = loadPipelineState();
    const plans = [];

    for (const date of Object.keys(state).sort().reverse()) {
      const day = state[date];
      const slug = day.spec ? day.spec.slug : null;
      if (!slug) continue;

      const reportPath = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'marketing', 'MARKETING-REPORT.md');
      if (!fs.existsSync(reportPath)) continue;

      const raw = fs.readFileSync(reportPath, 'utf8');
      const productName = day.spec.productName || slug;

      // Parse sections from the marketing report
      const targetAudience = extractSection(raw, 'Target Audience');
      const messaging = extractSection(raw, 'Key Messaging');
      const channelsRaw = extractSection(raw, 'Launch Channels');
      const validation = extractSection(raw, 'Validation Criteria');
      const summary = extractSection(raw, 'Validation Summary');

      // Parse channels into array
      const channels = channelsRaw
        ? channelsRaw.split('\n').filter(l => /^\d+\./.test(l.trim())).map(l => l.trim().replace(/^\d+\.\s*/, ''))
        : [];

      // Check if landing page exists
      const landingPath = path.join(BASE_DIR, 'builds', `${date}-${slug}`, 'marketing', 'index.html');
      const landingPageUrl = fs.existsSync(landingPath) ? `/builds/${date}-${slug}/marketing/index.html` : null;

      plans.push({ date, productName, targetAudience, messaging, channels, validation, summary, landingPageUrl, raw });
    }

    res.json({ plans });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/spec/:date
router.get('/api/spec/:date', (req, res) => {
  try {
    const specPath = path.join(BASE_DIR, 'mvp', `${req.params.date}-spec.md`);
    if (!fs.existsSync(specPath)) {
      return res.status(404).json({ error: 'Spec not found' });
    }
    const content = fs.readFileSync(specPath, 'utf8');
    res.json({ content, date: req.params.date });
  } catch (error) {
    res.json({ error: error.message });
  }
});

// GET /api/research
router.get('/api/research', (req, res) => {
  try {
    const researchDir = path.join(BASE_DIR, 'research');
    if (!fs.existsSync(researchDir)) {
      return res.json({ reports: [], count: 0 });
    }

    const files = fs.readdirSync(researchDir)
      .filter(f => f.match(/^\d{4}-\d{2}-\d{2}-pain-points\.md$/))
      .sort()
      .reverse();

    const reports = files.map(file => {
      const content = fs.readFileSync(path.join(researchDir, file), 'utf8');
      const date = file.replace('-pain-points.md', '');

      // Parse executive summary
      const summaryMatch = content.match(/## Executive Summary\n([\s\S]*?)(?=\n---)/);
      const summary = summaryMatch ? summaryMatch[1].trim() : '';

      // Parse top recommendation
      const topRecMatch = content.match(/## Top Recommendation\n([\s\S]*?)$/);
      const topRecommendation = topRecMatch ? topRecMatch[1].trim() : '';

      // Parse individual pain points
      const painPoints = [];
      const ppRegex = /## Pain Point #(\d+):\s*(.+)\n\*\*Score:\s*([\d.]+)\/10\*\*/g;
      let match;
      while ((match = ppRegex.exec(content)) !== null) {
        const num = match[1];
        const name = match[2].trim();
        const score = parseFloat(match[3]);

        const ppStart = match.index;
        const nextPP = content.indexOf('## Pain Point #' + (parseInt(num) + 1), ppStart + 1);
        const ppEnd = nextPP !== -1 ? nextPP : content.indexOf('\n## Research Meta', ppStart);
        const ppBlock = content.substring(ppStart, ppEnd !== -1 ? ppEnd : undefined);

        const problemMatch = ppBlock.match(/### The Problem\n([\s\S]*?)(?=\n### )/);
        const problem = problemMatch ? problemMatch[1].trim() : '';

        const marketMatch = ppBlock.match(/### Market\n([\s\S]*?)(?=\n### )/);
        const market = marketMatch ? marketMatch[1].trim() : '';

        const solutionMatch = ppBlock.match(/### AI Agent Solution\n([\s\S]*?)(?=\n### )/);
        const solution = solutionMatch ? solutionMatch[1].trim() : '';

        const nextStepMatch = ppBlock.match(/### Recommended Next Step\n([\s\S]*?)(?=\n---|$)/);
        const nextStep = nextStepMatch ? nextStepMatch[1].trim() : '';

        painPoints.push({
          rank: parseInt(num),
          name,
          score,
          problem,
          market,
          solution,
          nextStep
        });
      }

      return {
        date,
        file,
        summary,
        topRecommendation,
        painPoints,
        count: painPoints.length
      };
    });

    res.json({ reports, count: reports.length });
  } catch (error) {
    res.json({ error: error.message, reports: [], count: 0 });
  }
});

// GET /api/research/:date
router.get('/api/research/:date', (req, res) => {
  try {
    const filePath = path.join(BASE_DIR, 'research', `${req.params.date}-pain-points.md`);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Report not found' });
    }
    const content = fs.readFileSync(filePath, 'utf8');
    res.json({ date: req.params.date, content });
  } catch (error) {
    res.json({ error: error.message });
  }
});

module.exports = router;
