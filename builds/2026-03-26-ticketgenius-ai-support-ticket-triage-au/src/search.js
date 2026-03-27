const dbModule = require('./db');

/**
 * Calculate cosine similarity between two vectors
 * @param {Array<number>} vecA
 * @param {Array<number>} vecB
 * @returns {number} - Similarity score (0-1)
 */
function cosineSimilarity(vecA, vecB) {
  if (vecA.length !== vecB.length) {
    throw new Error('Vectors must be same length');
  }

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;

  return dotProduct / denominator;
}

/**
 * Search knowledge base for relevant chunks
 * @param {Array<number>} queryEmbedding - Query vector
 * @param {number} topK - Number of results to return
 * @param {number} threshold - Minimum similarity score (0-1)
 * @returns {Array<Object>} - Sorted results with similarity scores
 */
function searchKnowledgeBase(queryEmbedding, topK = 5, threshold = 0.7) {
  const { statements } = dbModule;
  
  // Get all chunks from database
  const chunks = statements.getAllChunks.all();

  if (chunks.length === 0) {
    return [];
  }

  // Calculate similarity for each chunk
  const results = chunks.map(chunk => {
    const chunkEmbedding = JSON.parse(chunk.embedding);
    const similarity = cosineSimilarity(queryEmbedding, chunkEmbedding);

    return {
      id: chunk.id,
      docName: chunk.doc_name,
      chunkText: chunk.chunk_text,
      similarity
    };
  });

  // Filter by threshold and sort by similarity (descending)
  const filtered = results
    .filter(r => r.similarity >= threshold)
    .sort((a, b) => b.similarity - a.similarity);

  // Return top K results
  return filtered.slice(0, topK);
}

module.exports = {
  cosineSimilarity,
  searchKnowledgeBase
};
