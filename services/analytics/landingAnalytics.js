const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('../pipeline/pipelineState');

/**
 * Read telemetry events from the feedback store for a given slug.
 */
function loadTelemetryEvents(slug) {
  const feedbackDir = path.join(BASE_DIR, '.feedbackDb', slug);
  if (!fs.existsSync(feedbackDir)) return [];

  const events = [];
  try {
    const files = fs.readdirSync(feedbackDir).filter(f => f.endsWith('.json'));
    for (const file of files) {
      try {
        const entry = JSON.parse(fs.readFileSync(path.join(feedbackDir, file), 'utf8'));
        if (entry.type === 'telemetry' && Array.isArray(entry.events)) {
          events.push(...entry.events.map(e => ({ ...e, sessionId: entry.sessionId })));
        }
      } catch (e) { /* skip corrupt files */ }
    }
  } catch (e) { /* ignore */ }
  return events;
}

/**
 * Aggregate landing page analytics from telemetry events and pipeline state.
 */
function aggregateLandingAnalytics(slug, date) {
  const events = loadTelemetryEvents(slug);
  const state = loadPipelineState();
  const dayState = state[date] || {};
  const monitor = dayState.monitor || {};

  // Unique sessions
  const sessions = new Set(events.map(e => e.sessionId).filter(Boolean));
  const uniqueVisitors = sessions.size || monitor.uniquePageViews || 0;
  const totalPageviews = monitor.pageViews || events.filter(e => e.event === 'pageview').length;

  // Scroll depth distribution
  const depthEvents = events.filter(e => e.event === 'scroll_depth');
  const depthCounts = { 25: 0, 50: 0, 75: 0, 100: 0 };
  for (const e of depthEvents) {
    if (depthCounts[e.depth] !== undefined) depthCounts[e.depth]++;
  }

  // Section views
  const sectionViews = {};
  events.filter(e => e.event === 'section_view').forEach(e => {
    sectionViews[e.section] = (sectionViews[e.section] || 0) + 1;
  });

  // Section dwell times
  const sectionDwells = {};
  events.filter(e => e.event === 'section_dwell').forEach(e => {
    if (!sectionDwells[e.section]) sectionDwells[e.section] = [];
    sectionDwells[e.section].push(e.dwell);
  });
  const avgDwells = {};
  for (const [section, dwells] of Object.entries(sectionDwells)) {
    avgDwells[section] = Math.round(dwells.reduce((s, d) => s + d, 0) / dwells.length);
  }

  // CTA click rates
  const ctaClicks = events.filter(e => e.event === 'cta_click');
  const ctaByElement = {};
  for (const e of ctaClicks) {
    const key = e.element || e.label || 'unknown';
    ctaByElement[key] = (ctaByElement[key] || 0) + 1;
  }

  // Form funnel
  const formFocus = events.filter(e => e.event === 'form_focus').length;
  const formSubmit = events.filter(e => e.event === 'form_submit').length;
  const waitlistSection = sectionViews['waitlist'] || 0;

  // Session durations
  const sessionEnds = events.filter(e => e.event === 'session_end');
  const durations = sessionEnds.map(e => e.duration).filter(d => d > 0);
  const avgDuration = durations.length > 0 ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : 0;

  // Scroll depth average
  const scrollDepths = sessionEnds.map(e => e.maxScrollDepth).filter(d => d > 0);
  const avgScrollDepth = scrollDepths.length > 0 ? Math.round(scrollDepths.reduce((s, d) => s + d, 0) / scrollDepths.length) : 0;

  // Signups
  const signups = monitor.signups || 0;
  const conversionRate = totalPageviews > 0 ? signups / totalPageviews : 0;

  // Bounce rate (sessions with only pageview event, no scroll/click)
  const sessionEventCounts = {};
  for (const e of events) {
    if (e.sessionId) {
      sessionEventCounts[e.sessionId] = (sessionEventCounts[e.sessionId] || 0) + 1;
    }
  }
  const bouncedSessions = Object.values(sessionEventCounts).filter(c => c <= 1).length;
  const bounceRate = sessions.size > 0 ? bouncedSessions / sessions.size : 0;

  // Drop-off section (section with biggest view drop from previous)
  const sectionOrder = ['hero', 'problem', 'features', 'social-proof', 'waitlist'];
  let topDropOff = null;
  let maxDrop = 0;
  for (let i = 1; i < sectionOrder.length; i++) {
    const prev = sectionViews[sectionOrder[i - 1]] || 0;
    const curr = sectionViews[sectionOrder[i]] || 0;
    if (prev > 0) {
      const drop = (prev - curr) / prev;
      if (drop > maxDrop) {
        maxDrop = drop;
        topDropOff = sectionOrder[i];
      }
    }
  }

  return {
    slug,
    date,
    totalPageviews,
    uniqueVisitors,
    signups,
    conversionRate: Math.round(conversionRate * 10000) / 100, // percentage
    bounceRate: Math.round(bounceRate * 100), // percentage
    avgScrollDepth,
    avgDuration: Math.round(avgDuration / 1000), // seconds
    scrollDepthDistribution: depthCounts,
    sectionViews,
    sectionAvgDwells: avgDwells,
    ctaClicks: ctaByElement,
    formFunnel: {
      viewedForm: waitlistSection,
      focusedInput: formFocus,
      submitted: formSubmit
    },
    topDropOffSection: topDropOff,
    topDropOffRate: Math.round(maxDrop * 100)
  };
}

module.exports = { aggregateLandingAnalytics, loadTelemetryEvents };
