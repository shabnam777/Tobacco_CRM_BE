# TobaccoCRM v3 — Node.js + pg Backend

## Stack
- **Runtime:** Node.js 18+
- **Database Driver:** `pg` (node-postgres) — no ORM, raw SQL
- **AI:** Groq + Cloudflare Workers AI + Meta Llama (triple validation)
- **Email:** Resend (primary) / Brevo (fallback)
- **Auth:** JWT (jsonwebtoken) + bcryptjs

---

## Quick Start

### 1. Install & configure

```bash
cd backend
npm install
cp .env.example .env
# Edit .env with your DB credentials and API keys
```

### 2. Create PostgreSQL database

```sql
-- In psql or pgAdmin:
CREATE DATABASE tobacco_crm;
```

### 3. Initialize tables (run once)

```bash
node src/db/init.js
```

This creates all 6 tables automatically:
- `users` — admin accounts
- `leads` — UAE importers pipeline
- `campaigns` — email campaigns
- `email_logs` — all sent emails
- `discovery_entries` — AI-found importers with triple AI analysis
- `notifications` — in-app alerts

### 4. Start server

```bash
npm run dev     # development (auto-restart)
npm start       # production
```

Or use the helper script:
```bash
./start.sh
```

---

## Environment Variables

```env
# Database — use EITHER individual vars OR DATABASE_URL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=tobacco_crm
DB_USER=postgres
DB_PASSWORD=yourpassword

# OR full URL (Supabase / Railway / Neon etc.)
DATABASE_URL=postgresql://user:pass@host:5432/dbname

# JWT
JWT_SECRET=your-secret-min-32-chars
JWT_EXPIRES_IN=7d

# AI (Groq required, others optional)
GROQ_API_KEY=gsk_...
CF_ACCOUNT_ID=...
CF_API_TOKEN=...
LLAMA_API_KEY=...   # optional

# Email
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_...
SENDER_EMAIL=export@yourcompany.in
SENDER_NAME=Export Manager
```

---

## API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| POST | /auth/login | Login (returns JWT) |
| POST | /auth/register | Register new user |
| GET | /leads | All leads (filter: ?status=&search=) |
| POST | /leads | Create lead |
| PUT | /leads/:id | Update lead |
| PATCH | /leads/:id/status | Change status |
| DELETE | /leads/:id | Delete lead |
| POST | /leads/:id/notes | Add note |
| POST | /email/send | Send email |
| GET | /email/history/:leadId | Email history |
| POST | /ai/generate-email | Generate email (Groq/Llama) |
| POST | /ai/generate-followup | 4 followup options |
| POST | /ai/triple-validate | Validate with all 3 AIs |
| **POST** | **/discovery/search** | **Discover + validate importers** |
| GET | /discovery/suggestions | Suggestions with AI scores |
| POST | /discovery/approve/:id | Add to leads |
| POST | /discovery/revoke/:id | Reject |
| POST | /discovery/approve-all-proceed | Bulk approve |
| GET | /analytics/overview | Full analytics |
| GET | /campaigns | Campaign list |
| GET | /notifications | App notifications |

---

## Default Login
```
Email:    admin@tobaccocrm.in
Password: password123
```

---

## Cron Jobs (Auto-run)
| Job | Schedule | Action |
|-----|----------|--------|
| Monday Outreach | Mon 9:00 AM UTC | Auto-send cold emails to New leads |
| Daily Followup Check | Every day 8:00 AM UTC | Mark overdue leads as "Followup Due" |
