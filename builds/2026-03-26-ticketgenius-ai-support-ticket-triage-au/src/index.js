require('dotenv').config();
const express = require('express');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

// Import modules
const dbModule = require('./db');
const { extractTextFromPDF, chunkText, getFileType } = require('./utils');
const embeddingsModule = require('./embeddings');
const { searchKnowledgeBase } = require('./search');
const generateModule = require('./generate');

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize OpenAI clients
const apiKey = process.env.OPENAI_API_KEY || 'your-api-key-here';
embeddingsModule.initializeOpenAI(apiKey);
generateModule.initializeOpenAI(apiKey);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.pdf', '.txt', '.md'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only PDF, TXT, and MD files allowed.'));
    }
  }
});

// Routes

/**
 * POST /api/upload
 * Upload knowledge base documents
 */
app.post('/api/upload', upload.array('files', 10), async (req, res) => {
  try {
    const { statements } = dbModule;
    const { text: pastedText } = req.body;
    const files = req.files || [];

    if (files.length === 0 && !pastedText) {
      return res.status(400).json({ 
        success: false, 
        message: 'No files or text provided' 
      });
    }

    let totalChunks = 0;
    let processedFiles = 0;

    // Process uploaded files
    for (const file of files) {
      const fileType = getFileType(file.originalname);
      let text;

      if (fileType === 'pdf') {
        text = await extractTextFromPDF(file.buffer);
      } else {
        text = file.buffer.toString('utf-8');
      }

      // Chunk the text
      const chunks = chunkText(text);

      // Generate embeddings for all chunks
      const embeddings = await embeddingsModule.generateEmbeddings(chunks);

      // Store chunks with embeddings
      for (let i = 0; i < chunks.length; i++) {
        statements.insertChunk.run(
          file.originalname,
          chunks[i],
          JSON.stringify(embeddings[i])
        );
      }

      totalChunks += chunks.length;
      processedFiles++;
    }

    // Process pasted text if provided
    if (pastedText && pastedText.trim()) {
      const chunks = chunkText(pastedText);
      const embeddings = await embeddingsModule.generateEmbeddings(chunks);

      for (let i = 0; i < chunks.length; i++) {
        statements.insertChunk.run(
          'pasted-text',
          chunks[i],
          JSON.stringify(embeddings[i])
        );
      }

      totalChunks += chunks.length;
      processedFiles++;
    }

    res.json({
      success: true,
      filesProcessed: processedFiles,
      chunksCreated: totalChunks,
      message: `${processedFiles} document${processedFiles !== 1 ? 's' : ''} indexed successfully`
    });

  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * POST /api/generate
 * Generate AI response for a ticket
 */
app.post('/api/generate', async (req, res) => {
  try {
    const { statements } = dbModule;
    const { ticketText, tone = 'professional' } = req.body;

    if (!ticketText || !ticketText.trim()) {
      return res.status(400).json({ 
        success: false, 
        message: 'Ticket text is required' 
      });
    }

    // Check if knowledge base exists
    const totalChunks = statements.getTotalChunks.get();
    if (totalChunks.count === 0) {
      return res.status(404).json({
        success: false,
        message: 'No knowledge base found. Please upload documents first.'
      });
    }

    // Generate embedding for ticket
    const ticketEmbedding = await embeddingsModule.generateEmbedding(ticketText);

    // Search for relevant chunks
    const relevantChunks = searchKnowledgeBase(ticketEmbedding, 5, 0.7);

    // Generate response
    const responseText = await generateModule.generateResponse(
      ticketText,
      relevantChunks,
      tone
    );

    // Calculate confidence score
    let confidence = 50; // Default
    if (relevantChunks.length > 0) {
      const avgSimilarity = relevantChunks
        .slice(0, 3)
        .reduce((sum, chunk) => sum + chunk.similarity, 0) / Math.min(3, relevantChunks.length);
      confidence = Math.round(avgSimilarity * 100);
    }

    // Create ticket record
    const ticketId = uuidv4();
    statements.insertTicket.run(ticketId, ticketText, tone);

    // Create response record
    const sources = relevantChunks.map(chunk => ({
      chunk: chunk.chunkText.slice(0, 200) + (chunk.chunkText.length > 200 ? '...' : ''),
      docName: chunk.docName,
      similarity: chunk.similarity
    }));

    statements.insertResponse.run(
      ticketId,
      responseText,
      confidence,
      JSON.stringify(sources)
    );

    res.json({
      success: true,
      response: responseText,
      confidence,
      sources,
      ticketId
    });

  } catch (error) {
    console.error('Generate error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * POST /api/feedback
 * Log feedback on generated response
 */
app.post('/api/feedback', async (req, res) => {
  try {
    const { statements } = dbModule;
    const { ticketId, helpful, comment } = req.body;

    if (!ticketId) {
      return res.status(400).json({ 
        success: false, 
        message: 'Ticket ID is required' 
      });
    }

    const helpfulValue = helpful ? 1 : 0;
    statements.updateFeedback.run(helpfulValue, comment || null, ticketId);

    res.json({ success: true });

  } catch (error) {
    console.error('Feedback error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * GET /api/stats
 * Get usage statistics
 */
app.get('/api/stats', (req, res) => {
  try {
    const { statements } = dbModule;

    const totalTickets = statements.getTotalTickets.get().count;
    const totalDocs = statements.getTotalDocs.get().count;
    const totalChunks = statements.getTotalChunks.get().count;
    const avgConfidenceResult = statements.getAvgConfidence.get();
    const avgConfidence = avgConfidenceResult.avg ? Math.round(avgConfidenceResult.avg) : 0;

    // Estimate time saved (20 min per ticket)
    const minutesSaved = totalTickets * 20;
    const hoursSaved = Math.floor(minutesSaved / 60);
    const estimatedTimeSaved = hoursSaved > 0 
      ? `${hoursSaved} hour${hoursSaved !== 1 ? 's' : ''}`
      : `${minutesSaved} minute${minutesSaved !== 1 ? 's' : ''}`;

    res.json({
      totalTickets,
      avgConfidence,
      totalDocuments: totalDocs,
      totalChunks,
      estimatedTimeSaved
    });

  } catch (error) {
    console.error('Stats error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * GET /api/knowledge
 * List all knowledge base documents
 */
app.get('/api/knowledge', (req, res) => {
  try {
    const { statements } = dbModule;
    const docs = statements.getAllDocs.all();

    const documents = docs.map(doc => ({
      name: doc.doc_name,
      chunks: doc.chunks,
      uploadedAt: doc.uploaded_at
    }));

    res.json({ documents });

  } catch (error) {
    console.error('Knowledge list error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * DELETE /api/knowledge/:name
 * Remove a document from knowledge base
 */
app.delete('/api/knowledge/:name', (req, res) => {
  try {
    const { statements } = dbModule;
    const docName = decodeURIComponent(req.params.name);

    const info = statements.deleteChunksByDoc.run(docName);

    if (info.changes === 0) {
      return res.status(404).json({
        success: false,
        message: 'Document not found'
      });
    }

    res.json({
      success: true,
      message: `Document removed, ${info.changes} chunk${info.changes !== 1 ? 's' : ''} deleted`
    });

  } catch (error) {
    console.error('Delete error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

/**
 * GET /api/recent-tickets
 * Get recent tickets for stats page
 */
app.get('/api/recent-tickets', (req, res) => {
  try {
    const { statements } = dbModule;
    const tickets = statements.getRecentTickets.all();

    res.json({ tickets });

  } catch (error) {
    console.error('Recent tickets error:', error);
    res.status(500).json({ 
      success: false, 
      message: error.message 
    });
  }
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ 
    success: false, 
    message: err.message || 'Internal server error' 
  });
});

// Initialize database and start server
async function startServer() {
  try {
    await dbModule.initializeSchema();
    
    app.listen(PORT, () => {
      console.log(`\n🎫 TicketGenius running at http://localhost:${PORT}`);
      console.log(`📚 Knowledge base: Initialized`);
      console.log(`🔑 OpenAI API: ${apiKey === 'your-api-key-here' ? 'MOCK MODE' : 'ACTIVE'}\n`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
