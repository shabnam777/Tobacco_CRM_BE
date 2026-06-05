require('dotenv').config();
const { pool } = require('./pool');

async function createTables() {
  console.log('[Setup] Creating tables...');

  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS "pgcrypto";

    -- Users
    CREATE TABLE IF NOT EXISTS users (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name          VARCHAR(200) NOT NULL,
      email         VARCHAR(200) UNIQUE NOT NULL,
      password_hash VARCHAR(500) NOT NULL,
      company_name  VARCHAR(300),
      role          VARCHAR(50)  DEFAULT 'admin',
      is_active     BOOLEAN      DEFAULT TRUE,
      created_at    TIMESTAMPTZ  DEFAULT NOW()
    );

    -- Leads
    CREATE TABLE IF NOT EXISTS leads (
      id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id                UUID REFERENCES users(id) ON DELETE SET NULL,
      company_name            VARCHAR(300) NOT NULL,
      contact_person          VARCHAR(200),
      email                   VARCHAR(200) NOT NULL,
      phone                   VARCHAR(50),
      whatsapp                VARCHAR(50),
      country                 VARCHAR(100) DEFAULT 'UAE',
      city                    VARCHAR(100),
      address                 TEXT,
      website                 VARCHAR(300),
      trade_type              VARCHAR(200),
      annual_turnover         VARCHAR(100),
      employee_count          VARCHAR(100),
      license_no              VARCHAR(200),
      tags                    TEXT[]       DEFAULT '{}',
      products                TEXT[]       DEFAULT '{}',
      status                  VARCHAR(50)  DEFAULT 'New',
      notes                   TEXT,
      note_history            JSONB        DEFAULT '[]',
      followup_count          INTEGER      DEFAULT 0,
      last_contacted          TIMESTAMPTZ,
      next_followup           TIMESTAMPTZ,
      source                  VARCHAR(100) DEFAULT 'manual',
      email_validation_status VARCHAR(50),
      email_validation_msg    TEXT,
      created_at              TIMESTAMPTZ  DEFAULT NOW(),
      updated_at              TIMESTAMPTZ  DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status);
    CREATE INDEX IF NOT EXISTS leads_email_idx  ON leads(email);

    -- Campaigns
    CREATE TABLE IF NOT EXISTS campaigns (
      id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id       UUID REFERENCES users(id) ON DELETE SET NULL,
      name           VARCHAR(300) NOT NULL,
      type           VARCHAR(100) DEFAULT 'Bulk Outreach',
      status         VARCHAR(50)  DEFAULT 'Draft',
      subject        VARCHAR(500),
      template_type  VARCHAR(100),
      total_emails   INTEGER DEFAULT 0,
      sent_emails    INTEGER DEFAULT 0,
      failed_emails  INTEGER DEFAULT 0,
      opened_emails  INTEGER DEFAULT 0,
      replied_emails INTEGER DEFAULT 0,
      lead_ids       TEXT[]  DEFAULT '{}',
      scheduled_at   TIMESTAMPTZ,
      completed_at   TIMESTAMPTZ,
      created_at     TIMESTAMPTZ DEFAULT NOW()
    );

    -- Email Logs
    CREATE TABLE IF NOT EXISTS email_logs (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lead_id       UUID REFERENCES leads(id) ON DELETE SET NULL,
      campaign_id   UUID REFERENCES campaigns(id) ON DELETE SET NULL,
      to_email      VARCHAR(200) NOT NULL,
      lead_name     VARCHAR(300),
      subject       VARCHAR(500),
      body          TEXT,
      template_type VARCHAR(100) DEFAULT 'Cold Outreach',
      status        VARCHAR(50)  DEFAULT 'sent',
      error_msg     TEXT,
      sent_at       TIMESTAMPTZ  DEFAULT NOW(),
      opened_at     TIMESTAMPTZ,
      replied_at    TIMESTAMPTZ
    );

    -- Discovery Queue
    CREATE TABLE IF NOT EXISTS discovery_entries (
      id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      company_name          VARCHAR(300) NOT NULL,
      contact_person        VARCHAR(200),
      email                 VARCHAR(200) UNIQUE NOT NULL,
      phone                 VARCHAR(50),
      whatsapp              VARCHAR(50),
      country               VARCHAR(100) DEFAULT 'UAE',
      city                  VARCHAR(100),
      website               VARCHAR(300),
      trade_type            VARCHAR(200),
      tags                  TEXT[]  DEFAULT '{}',
      products              TEXT[]  DEFAULT '{}',
      notes                 TEXT,
      annual_turnover       VARCHAR(100),
      employee_count        VARCHAR(100),
      source                VARCHAR(100) DEFAULT 'ai_discovery',
      status                VARCHAR(50)  DEFAULT 'pending',

      -- Groq Analysis
      groq_score            INTEGER DEFAULT 0,
      groq_analysis         TEXT,
      groq_recommendation   VARCHAR(20),

      -- Cloudflare Analysis
      cf_score              INTEGER DEFAULT 0,
      cf_analysis           TEXT,
      cf_recommendation     VARCHAR(20),
      cf_legitimacy         VARCHAR(20),
      cf_outreach_potential VARCHAR(20),

      -- Llama Analysis
      llama_score           INTEGER DEFAULT 0,
      llama_analysis        TEXT,
      llama_recommendation  VARCHAR(20),

      -- Combined Triple AI
      combined_score        INTEGER DEFAULT 0,
      final_verdict         VARCHAR(20) DEFAULT 'Hold',
      verdict_confidence    VARCHAR(20) DEFAULT 'Low',
      combined_insight      TEXT,
      suggested_action      TEXT,
      risk_level            VARCHAR(20) DEFAULT 'Medium',
      risk_flags            TEXT[] DEFAULT '{}',
      analysis_done         BOOLEAN DEFAULT FALSE,

      discovered_at         TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS discovery_status_idx  ON discovery_entries(status);
    CREATE INDEX IF NOT EXISTS discovery_verdict_idx ON discovery_entries(final_verdict);

    -- Notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title      VARCHAR(300) NOT NULL,
      message    TEXT,
      type       VARCHAR(50)  DEFAULT 'info',
      is_read    BOOLEAN      DEFAULT FALSE,
      created_at TIMESTAMPTZ  DEFAULT NOW()
    );
  `);

  console.log('[Setup] All tables created successfully ✅');
}

// Auto-insert default admin user if none exists
async function seedDefaultUser() {
  const bcrypt = require('bcryptjs');
  const { queryOne } = require('./pool');

  const existing = await queryOne('SELECT id FROM users LIMIT 1');
  if (existing) return;

  const hash = bcrypt.hashSync('password123', 12);
  await pool.query(
    `INSERT INTO users (name, email, password_hash, company_name, role)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING`,
    ['Export Manager', 'admin@tobaccocrm.in', hash, 'Premium Tobacco Exports India', 'admin']
  );
  console.log('[Setup] Default admin user created: admin@tobaccocrm.in / password123');
}

async function main() {
  try {
    await createTables();
    await seedDefaultUser();
    console.log('[Setup] Database ready ✅');
  } catch (err) {
    console.error('[Setup] Error:', err.message);
    console.error('\nMake sure PostgreSQL is running and .env is configured:\n');
    console.error('  DB_HOST=localhost');
    console.error('  DB_PORT=5432');
    console.error('  DB_NAME=tobacco_crm');
    console.error('  DB_USER=postgres');
    console.error('  DB_PASSWORD=yourpassword\n');
    process.exit(1);
  } finally {
    await pool.end();
  }
}

main();
