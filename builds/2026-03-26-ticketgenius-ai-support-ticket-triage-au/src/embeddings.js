const OpenAI = require('openai');

let openai;

function initializeOpenAI(apiKey) {
  if (!apiKey || apiKey === 'your-api-key-here') {
    console.warn('⚠️  No valid OpenAI API key found. Running in MOCK mode.');
    openai = null;
  } else {
    openai = new OpenAI({ apiKey });
    console.log('✅ OpenAI client initialized');
  }
}

/**
 * Generate embedding vector for text
 * @param {string} text - Text to embed
 * @returns {Promise<Array<number>>} - Embedding vector
 */
async function generateEmbedding(text) {
  if (!openai) {
    // Mock mode: return a random vector for testing
    console.log('🔧 MOCK: Generating fake embedding');
    return Array(1536).fill(0).map(() => Math.random() - 0.5);
  }

  try {
    const response = await openai.embeddings.create({
      model: 'text-embedding-3-small',
      input: text
    });

    return response.data[0].embedding;
  } catch (error) {
    throw new Error(`Embedding generation failed: ${error.message}`);
  }
}

/**
 * Generate embeddings for multiple texts
 * @param {Array<string>} texts - Array of texts
 * @returns {Promise<Array<Array<number>>>} - Array of embedding vectors
 */
async function generateEmbeddings(texts) {
  if (!openai) {
    console.log(`🔧 MOCK: Generating ${texts.length} fake embeddings`);
    return texts.map(() => Array(1536).fill(0).map(() => Math.random() - 0.5));
  }

  try {
    const response = await openai.embeddings.create({
      model: 'text-embedding-3-small',
      input: texts
    });

    return response.data.map(item => item.embedding);
  } catch (error) {
    throw new Error(`Batch embedding generation failed: ${error.message}`);
  }
}

module.exports = {
  initializeOpenAI,
  generateEmbedding,
  generateEmbeddings
};
