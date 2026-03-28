const path = require('path');
const fs = require('fs');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');
const { readJsonSafe, ensureDir, writeJson } = require('../../shared/fsUtils');
const { publishGrowthDraftSet } = require('../pipeline/social');

const DRAFTS_DIR = process.env.MAMBA_GROWTH_DRAFTS_DIR || path.join(BASE_DIR, 'automation', 'growth-drafts');
const CONFIG_PATH = process.env.MAMBA_GROWTH_CONFIG_FILE || path.join(CONFIG_DIR, 'growth-config.json');

function loadGrowthExecutionConfig() {
  const config = readJsonSafe(CONFIG_PATH, {});
  return {
    mode: process.env.MAMBA_GROWTH_MODE || config.mode || 'brief_only',
    autopublishEnabled: process.env.MAMBA_ENABLE_GROWTH_PUBLISH === '1' || config.autopublishEnabled === true
  };
}

function sanitizeName(value) {
  return String(value || 'growth')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function buildDraftContent(action) {
  const hooks = action.suggestedHooks || [];
  const angles = action.suggestedAngles || [];
  const topChannel = action.topChannel;
  const lines = [
    `# Growth Draft`,
    ``,
    `Product: ${action.productName || action.slug || 'Unknown'}`,
    `Action: ${String(action.action || 'test').replace(/_/g, ' ')}`,
    `Recommendation: ${action.recommendation || ''}`,
    ``
  ];

  if (topChannel) {
    lines.push(`Top channel: ${topChannel.platform} ${topChannel.contentType}`);
    lines.push(`Channel score: ${topChannel.score} | Conversion: ${topChannel.conversionRate}% | Engagement: ${topChannel.engagementRate}%`);
    lines.push('');
  }

  if (hooks.length) {
    lines.push('Suggested hooks:');
    hooks.forEach((hook) => lines.push(`- ${hook}`));
    lines.push('');
  }

  if (angles.length) {
    lines.push('Suggested angles:');
    angles.forEach((angle) => lines.push(`- ${angle}`));
    lines.push('');
  }

  lines.push('Reasons:');
  (action.reasons || []).forEach((reason) => lines.push(`- ${reason}`));
  lines.push('');
  lines.push('Metrics:');
  Object.entries(action.metrics || {}).forEach(([key, value]) => lines.push(`- ${key}: ${value}`));
  lines.push('');
  lines.push('Suggested next move:');
  if (action.action === 'scale') {
    lines.push('- Prepare the next batch on the winning channel using the strongest hook.');
  } else if (action.action === 'fix_funnel_first') {
    lines.push('- Improve landing or activation flow before pushing more traffic.');
  } else if (action.action === 'seed') {
    lines.push('- Create a small first batch for 1-2 channels and measure baseline traction.');
  } else {
    lines.push('- Draft one control message and one challenger message to test.');
  }

  return lines.join('\n');
}

function buildPlatformDrafts(action) {
  const hooks = action.suggestedHooks || [];
  const angles = action.suggestedAngles || [];
  const topChannel = action.topChannel || {};
  const product = action.productName || action.slug || 'this product';
  const primaryHook = hooks[0] || `The strongest reason to try ${product} right now`;
  const secondaryHook = hooks[1] || `What makes ${product} different from the usual workaround`;
  const primaryAngle = angles[0] || 'problem-focused';
  const secondaryAngle = angles[1] || 'results-focused';

  const twitter = [
    `## Growth Draft Thread`,
    ``,
    `1. ${primaryHook}`,
    ``,
    `2. Most teams do not need more noise. They need a faster path from the problem to the first useful outcome. ${product} is being positioned around that.`,
    ``,
    `3. Angle to emphasize: ${primaryAngle}.`,
    ``,
    `4. Follow-up hook: ${secondaryHook}`,
    ``,
    `5. CTA: ${action.recommendation || `Try ${product} and see if the workflow clicks for you.`}`
  ].join('\n');

  const reddit = [
    `## Growth Draft Reddit Post`,
    ``,
    `Title: ${primaryHook}`,
    ``,
    `I am looking at ${product} through a ${primaryAngle} lens.`,
    ``,
    `The signal so far suggests the audience responds best when the message leads with the real pain, then shows a direct path to value instead of generic hype.`,
    ``,
    `What I would test next:`,
    `- ${primaryHook}`,
    `- ${secondaryHook}`,
    `- clearer explanation of why the workflow is faster or less painful`,
    ``,
    `CTA: ${action.recommendation || `If this sounds useful, I would love feedback on whether ${product} solves the right problem.`}`
  ].join('\n');

  const linkedin = [
    `## Growth Draft LinkedIn Post`,
    ``,
    `${primaryHook}`,
    ``,
    `The current distribution data says the best message for ${product} is not broad excitement. It is clarity.`,
    ``,
    `People respond when the post explains:`,
    `- the specific friction`,
    `- the workflow improvement`,
    `- the first result they can expect`,
    ``,
    `Message angle to test next: ${secondaryAngle}.`,
    ``,
    `${action.recommendation || `The next step is to keep the story tight and make the path to value obvious.`}`
  ].join('\n');

  return {
    preferredPlatform: topChannel.platform || null,
    twitter,
    reddit,
    linkedin
  };
}

async function executeGrowthTask(task) {
  const config = loadGrowthExecutionConfig();
  const action = task.action || {};

  if (config.mode === 'brief_only') {
    return {
      mode: 'brief_only',
      executed: false,
      summary: 'Prepared a growth brief only; no content drafting or publishing performed.',
      nextStep: 'Review the brief and queue a draft or publish mode when ready.'
    };
  }

  if (config.mode === 'draft_content') {
    ensureDir(DRAFTS_DIR);
    const draftContent = buildDraftContent(action);
    const draftSet = buildPlatformDrafts(action);
    const baseName = sanitizeName(task.id);
    const outputPath = path.join(DRAFTS_DIR, `${baseName}.md`);
    const platformPath = path.join(DRAFTS_DIR, `${baseName}.platforms.md`);
    writeJson(path.join(DRAFTS_DIR, `${baseName}.meta.json`), {
      id: task.id,
      createdAt: new Date().toISOString(),
      mode: 'draft_content',
      slug: action.slug || null,
      productName: action.productName || null,
      preferredPlatform: draftSet.preferredPlatform
    });
    fs.writeFileSync(outputPath, draftContent, 'utf8');
    fs.writeFileSync(platformPath, [
      draftSet.preferredPlatform ? `Preferred platform: ${draftSet.preferredPlatform}` : 'Preferred platform: none selected',
      '',
      draftSet.twitter,
      '',
      '---',
      '',
      draftSet.reddit,
      '',
      '---',
      '',
      draftSet.linkedin
    ].join('\n'), 'utf8');
    return {
      mode: 'draft_content',
      executed: true,
      outputPath,
      platformPath,
      summary: 'Prepared platform-ready growth draft files based on the recommended channel, hooks, and angles.',
      nextStep: 'Review the platform draft file, choose the best variant, and then decide whether to publish or revise.'
    };
  }

  if (config.mode === 'publish_if_enabled') {
    if (!config.autopublishEnabled) {
      return {
        mode: 'publish_if_enabled',
        executed: false,
        summary: 'Publish mode requested, but autopublish is disabled in growth config.',
        nextStep: 'Enable autopublish explicitly or use draft mode.'
      };
    }
    ensureDir(DRAFTS_DIR);
    const draftSet = buildPlatformDrafts(action);
    const baseName = sanitizeName(task.id);
    const metaPath = path.join(DRAFTS_DIR, `${baseName}.meta.json`);
    writeJson(metaPath, {
      id: task.id,
      createdAt: new Date().toISOString(),
      mode: 'publish_if_enabled',
      slug: action.slug || null,
      productName: action.productName || null,
      preferredPlatform: draftSet.preferredPlatform
    });

    const publishResult = await publishGrowthDraftSet({
      slug: action.slug || null,
      productName: action.productName || null,
      landingUrl: action.landingUrl || null,
      draftSet,
      sectionId: `growth-${baseName}`
    });

    return {
      mode: 'publish_if_enabled',
      executed: !!publishResult.published,
      publishResult,
      metaPath,
      summary: publishResult.published
        ? 'Published the queued growth draft through the existing social posting pipeline.'
        : `Publish mode ran but did not post live (${publishResult.reason || 'unknown reason'}).`,
      nextStep: publishResult.published
        ? 'Monitor engagement and conversion from the published growth post.'
        : 'Review the publish result, platform availability, and social config before retrying.'
    };
  }

  return {
    mode: config.mode,
    executed: false,
    summary: `Unknown growth mode "${config.mode}".`,
    nextStep: 'Set growth mode to brief_only, draft_content, or publish_if_enabled.'
  };
}

module.exports = {
  loadGrowthExecutionConfig,
  executeGrowthTask
};
