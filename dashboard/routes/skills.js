const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireDashboardAdmin } = require('../middleware/adminAuth');

const BASE_DIR = path.join(__dirname, '..', '..');

const router = express.Router();

// These will be injected via init
let spawnAgent = null;
let lastSelfImproveDate = null;
let runSelfImprovement = null;
let _app = null;

function init(services) {
  spawnAgent = services.spawnAgent;
  runSelfImprovement = services.runSelfImprovement;
  if (services.app) _app = services.app;
}

// GET /api/skills/queue
router.get('/api/skills/queue', (req, res) => {
  try {
    const queuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    if (!fs.existsSync(queuePath)) return res.json({ proposals: [] });
    const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    // Return only non-dismissed proposals (most recent first)
    const active = queue.proposals.filter(p => p.status !== 'dismissed').reverse();
    res.json({ proposals: active, total: queue.proposals.length });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// POST /api/skills/:id/approve
router.post('/api/skills/:id/approve', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    const queuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    const proposal = queue.proposals.find(p => p.id === req.params.id);
    if (!proposal) return res.status(404).json({ error: 'Skill not found' });

    proposal.status = 'generating';
    proposal.approvedAt = new Date().toISOString();
    fs.writeFileSync(queuePath, JSON.stringify(queue, null, 2));

    // Spawn skill generator agent
    const skillGenTask = `You are the Skill Generator. Create a new OpenClaw skill.

## SKILL TO CREATE:
- **Name:** ${proposal.name}
- **Description:** ${proposal.description}
- **For agent:** ${proposal.agent}

## REFERENCE (read this first for format):
Read ~/.openclaw/skills/self-improving-agent/SKILL.md to understand the skill format.

## YOUR TASK:
1. Create directory: ~/.openclaw/skills/${proposal.name}/
2. Write SKILL.md with: name, description, detailed protocol, usage examples
3. If the skill needs helper scripts, create them in scripts/
4. The skill should be immediately usable by the ${proposal.agent} agent

Keep it focused. One capability per skill. Follow existing skill format.
Go.`;

    if (spawnAgent) {
      await spawnAgent(`skill-gen-${proposal.name}`, 'claude-haiku-4-5', 600, skillGenTask, null);
    }
    console.log(`[skills] Generating approved skill: ${proposal.name}`);

    // Watch for completion and update status
    setTimeout(() => {
      try {
        const skillDir = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills', proposal.name);
        if (fs.existsSync(skillDir)) {
          const q = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
          const p = q.proposals.find(x => x.id === proposal.id);
          if (p) { p.status = 'deployed'; p.deployedAt = new Date().toISOString(); }
          fs.writeFileSync(queuePath, JSON.stringify(q, null, 2));
          console.log(`[skills] Deployed: ${proposal.name}`);
        }
      } catch (e) {}
    }, 5 * 60 * 1000);

    res.json({ approved: true, id: proposal.id, name: proposal.name });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// POST /api/skills/:id/dismiss
router.post('/api/skills/:id/dismiss', requireDashboardAdmin, express.json(), (req, res) => {
  try {
    const queuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    const proposal = queue.proposals.find(p => p.id === req.params.id);
    if (!proposal) return res.status(404).json({ error: 'Skill not found' });

    proposal.status = 'dismissed';
    proposal.dismissedAt = new Date().toISOString();
    fs.writeFileSync(queuePath, JSON.stringify(queue, null, 2));

    res.json({ dismissed: true, id: proposal.id });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// GET /api/skills/installed
router.get('/api/skills/installed', (req, res) => {
  try {
    const skillsDir = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills');
    if (!fs.existsSync(skillsDir)) return res.json({ skills: [] });
    const skills = fs.readdirSync(skillsDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => {
        const skillMd = path.join(skillsDir, d.name, 'SKILL.md');
        const desc = fs.existsSync(skillMd) ? fs.readFileSync(skillMd, 'utf8').split('\n').slice(0, 5).join(' ').slice(0, 100) : '';
        return { name: d.name, description: desc };
      });
    res.json({ skills });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// GET /api/skills/all — aggregated view of all skills, agents, workflows, scripts, routes
router.get('/api/skills/all', (req, res) => {
  try {
    const result = { agents: [], workflows: [], scripts: [], installed: [], proposals: [], routes: [] };

    // 1. Agents
    const agentsDir = path.join(BASE_DIR, 'agents');
    if (fs.existsSync(agentsDir)) {
      result.agents = fs.readdirSync(agentsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => {
          const agentMd = path.join(agentsDir, d.name, 'AGENT.md');
          let description = '', role = '';
          if (fs.existsSync(agentMd)) {
            const lines = fs.readFileSync(agentMd, 'utf8').split('\n');
            const heading = lines.find(l => l.startsWith('# '));
            if (heading) role = heading.replace(/^#\s*/, '').trim();
            const descLine = lines.find((l, i) => i > 0 && l.trim() && !l.startsWith('#') && !l.startsWith('-'));
            if (descLine) description = descLine.trim().slice(0, 150);
          }
          return { name: d.name, role, description, type: 'agent' };
        });
    }

    // 2. Workflows
    const workflowsDir = path.join(BASE_DIR, 'workflows');
    if (fs.existsSync(workflowsDir)) {
      result.workflows = fs.readdirSync(workflowsDir)
        .filter(f => f.endsWith('.md'))
        .map(f => {
          const content = fs.readFileSync(path.join(workflowsDir, f), 'utf8');
          const heading = content.split('\n').find(l => l.startsWith('# '));
          const name = heading ? heading.replace(/^#\s*/, '').trim() : f.replace('.md', '');
          return { name, file: f, type: 'workflow' };
        });
    }

    // 3. Scripts
    const scriptsDir = path.join(BASE_DIR, 'scripts');
    if (fs.existsSync(scriptsDir)) {
      result.scripts = fs.readdirSync(scriptsDir)
        .filter(f => f.endsWith('.js') || f.endsWith('.sh'))
        .map(f => {
          const filePath = path.join(scriptsDir, f);
          const stat = fs.statSync(filePath);
          const content = fs.readFileSync(filePath, 'utf8');
          const commentLine = content.split('\n').find(l => l.match(/^(\/\/|#)\s*.+/));
          const description = commentLine ? commentLine.replace(/^(\/\/|#)\s*/, '').trim() : '';
          return { name: f, description, size: stat.size, type: 'script' };
        });
    }

    // 4. Installed skills (OpenClaw)
    const skillsDir = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills');
    if (fs.existsSync(skillsDir)) {
      result.installed = fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => {
          const skillMd = path.join(skillsDir, d.name, 'SKILL.md');
          let description = '';
          if (fs.existsSync(skillMd)) {
            const lines = fs.readFileSync(skillMd, 'utf8').split('\n');
            const descLine = lines.find((l, i) => i > 0 && l.trim() && !l.startsWith('#') && !l.startsWith('-') && !l.startsWith('---'));
            if (descLine) description = descLine.trim().slice(0, 150);
          }
          return { name: d.name, description, type: 'installed-skill' };
        });
    }

    // 5. Skill proposals
    const queuePath = path.join(BASE_DIR, 'knowledge', 'skill-queue.json');
    if (fs.existsSync(queuePath)) {
      const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
      result.proposals = queue.proposals || [];
    }

    // 6. API Routes (from Express app)
    if (_app && _app._router) {
      _app._router.stack.forEach(layer => {
        if (layer.route) {
          const methods = Object.keys(layer.route.methods).map(m => m.toUpperCase());
          result.routes.push({ method: methods.join(', '), path: layer.route.path });
        }
        // Also check mounted routers
        if (layer.name === 'router' && layer.handle && layer.handle.stack) {
          layer.handle.stack.forEach(sub => {
            if (sub.route) {
              const methods = Object.keys(sub.route.methods).map(m => m.toUpperCase());
              result.routes.push({ method: methods.join(', '), path: sub.route.path });
            }
          });
        }
      });
    }

    res.json(result);
  } catch (error) { res.status(500).json({ error: error.message }); }
});

// GET /api/self-improve
router.get('/api/self-improve', (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const insightsFile = path.join(BASE_DIR, 'knowledge', `${today}-insights.md`);
    const gapsFile = path.join(BASE_DIR, 'knowledge', `${today}-gaps.json`);

    const result = { lastRun: lastSelfImproveDate, today };

    if (fs.existsSync(gapsFile)) {
      result.gaps = JSON.parse(fs.readFileSync(gapsFile, 'utf8'));
    }
    if (fs.existsSync(insightsFile)) {
      result.insights = fs.readFileSync(insightsFile, 'utf8');
    }

    // List installed skills
    const skillsDir = path.join(process.env.HOME || process.env.USERPROFILE, '.openclaw', 'skills');
    if (fs.existsSync(skillsDir)) {
      result.skills = fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);
    }

    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/self-improve/run
router.post('/api/self-improve/run', requireDashboardAdmin, express.json(), async (req, res) => {
  try {
    lastSelfImproveDate = null; // Reset so it runs
    if (runSelfImprovement) {
      await runSelfImprovement();
    }
    res.json({ ran: true, date: lastSelfImproveDate });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
module.exports.init = init;
