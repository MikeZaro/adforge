const fs = require('fs');
const path = require('path');
const { BASE_DIR } = require('../../shared/config');
const { loadPipelineState } = require('./pipelineState');
const { loadEngagementData } = require('./engagementTracker');

/**
 * Analyze posting times vs engagement across all products.
 * Groups by platform + hour-of-day + day-of-week.
 */
function analyzePostingTimes() {
  const state = loadPipelineState();
  const timeSlots = {}; // key: "platform:dayOfWeek:hour" -> { totalEngRate, count }

  for (const [date, dayState] of Object.entries(state)) {
    if (!dayState.slug) continue;

    const engagement = loadEngagementData(dayState.slug, date);
    if (!engagement || engagement.length === 0) continue;

    for (const entry of engagement) {
      if (!entry.postedAt || !entry.platform) continue;

      const posted = new Date(entry.postedAt);
      if (isNaN(posted.getTime())) continue;

      const dayOfWeek = posted.toLocaleDateString('en-US', { weekday: 'short' });
      const hour = posted.getHours();
      const key = `${entry.platform}:${dayOfWeek}:${hour}`;

      const m = entry.metrics || {};
      const totalEng = (m.likes || 0) + (m.retweets || 0) + (m.replies || 0) + (m.quotes || 0);
      const impressions = m.impressions || 1;
      const engRate = totalEng / impressions;

      if (!timeSlots[key]) timeSlots[key] = { platform: entry.platform, dayOfWeek, hour, totalEngRate: 0, count: 0, totalImpressions: 0 };
      timeSlots[key].totalEngRate += engRate;
      timeSlots[key].count += 1;
      timeSlots[key].totalImpressions += impressions;
    }
  }

  // Compute average engagement rate per slot
  const analyzed = Object.values(timeSlots)
    .map(slot => ({
      ...slot,
      avgEngRate: slot.count > 0 ? slot.totalEngRate / slot.count : 0,
      avgImpressions: slot.count > 0 ? slot.totalImpressions / slot.count : 0
    }))
    .filter(slot => slot.count >= 2); // Need at least 2 data points

  return analyzed;
}

/**
 * Get optimal posting times for a given platform.
 */
function getOptimalTimes(platform) {
  const analyzed = analyzePostingTimes();
  return analyzed
    .filter(slot => slot.platform === platform)
    .sort((a, b) => b.avgEngRate - a.avgEngRate)
    .slice(0, 5)
    .map(slot => ({
      dayOfWeek: slot.dayOfWeek,
      hour: slot.hour,
      avgEngRate: slot.avgEngRate,
      avgImpressions: slot.avgImpressions,
      dataPoints: slot.count
    }));
}

/**
 * Format timing data as text for injection into content agent prompts.
 */
function getTimingIntelligence() {
  const analyzed = analyzePostingTimes();
  if (analyzed.length === 0) return '';

  const platforms = [...new Set(analyzed.map(a => a.platform))];
  const lines = ['OPTIMAL POSTING WINDOWS (from engagement data):'];

  for (const platform of platforms) {
    const best = analyzed
      .filter(a => a.platform === platform)
      .sort((a, b) => b.avgEngRate - a.avgEngRate)
      .slice(0, 3);

    if (best.length === 0) continue;

    const windows = best.map(slot => {
      const hourStr = `${slot.hour}:00-${slot.hour + 1}:00`;
      return `${slot.dayOfWeek} ${hourStr} (${(slot.avgEngRate * 100).toFixed(1)}% eng, ${slot.count} data points)`;
    }).join(', ');

    lines.push(`- ${platform}: ${windows}`);
  }

  return lines.length > 1 ? lines.join('\n') : '';
}

module.exports = { analyzePostingTimes, getOptimalTimes, getTimingIntelligence };
