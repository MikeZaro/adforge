const fs = require('fs');
const path = require('path');

const { BASE_DIR } = require('../../shared/config');
const { parseResearchBrief } = require('../../shared/parseUtils');

function buildResearchDirectives() {
  const learningsPath = path.join(BASE_DIR, '.learnings', 'LEARNINGS.md');
  if (!fs.existsSync(learningsPath)) return '';

  try {
    const content = fs.readFileSync(learningsPath, 'utf8');
    const blocks = content.split(/\n---\n/);
    const directives = [];

    for (const block of blocks) {
      if (!block.includes('**Area**: research')) continue;
      if (block.includes('**Status**: wont_fix')) continue;

      const summaryMatch = block.match(/### Summary\n(.+)/);
      const actionMatch = block.match(/### Suggested Action\n([\s\S]*?)(?=\n### |$)/);
      const recurrenceMatch = block.match(/Recurrence-Count:\s*(\d+)/);

      if (summaryMatch && actionMatch) {
        directives.push({
          summary: summaryMatch[1].trim(),
          action: actionMatch[1].trim().split('\n').filter((line) => line.trim()).slice(0, 3).join(' '),
          weight: parseInt(recurrenceMatch ? recurrenceMatch[1] : '1', 10)
        });
      }
    }

    if (directives.length === 0) return '';
    directives.sort((a, b) => b.weight - a.weight);

    return `RESEARCH DIRECTIVES (validated from past learnings - follow these):
${directives.slice(0, 6).map((directive, index) => `${index + 1}. ${directive.summary} -> ${directive.action}`).join('\n')}`;
  } catch (e) {
    console.error('[research] Failed to build directives:', e.message);
    return '';
  }
}

function buildExclusionList() {
  const researchDir = path.join(BASE_DIR, 'research');
  if (!fs.existsSync(researchDir)) return '';

  try {
    const files = fs.readdirSync(researchDir).filter((file) => file.endsWith('-pain-points.md'));
    const excluded = [];

    for (const file of files) {
      const brief = parseResearchBrief(path.join(researchDir, file));
      if (!brief) continue;
      for (const painPoint of brief.painPoints) {
        excluded.push(`${painPoint.productName} (${file.replace('-pain-points.md', '')})`);
      }
    }

    if (excluded.length === 0) return '';
    return `ALREADY RESEARCHED - DO NOT DUPLICATE:\n${excluded.map((entry) => `- ${entry}`).join('\n')}`;
  } catch (e) {
    console.error('[research] Failed to build exclusion list:', e.message);
    return '';
  }
}

function buildResearchFeedback() {
  try {
    const { loadPipelineState } = require('./pipelineState');
    const state = loadPipelineState();
    const feedback = [];

    for (const [date, dayState] of Object.entries(state)) {
      if (!dayState.topProduct) continue;
      const outcome = dayState.outcomes || {};
      const score = dayState.topScore;

      if (outcome.demandValidated === true) {
        feedback.push(`OK ${dayState.topProduct} (score ${score}) - demand validated (${outcome.signupCount || 0} signups)`);
      } else if (outcome.demandValidated === false) {
        feedback.push(`X ${dayState.topProduct} (score ${score}) - demand NOT validated: ${outcome.failureReason || 'low signups'}`);
      } else if (dayState.monitor && dayState.monitor.status === 'gate_passed') {
        feedback.push(`OK ${dayState.topProduct} (score ${score}) - gate passed`);
      } else if (dayState.skipped) {
        feedback.push(`SKIP ${dayState.topProduct} (score ${score}) - skipped: ${dayState.skipReason || 'unknown'}`);
      }
    }

    if (feedback.length === 0) return '';
    return `PRODUCT OUTCOME DATA (learn from past results):\n${feedback.join('\n')}`;
  } catch (e) {
    return '';
  }
}

function classifySource(url) {
  if (!url) return 'unknown';
  if (url.includes('reddit.com')) return 'reddit';
  if (url.includes('twitter.com') || url.includes('x.com')) return 'twitter';
  if (url.includes('producthunt.com')) return 'producthunt';
  if (url.includes('indiehackers.com')) return 'indiehackers';
  if (url.includes('linkedin.com')) return 'linkedin';
  return 'web';
}

function validateResearchQuality(brief) {
  const issues = [];

  if (brief.painPoints.length < 3) {
    issues.push({ severity: 'critical', msg: `Only ${brief.painPoints.length} pain points parsed (need at least 3)` });
  }

  for (const painPoint of brief.painPoints) {
    if (painPoint.evidence.length < 2) {
      issues.push({ severity: 'warning', msg: `${painPoint.productName}: only ${painPoint.evidence.length} evidence source(s) (need 2+)` });
    }
    if (!painPoint.market.sizeEstimate) {
      issues.push({ severity: 'warning', msg: `${painPoint.productName}: missing market size estimate` });
    }
    if (painPoint.scores.composite < 5) {
      issues.push({ severity: 'warning', msg: `${painPoint.productName}: very low score ${painPoint.scores.composite}` });
    }
  }

  const allSources = brief.painPoints.flatMap((painPoint) => painPoint.evidence.map((evidence) => classifySource(evidence.url)));
  const platforms = new Set(allSources);
  if (platforms.size < 2 && allSources.length > 2) {
    issues.push({ severity: 'warning', msg: `All evidence from single platform (${[...platforms].join(', ')})` });
  }

  const industries = new Set(brief.industryDiversity.map((entry) => entry.industry));
  if (industries.size > 0 && industries.size < 3) {
    issues.push({ severity: 'warning', msg: `Only ${industries.size} industries represented (need 3+)` });
  }

  const hasCritical = issues.some((issue) => issue.severity === 'critical');
  return { valid: !hasCritical, issues };
}

module.exports = {
  buildExclusionList,
  buildResearchDirectives,
  buildResearchFeedback,
  classifySource,
  validateResearchQuality
};
