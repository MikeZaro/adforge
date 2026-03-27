const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../pipeline/pipelineState');

function readFileSafe(filePath, maxChars) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return maxChars ? content.slice(0, maxChars) : content;
  } catch (e) {
    return null;
  }
}

function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findProductDay(state, slug) {
  const entries = Object.entries(state).sort((a, b) => b[0].localeCompare(a[0]));
  if (slug) {
    const found = entries.find(([, day]) => day.slug === slug || (day.spec && day.spec.slug === slug));
    if (found) return { date: found[0], day: found[1] };
  }

  const deployed = entries.find(([, day]) => day.deploy && day.deploy.status === 'complete');
  if (deployed) return { date: deployed[0], day: deployed[1] };
  if (entries[0]) return { date: entries[0][0], day: entries[0][1] };
  return { date: null, day: null };
}

function buildProductContext(date, day) {
  if (!date || !day) return { summary: 'No product context found.', slug: null, name: null, context: '' };

  const slug = day.slug || (day.spec && day.spec.slug) || null;
  const name = day.topProduct || (day.spec && day.spec.productName) || slug || date;
  const productDir = slug ? path.join(BASE_DIR, 'products', `${date}-${slug}`) : null;
  const landingText = productDir ? stripHtml(readFileSafe(path.join(productDir, 'landing', 'index.html'), 6000)) : '';
  const marketingPlan = productDir ? readFileSafe(path.join(productDir, 'MARKETING-PLAN.md'), 5000) : '';
  const contentPlan = productDir ? readFileSafe(path.join(productDir, 'content', 'CONTENT-PLAN.md'), 3000) : '';
  const socialReport = productDir ? readFileSafe(path.join(productDir, 'content', 'SOCIAL-REPORT.md'), 3000) : '';
  const buildDir = slug ? path.join(BASE_DIR, 'builds', `${date}-${slug}`) : null;
  const spec = buildDir ? readFileSafe(path.join(buildDir, 'SPEC.md'), 5000) || readFileSafe(path.join(buildDir, 'README.md'), 5000) : '';
  const debugReport = buildDir ? readFileSafe(path.join(buildDir, 'DEBUG-REPORT.md'), 2500) : '';

  const summary = [
    `Product: ${name}`,
    `Slug: ${slug || 'unknown'}`,
    `Stage: ${day.deploy && day.deploy.status === 'complete' ? 'deployed' : ((day.monitor && day.monitor.status) || 'in progress')}`,
    `Demand score: ${day.monitor && day.monitor.demandScore || 0}`,
    `Qualified leads: ${day.monitor && day.monitor.qualifiedLeads || 0}`,
    `Pilot interests: ${day.monitor && day.monitor.pilotInterests || 0}`,
    `Live URL: ${day.deploy && day.deploy.liveUrl || day.landingPage && day.landingPage.liveUrl || 'none'}`
  ].join('\n');

  const context = [
    summary,
    marketingPlan ? `## Marketing Plan\n${marketingPlan}` : '',
    landingText ? `## Landing Page Copy\n${landingText}` : '',
    contentPlan ? `## Content Plan\n${contentPlan}` : '',
    socialReport ? `## Social Report\n${socialReport}` : '',
    spec ? `## Product Spec / README\n${spec}` : '',
    debugReport ? `## Debug Report\n${debugReport}` : ''
  ].filter(Boolean).join('\n\n');

  return { summary, slug, name, context };
}

function buildCompanySupportContext(slug) {
  const state = loadPipelineState();
  const entries = Object.entries(state).sort((a, b) => b[0].localeCompare(a[0]));
  const overview = entries.slice(0, 5).map(([date, day]) => {
    const productSlug = day.slug || (day.spec && day.spec.slug) || 'unknown';
    const name = day.topProduct || (day.spec && day.spec.productName) || productSlug;
    const stage = day.deploy && day.deploy.status === 'complete'
      ? 'deployed'
      : (day.monitor && day.monitor.status) || 'pending';
    return `- ${date}: ${name} | ${stage} | demand ${day.monitor && day.monitor.demandScore || 0} | qualified ${day.monitor && day.monitor.qualifiedLeads || 0}`;
  }).join('\n');

  const selected = findProductDay(state, slug);
  const product = buildProductContext(selected.date, selected.day);

  return {
    slug: product.slug,
    productName: product.name,
    selectedDate: selected.date,
    companyContext: `Company overview:\n${overview || '- No products yet'}`,
    productContext: product.context
  };
}

module.exports = { buildCompanySupportContext };
