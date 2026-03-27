const fs = require('fs');
const { slugify } = require('./slug');

// ---------------------------------------------------------------------------
// parseResearchBrief — Full structured parse of a pain-points research file
// ---------------------------------------------------------------------------

function parseResearchBrief(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('## Pain Point #1')) return null;

    const brief = {
      executiveSummary: '',
      topRecommendation: '',
      painPoints: [],
      researchMeta: { sourcesSearched: 0, candidatesFound: 0, searchQueries: [], confidence: 'unknown' },
      industryDiversity: []
    };

    // Executive Summary
    const execMatch = content.match(/## Executive Summary\n([\s\S]*?)(?=\n---|\n## Pain Point)/);
    if (execMatch) brief.executiveSummary = execMatch[1].trim();

    // Top Recommendation
    const topRecMatch = content.match(/## Top Recommendation\n([\s\S]*?)(?=\n---|\n## Industry|\n## Learning|$)/);
    if (topRecMatch) brief.topRecommendation = topRecMatch[1].trim();

    // Research Meta
    const metaMatch = content.match(/## Research Meta\n([\s\S]*?)(?=\n## |$)/);
    if (metaMatch) {
      const meta = metaMatch[1];
      const srcMatch = meta.match(/Sources searched:\*\*\s*(\d+)/);
      if (srcMatch) brief.researchMeta.sourcesSearched = parseInt(srcMatch[1]);
      const candMatch = meta.match(/Candidates found:\*\*\s*(\d+)/);
      if (candMatch) brief.researchMeta.candidatesFound = parseInt(candMatch[1]);
      const confMatch = meta.match(/Confidence:\*\*\s*(\w+)/);
      if (confMatch) brief.researchMeta.confidence = confMatch[1].toLowerCase();
      // Search queries
      const queryBlock = meta.match(/Search queries used:\*\*\n([\s\S]*?)(?=\n- \*\*|$)/);
      if (queryBlock) {
        brief.researchMeta.searchQueries = queryBlock[1]
          .split('\n')
          .map(l => l.replace(/^\s*-\s*/, '').trim())
          .filter(Boolean);
      }
    }

    // Parse each pain point (1-5)
    for (let i = 1; i <= 5; i++) {
      const startMarker = `## Pain Point #${i}:`;
      const startIdx = content.indexOf(startMarker);
      if (startIdx === -1) continue;

      const nextMarker = `## Pain Point #${i + 1}:`;
      let endIdx = content.indexOf(nextMarker, startIdx);
      if (endIdx === -1) endIdx = content.indexOf('\n## Research Meta', startIdx);
      if (endIdx === -1) endIdx = content.indexOf('\n## Exclusions', startIdx);
      if (endIdx === -1) endIdx = content.indexOf('\n## Top Recommendation', startIdx);
      if (endIdx === -1) endIdx = content.length;

      const block = content.substring(startIdx, endIdx);
      const pp = parsePainPointBlock(block, i);
      if (pp) brief.painPoints.push(pp);
    }

    // Industry diversity table
    const divMatch = content.match(/## Industry Diversity Check[^\n]*\n\|[\s\S]*?\n((?:\|.*\n)+)/);
    if (divMatch) {
      const rows = divMatch[1].trim().split('\n');
      for (const row of rows) {
        const cells = row.split('|').map(c => c.trim()).filter(Boolean);
        // Skip separator rows (e.g., "---------|----------|--------")
        if (cells.length >= 3 && !cells[0].match(/^-+$/)) {
          brief.industryDiversity.push({ painPoint: cells[0], industry: cells[1], persona: cells[2] });
        }
      }
    }

    return brief;
  } catch (error) {
    console.error('Failed to parse research brief:', error);
    return null;
  }
}

function parsePainPointBlock(block, rank) {
  try {
    // Name + Score
    const headerMatch = block.match(/## Pain Point #\d+:\s*(.+)\n\*\*Score:\s*([\d.]+)\/10\*\*/);
    if (!headerMatch) return null;

    const productName = headerMatch[1].trim();
    const compositeScore = parseFloat(headerMatch[2]);

    // Problem
    const problemMatch = block.match(/### The Problem\n([\s\S]*?)(?=\n### Evidence)/);
    const problem = problemMatch ? problemMatch[1].trim() : '';

    // Evidence
    const evidence = [];
    const evidenceMatch = block.match(/### Evidence\n([\s\S]*?)(?=\n### Market)/);
    if (evidenceMatch) {
      const lines = evidenceMatch[1].trim().split('\n');
      for (const line of lines) {
        const evMatch = line.match(/^-\s*\[([^\]]+)\]\(([^)]+)\)\s*[—–-]\s*(.+)/);
        if (evMatch) {
          evidence.push({ source: evMatch[1].trim(), url: evMatch[2].trim(), quote: evMatch[3].trim() });
        }
      }
    }

    // Market
    const market = { sizeEstimate: '', currentSolutions: '', priceRange: '' };
    const marketMatch = block.match(/### Market\n([\s\S]*?)(?=\n### AI Agent)/);
    if (marketMatch) {
      const m = marketMatch[1];
      const sizeMatch = m.match(/Size estimate:\*\*\s*(.+)/);
      if (sizeMatch) market.sizeEstimate = sizeMatch[1].trim();
      const solMatch = m.match(/Current solutions:\*\*\s*(.+)/);
      if (solMatch) market.currentSolutions = solMatch[1].trim();
      const priceMatch = m.match(/Price range:\*\*\s*(.+)/);
      if (priceMatch) market.priceRange = priceMatch[1].trim();
    }

    // AI Solution
    const aiSolution = { howItWorks: '', automationLevel: '', techNeeded: '' };
    const aiMatch = block.match(/### AI Agent Solution\n([\s\S]*?)(?=\n### Scores)/);
    if (aiMatch) {
      const a = aiMatch[1];
      const howMatch = a.match(/How it works:\*\*\n([\s\S]*?)(?=\n- \*\*Automation|$)/);
      if (howMatch) aiSolution.howItWorks = howMatch[1].trim();
      const autoMatch = a.match(/Automation level:\*\*\s*(.+)/);
      if (autoMatch) aiSolution.automationLevel = autoMatch[1].trim();
      const techMatch = a.match(/Tech needed:\*\*\s*(.+)/);
      if (techMatch) aiSolution.techNeeded = techMatch[1].trim();
    }

    // Individual scores
    const scores = { pain: 0, market: 0, aiFit: 0, buildSpeed: 0, revenue: 0, composite: compositeScore };
    const scoreBlock = block.match(/### Scores\n([\s\S]*?)(?=\n### Recommended)/);
    if (scoreBlock) {
      const s = scoreBlock[1];
      const painMatch = s.match(/Pain intensity\s*\|\s*(\d+)\/10/);
      if (painMatch) scores.pain = parseInt(painMatch[1]);
      const mktMatch = s.match(/Market size\s*\|\s*(\d+)\/10/);
      if (mktMatch) scores.market = parseInt(mktMatch[1]);
      const aiMatch2 = s.match(/AI fit\s*\|\s*(\d+)\/10/);
      if (aiMatch2) scores.aiFit = parseInt(aiMatch2[1]);
      const buildMatch = s.match(/Build speed\s*\|\s*(\d+)\/10/);
      if (buildMatch) scores.buildSpeed = parseInt(buildMatch[1]);
      const revMatch = s.match(/Revenue potential\s*\|\s*(\d+)\/10/);
      if (revMatch) scores.revenue = parseInt(revMatch[1]);
    }

    // Recommended next step
    const nextMatch = block.match(/### Recommended Next Step\n([\s\S]*?)(?=\n---|$)/);
    const recommendedNextStep = nextMatch ? nextMatch[1].trim() : '';

    return {
      rank,
      productName,
      score: compositeScore,
      slug: slugify(productName),
      problem,
      evidence,
      market,
      aiSolution,
      scores,
      recommendedNextStep,
      fullBlock: block
    };
  } catch (error) {
    console.error(`Failed to parse pain point block #${rank}:`, error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// generateProductBrief — Create a structured downstream document from research
// ---------------------------------------------------------------------------

function generateProductBrief(researchBrief, rank = 0) {
  if (!researchBrief || !researchBrief.painPoints.length) return null;

  const primary = researchBrief.painPoints[rank] || researchBrief.painPoints[0];
  const related = researchBrief.painPoints.filter((_, i) => i !== rank).slice(0, 2);

  const evidenceLines = primary.evidence
    .map(e => `- **${e.source}**: "${e.quote}"`)
    .join('\n');

  const relatedLines = related
    .map(pp => `- **${pp.productName}** (${pp.score}/10): ${pp.problem.substring(0, 120)}...`)
    .join('\n');

  const whyAlternativesFail = extractWhyAlternativesFail(primary);

  return `# Product Brief: ${primary.productName}

## Product Identity
- **Name:** ${primary.productName}
- **Score:** ${primary.score}/10
- **Target Persona:** ${getPersona(researchBrief, rank)}
- **Price Range:** ${primary.market.priceRange}
- **One-Liner:** ${researchBrief.executiveSummary.split('.')[0]}.

## Pain Evidence
${primary.problem}

### Source Quotes
${evidenceLines}

### Key Metrics
- Pain Intensity: ${primary.scores.pain}/10
- Evidence Sources: ${primary.evidence.length}
- Confidence: ${researchBrief.researchMeta.confidence}

## Competitive Landscape
- **Current Solutions:** ${primary.market.currentSolutions}
- **Why Alternatives Fail:** ${whyAlternativesFail}
- **Differentiation Angle:** Affordable, focused tool for underserved segment at ${primary.market.priceRange}

## Market Sizing
- **TAM Estimate:** ${primary.market.sizeEstimate}
- **Market Score:** ${primary.scores.market}/10
- **Revenue Potential:** ${primary.scores.revenue}/10

## Technical Feasibility
- **How It Works:** ${primary.aiSolution.howItWorks.split('\n').slice(0, 3).join('; ')}
- **Automation Level:** ${primary.aiSolution.automationLevel}
- **Tech Needed:** ${primary.aiSolution.techNeeded}
- **Build Speed Score:** ${primary.scores.buildSpeed}/10
- **AI Fit Score:** ${primary.scores.aiFit}/10

## Revenue Model
- **Price Range:** ${primary.market.priceRange}
- **Revenue Score:** ${primary.scores.revenue}/10

## Related Opportunities
${relatedLines || 'None parsed.'}

## Recommended Next Step
${primary.recommendedNextStep}

## Top Recommendation
${researchBrief.topRecommendation}
`;
}

function extractWhyAlternativesFail(painPoint) {
  const solutions = painPoint.market.currentSolutions || '';
  // Extract patterns like "too expensive", "enterprise-focused", pricing clues
  const patterns = [];
  if (/\$\$\$|enterprise|expensive/i.test(solutions)) patterns.push('existing tools are enterprise-priced and inaccessible to SMBs');
  if (/limited|emerging|unclear/i.test(solutions)) patterns.push('current tools have limited adoption or unclear value');
  if (/acquired|discontinued/i.test(solutions)) patterns.push('some competitors have been acquired or discontinued');
  if (/manual|diy|most.*use/i.test(solutions)) patterns.push('most users still do this manually');
  if (/focus|only/i.test(solutions)) patterns.push('existing solutions only address part of the problem');
  return patterns.length > 0 ? patterns.join('; ') : 'Current solutions leave significant gaps in the workflow';
}

function getPersona(brief, rank) {
  const ppName = (brief.painPoints[rank] || brief.painPoints[0]).productName;
  const div = brief.industryDiversity.find(d =>
    ppName.includes(d.painPoint) || d.painPoint.includes(ppName)
  );
  return div ? `${div.persona} (${div.industry})` : 'Target professional in this vertical';
}

// ---------------------------------------------------------------------------
// parseTopPainPoint — Original API (delegates to parseResearchBrief)
// ---------------------------------------------------------------------------

function parseTopPainPoint(filePath) {
  const brief = parseResearchBrief(filePath);
  if (!brief || !brief.painPoints.length) {
    // Fallback to direct regex for backwards compatibility
    return parseTopPainPointDirect(filePath);
  }
  const top = brief.painPoints[0];
  return {
    productName: top.productName,
    score: top.score,
    fullBlock: top.fullBlock,
    slug: top.slug
  };
}

function parseTopPainPointDirect(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes('## Pain Point #1')) return null;

    const ppRegex = /## Pain Point #1:\s*(.+)\n\*\*Score:\s*([\d.]+)\/10\*\*/;
    const match = content.match(ppRegex);
    if (!match) return null;

    const productName = match[1].trim();
    const score = parseFloat(match[2]);

    const ppStart = content.indexOf('## Pain Point #1');
    const ppEnd = content.indexOf('## Pain Point #2', ppStart + 1);
    const fullBlock = content.substring(ppStart, ppEnd !== -1 ? ppEnd : content.indexOf('\n## Research Meta', ppStart));

    const slug = slugify(productName);

    return { productName, score, fullBlock, slug };
  } catch (error) {
    console.error('Failed to parse top pain point:', error);
    return null;
  }
}

function extractSection(md, heading) {
  const regex = new RegExp(`##\\s+${heading}[\\s\\S]*?(?=\\n## |$)`, 'i');
  const match = md.match(regex);
  return match ? match[0] : '';
}

module.exports = { parseTopPainPoint, parseResearchBrief, generateProductBrief, extractSection };
