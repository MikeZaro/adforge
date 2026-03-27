const pdfParse = require('pdf-parse');

/**
 * Extract text from PDF buffer
 * @param {Buffer} buffer - PDF file buffer
 * @returns {Promise<string>} - Extracted text
 */
async function extractTextFromPDF(buffer) {
  try {
    const data = await pdfParse(buffer);
    return data.text;
  } catch (error) {
    throw new Error(`PDF parsing failed: ${error.message}`);
  }
}

/**
 * Split text into chunks with overlap
 * @param {string} text - Full text to chunk
 * @param {number} maxTokens - Maximum tokens per chunk (approx 4 chars = 1 token)
 * @param {number} overlapTokens - Overlap between chunks
 * @returns {Array<string>} - Array of text chunks
 */
function chunkText(text, maxTokens = 500, overlapTokens = 50) {
  const maxChars = maxTokens * 4; // Rough approximation
  const overlapChars = overlapTokens * 4;
  
  // Clean text: normalize whitespace, remove excessive newlines
  const cleanText = text
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleanText.length === 0) {
    return [];
  }

  if (cleanText.length <= maxChars) {
    return [cleanText];
  }

  const chunks = [];
  let start = 0;

  while (start < cleanText.length) {
    let end = start + maxChars;

    // If not at the end, try to break at sentence or paragraph boundary
    if (end < cleanText.length) {
      // Look for sentence end (. ! ?) followed by space or newline
      const sentenceEnd = cleanText.slice(start, end).lastIndexOf('. ');
      const paragraphEnd = cleanText.slice(start, end).lastIndexOf('\n\n');
      
      if (paragraphEnd > start + maxChars / 2) {
        end = start + paragraphEnd + 2; // Include the newlines
      } else if (sentenceEnd > start + maxChars / 2) {
        end = start + sentenceEnd + 2; // Include the period and space
      }
    }

    chunks.push(cleanText.slice(start, end).trim());

    // Move start forward with overlap
    start = end - overlapChars;
    if (start < 0) start = end;
  }

  return chunks;
}

/**
 * Determine file type from filename
 * @param {string} filename
 * @returns {string} - 'pdf', 'txt', or 'md'
 */
function getFileType(filename) {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'txt') return 'txt';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return 'txt'; // Default to text
}

module.exports = {
  extractTextFromPDF,
  chunkText,
  getFileType
};
