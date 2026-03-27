# 🎫 TicketGenius - AI Support Ticket Triage & Auto-Response

**Paste a support ticket, get an AI-drafted response in seconds.**

TicketGenius helps support teams save 20+ minutes per ticket by instantly generating intelligent responses based on your company's knowledge base (docs, FAQs, past responses).

![Screenshot placeholder - replace with actual screenshot]

---

## 🚀 Quick Start

### 1. Prerequisites

- **Node.js 20+** ([Download here](https://nodejs.org/))
- **OpenAI API Key** ([Get one here](https://platform.openai.com/api-keys))

### 2. Installation

```bash
# Clone or navigate to this directory
cd ticketgenius

# Install dependencies
npm install

# Create environment file
cp .env.example .env

# Edit .env and add your OpenAI API key
# OPENAI_API_KEY=sk-your-actual-key-here
```

### 3. Run the Server

```bash
npm start
```

Open your browser to **http://localhost:3000**

---

## 📖 How to Use

### Step 1: Build Your Knowledge Base

Upload your support documentation:

1. Click **"Choose Files"** and select PDFs, TXT, or Markdown files
2. **OR** paste documentation text directly into the text area
3. Click **"Upload to Knowledge Base"**

The system will:
- Extract text from PDFs
- Split content into 500-token chunks
- Generate AI embeddings for semantic search
- Store everything in a local SQLite database

### Step 2: Generate Responses

1. Paste a support ticket into the main text area (subject + body)
2. Select response tone:
   - **Professional** - Clear, courteous, business-appropriate
   - **Friendly** - Warm, conversational, approachable
   - **Technical** - Precise, detailed, technical language
3. Click **"Generate Response"**

### Step 3: Review & Copy

The AI will:
- Search your knowledge base for relevant context
- Draft a response using GPT-4o-mini
- Show confidence score (how well it matched your docs)
- Display which knowledge base chunks were used

You can:
- **Edit** the response directly in the text box
- **Copy** it to your clipboard with one click
- **Give feedback** (👍/👎) to help improve future responses
- **View sources** to see which docs were referenced

### Step 4: Track Performance

Visit the **Stats** page to see:
- Total tickets processed
- Average confidence score
- Documents in knowledge base
- Estimated time saved (20 min per ticket)
- Recent ticket history

---

## 🛠️ Tech Stack

- **Runtime:** Node.js 20+
- **Framework:** Express 4.x
- **Database:** SQLite (better-sqlite3)
- **Embeddings:** OpenAI text-embedding-3-small
- **LLM:** OpenAI GPT-4o-mini
- **Frontend:** Vanilla HTML/CSS/JS (no build step)
- **Vector Search:** In-memory cosine similarity

---

## 📂 File Structure

```
ticketgenius/
├── src/
│   ├── index.js          # Express server + routes
│   ├── db.js             # SQLite database setup
│   ├── embeddings.js     # OpenAI embeddings API
│   ├── search.js         # Cosine similarity search
│   ├── generate.js       # GPT-4 response generation
│   └── utils.js          # PDF parsing + text chunking
├── public/
│   ├── index.html        # Main UI (upload + generate)
│   ├── stats.html        # Analytics dashboard
│   ├── style.css         # Dark theme styling
│   └── app.js            # Frontend logic
├── data/
│   └── tickets.db        # SQLite database (auto-created)
├── package.json
├── .env                  # Your API keys (create this)
├── .env.example          # Template for .env
└── README.md             # This file
```

---

## 🔑 Environment Variables

Create a `.env` file in the root directory:

```bash
# Required
OPENAI_API_KEY=sk-your-actual-key-here

# Optional
PORT=3000                 # Server port (default: 3000)
NODE_ENV=production       # Environment mode
```

**Get your OpenAI API key:**
1. Sign up at [OpenAI Platform](https://platform.openai.com/)
2. Go to [API Keys](https://platform.openai.com/api-keys)
3. Create a new secret key
4. Copy and paste into `.env`

---

## 💰 Cost Estimate

Using OpenAI's pay-as-you-go pricing:

- **Embeddings** (text-embedding-3-small): ~$0.00002 per chunk
  - 1000 chunks = **$0.02**
- **Response Generation** (GPT-4o-mini): ~$0.0001 per ticket
  - 1000 tickets = **$0.10**

**Example:** 100 documents + 1000 tickets = **~$0.12 total**

---

## 🧪 Testing Without API Key (Mock Mode)

If you don't have an OpenAI API key yet, TicketGenius will run in **MOCK MODE**:

- Upload files and text (no embeddings generated, uses random vectors)
- Generate responses (returns sample responses instead of GPT-4)
- Test the full UI and workflow

**Note:** Mock mode is for testing only. Real usage requires an API key.

---

## 📊 API Endpoints

### `POST /api/upload`
Upload knowledge base documents or text

**Request:**
```json
{
  "files": ["file1.pdf", "file2.txt"],
  "text": "Optional pasted text"
}
```

**Response:**
```json
{
  "success": true,
  "filesProcessed": 2,
  "chunksCreated": 124,
  "message": "2 documents indexed successfully"
}
```

### `POST /api/generate`
Generate AI response for a ticket

**Request:**
```json
{
  "ticketText": "Subject: Password reset issue...",
  "tone": "professional"
}
```

**Response:**
```json
{
  "success": true,
  "response": "Hi there, I'm sorry to hear...",
  "confidence": 87,
  "sources": [...],
  "ticketId": "uuid"
}
```

### `POST /api/feedback`
Submit feedback on a response

**Request:**
```json
{
  "ticketId": "uuid",
  "helpful": true,
  "comment": "Great response!"
}
```

### `GET /api/stats`
Get usage statistics

**Response:**
```json
{
  "totalTickets": 42,
  "avgConfidence": 81,
  "totalDocuments": 8,
  "totalChunks": 342,
  "estimatedTimeSaved": "14 hours"
}
```

### `GET /api/knowledge`
List uploaded documents

### `DELETE /api/knowledge/:name`
Remove a document from knowledge base

---

## 🎯 Sample Data for Testing

### Sample FAQ.txt
Create a file called `FAQ.txt` and paste this content:

```
# Password Reset
To reset your password, click "Forgot Password" on the login page. You'll receive an email from noreply@ourapp.com within 5 minutes. Check your spam folder if you don't see it. The reset link expires after 24 hours.

# Billing Questions
All invoices are sent on the 1st of each month to your account email. You can download past invoices from Settings > Billing. We accept all major credit cards and ACH transfers. Contact billing@ourapp.com for payment issues.

# Feature Requests
We prioritize features based on user feedback. Submit your request via the in-app feedback button or email support@ourapp.com. We review all suggestions monthly and notify you if your feature is added to the roadmap.
```

Upload this file to your knowledge base, then test with these tickets:

**Test Ticket 1:**
```
Subject: Password reset not working

I clicked "forgot password" 3 times but never got the email. I checked spam and everything. Can you help?
```

**Expected Confidence:** 85-95% (high match)

**Test Ticket 2:**
```
Subject: Where's my invoice?

I need last month's invoice for accounting but can't find it anywhere in the app.
```

**Expected Confidence:** 80-90%

---

## 🚀 Deployment Options

### Option 1: Railway

1. Create account at [Railway.app](https://railway.app)
2. Connect your GitHub repo
3. Add environment variable: `OPENAI_API_KEY`
4. Deploy! Railway auto-detects Node.js apps

### Option 2: Render

1. Create account at [Render.com](https://render.com)
2. Create new Web Service
3. Connect repo and add environment variable
4. Deploy (free tier available)

### Option 3: Local/VPS

```bash
# Install PM2 for process management
npm install -g pm2

# Start with PM2
pm2 start src/index.js --name ticketgenius

# Auto-start on reboot
pm2 startup
pm2 save
```

---

## 🛡️ Security Notes

- **Never commit `.env`** - It's in `.gitignore` by default
- **Protect your API key** - Store it securely, rotate regularly
- **HTTPS in production** - Use a reverse proxy (nginx, Caddy) with SSL
- **Rate limiting** - Consider adding rate limits for public deployments

---

## 🔧 Development

```bash
# Install dev dependencies
npm install

# Run with auto-restart on file changes
npm run dev

# View logs
tail -f data/tickets.db.log  # If logging enabled
```

---

## ❓ Troubleshooting

### "No knowledge base found" error
- Upload at least one document before generating responses
- Check that files uploaded successfully (look for success message)

### Low confidence scores (<50%)
- Your knowledge base might not contain relevant information
- Try uploading more comprehensive documentation
- Check that uploaded files actually contain the needed content

### API errors
- Verify your `OPENAI_API_KEY` is correct in `.env`
- Check your OpenAI account has credits
- Review console logs for specific error messages

### Port already in use
- Change `PORT` in `.env` to a different number (e.g., 3001)
- Or stop other services using port 3000

---

## 📈 Roadmap (Future Features)

- [ ] Helpdesk integrations (Zendesk, Freshdesk, Intercom)
- [ ] Auto-send approved responses
- [ ] Multi-user accounts with permissions
- [ ] Learn from human edits (fine-tuning)
- [ ] Template library for common responses
- [ ] Email notifications for low confidence
- [ ] Advanced analytics (sentiment, categories)
- [ ] Multi-language support

---

## 📝 License

MIT License - Feel free to use, modify, and distribute.

---

## 🤝 Support

For issues, questions, or feature requests:
- Open an issue on GitHub
- Email: support@ticketgenius.example.com
- Discord: [Join our community]

---

## 🎉 Success Criteria

- ✅ `npm install` completes without errors
- ✅ `npm start` starts server on port 3000
- ✅ Browser shows interactive upload + ticket paste UI
- ✅ Upload PDF → stores chunks in database
- ✅ Generate response → returns AI draft in <5 seconds
- ✅ Confidence score displays correctly
- ✅ Copy to clipboard works
- ✅ Stats page shows accurate counts
- ✅ Feedback buttons persist to database

---

**Built with ❤️ for support teams drowning in repetitive tickets**
