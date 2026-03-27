const OpenAI = require('openai');

let openai;

function initializeOpenAI(apiKey) {
  if (!apiKey || apiKey === 'your-api-key-here') {
    console.warn('⚠️  No valid OpenAI API key found. Running in MOCK mode.');
    openai = null;
  } else {
    openai = new OpenAI({ apiKey });
    console.log('✅ OpenAI GPT client initialized');
  }
}

/**
 * Generate a support response using GPT-4
 * @param {string} ticketText - The support ticket text
 * @param {Array<Object>} contextChunks - Relevant knowledge base chunks
 * @param {string} tone - Response tone (professional/friendly/technical)
 * @returns {Promise<string>} - Generated response
 */
async function generateResponse(ticketText, contextChunks, tone = 'professional') {
  if (!openai) {
    // Mock mode: return a sample response
    console.log('🔧 MOCK: Generating fake response');
    return getMockResponse(ticketText, tone);
  }

  // Build context from chunks
  const context = contextChunks.length > 0
    ? contextChunks.map((chunk, i) => `[Source ${i + 1}]: ${chunk.chunkText}`).join('\n\n')
    : 'No relevant context found in knowledge base.';

  // Tone instructions
  const toneInstructions = {
    professional: 'Use a professional, courteous tone. Be clear and concise.',
    friendly: 'Use a warm, friendly tone. Be conversational but still helpful.',
    technical: 'Use precise technical language. Include specific details and technical terms.'
  };

  const prompt = `You are a helpful customer support agent. Use the context below from the company's knowledge base to draft a response to this support ticket.

Context from knowledge base:
${context}

Support Ticket:
${ticketText}

Tone: ${toneInstructions[tone] || toneInstructions.professional}

Draft a helpful response that addresses the customer's issue. If the knowledge base doesn't contain relevant information, politely let them know you'll escalate to a specialist.`;

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'You are a helpful customer support agent.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 500,
      temperature: 0.7
    });

    return response.choices[0].message.content.trim();
  } catch (error) {
    throw new Error(`Response generation failed: ${error.message}`);
  }
}

/**
 * Generate a mock response for testing without API key
 */
function getMockResponse(ticketText, tone) {
  const responses = {
    professional: `Thank you for reaching out to us.

I understand you're experiencing an issue. Based on our documentation, here are the steps that should help resolve this:

1. First, please check your account settings
2. Verify that all required information is complete
3. If the issue persists, try clearing your cache and logging in again

If none of these steps resolve your issue, please don't hesitate to reach out again with more details, and I'll be happy to escalate this to our technical team.

Best regards,
Support Team`,

    friendly: `Hey there! Thanks for getting in touch 😊

I totally understand how frustrating this can be! Let's get this sorted out for you.

Here's what I'd suggest trying:
• Double-check your account settings (sometimes it's the little things!)
• Make sure everything's filled out properly
• Give it a quick cache clear and fresh login

If that doesn't do the trick, just ping me back and I'll get our tech wizards on it right away!

Cheers!`,

    technical: `Technical Support Response:

Issue classification: User-reported system behavior

Recommended troubleshooting sequence:
1. Verify account configuration in Settings > Profile
2. Validate data integrity across all required fields
3. Clear browser cache (Ctrl+Shift+Del) and reinitialize session

If the issue persists after executing these steps, please provide:
- Browser version and OS
- Console error logs (F12 > Console tab)
- Exact timestamp of issue occurrence

This will enable our engineering team to perform root cause analysis.`
  };

  return responses[tone] || responses.professional;
}

module.exports = {
  initializeOpenAI,
  generateResponse
};
