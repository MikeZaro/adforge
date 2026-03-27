const fs = require('fs');
const { slugify } = require('./slug');

function parseTopPainPoint(filePath) {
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

module.exports = { parseTopPainPoint, extractSection };
