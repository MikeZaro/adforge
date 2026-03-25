# PaymentHound 🐕

**Automated invoice follow-up that chases late payments so you don't have to.**

PaymentHound is a standalone invoice follow-up system for freelancers. You add an invoice, set the due date, and forget about it. PaymentHound monitors the clock and sends intelligent, escalating reminder emails on your behalf—friendly at first, firmer as time passes.

## Features

- **Add Invoice** - Submit invoice details via a simple web form
- **Automated Reminder Sequence** - Escalating email reminders at Day 3, Day 10, and Day 20 past due
- **Mark as Paid** - One-click button to mark invoice as paid and stop all reminders
- **Invoice Dashboard** - See all invoices with status, overdue amounts, and reminder history
- **Email Settings** - Configure your "from" name and email for outgoing reminders

## Quick Start

### Prerequisites

- Node.js 20.x or later
- npm

### Installation

```bash
# Clone or navigate to the project directory
cd builds/2026-03-24-paymenthound-automated-invoice-follow-up

# Install dependencies
npm install

# Copy environment file and configure (optional)
cp .env.example .env
# Edit .env to add your Resend API key for real email sending

# Start the server
npm start
```

### Access

Open your browser to `http://localhost:3000`

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Server port | `3000` |
| `RESEND_API_KEY` | Resend API key for email sending | (simulated if not set) |
| `DATABASE_PATH` | SQLite database file location | `./data/paymenthound.db` |

## API Endpoints

### Invoices

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/invoices` | Create a new invoice |
| `GET` | `/api/invoices` | Get all invoices (optional `?status=pending\|overdue\|paid`) |
| `GET` | `/api/invoices/:id` | Get a single invoice |
| `PATCH` | `/api/invoices/:id/paid` | Mark invoice as paid |
| `DELETE` | `/api/invoices/:id` | Delete an invoice |

### Settings

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/settings` | Get email settings |
| `PUT` | `/api/settings` | Update email settings |

### Reminders

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/reminders/trigger` | Manually trigger reminder processing (dev/testing) |

## Reminder Logic

- **Day 3 past due**: Friendly reminder
- **Day 10 past due**: Polite follow-up  
- **Day 20 past due**: Firm notice

The system runs automatically every day at 9 AM via cron. Use the "Trigger Reminders Now" button in the dashboard for testing.

## Tech Stack

- **Runtime**: Node.js
- **Framework**: Express
- **Database**: SQLite (better-sqlite3)
- **Scheduler**: node-cron
- **Email**: Resend (or simulated)
- **Frontend**: Vanilla HTML/CSS/JS

## Project Structure

```
paymenthound/
├── src/
│   ├── index.js              — Entry point
│   ├── routes/api.js         — REST endpoints
│   ├── services/
│   │   ├── invoiceService.js — Invoice CRUD
│   │   ├── reminderService.js— Reminder logic
│   │   └── emailService.js   — Email sending
│   ├── models/db.js          — SQLite setup
│   └── templates/            — Email HTML templates
├── public/                   — Frontend files
├── data/                     — SQLite database
├── package.json
└── .env.example
```

## Development

```bash
# Run with file watching
npm run dev

# Server logs show email simulations when RESEND_API_KEY is not configured
```

## License

MIT
