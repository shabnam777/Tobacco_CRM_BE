/**
 * Database Initialization Script
 * Run once: node src/db/init.js
 * Creates all tables if they don't exist
 */
require('dotenv').config();
const { pool } = require('./pool');

async function initDB() {
  console.log('\n🗄️  Initializing TobaccoCRM database...\n');

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // ── Users ──────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name          VARCHAR(200) NOT NULL,
        email         VARCHAR(200) UNIQUE NOT NULL,
        password_hash VARCHAR(500) NOT NULL,
        company_name  VARCHAR(300),
        role          VARCHAR(50)  DEFAULT 'admin',
        is_active     BOOLEAN      DEFAULT TRUE,
        created_at    TIMESTAMPTZ  DEFAULT NOW()
      )
    `);
    console.log('✅ Table: users');

    // ── Leads ──────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS leads (
        id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id               UUID REFERENCES users(id) ON DELETE SET NULL,
        company_name           VARCHAR(300) NOT NULL,
        contact_person         VARCHAR(200),
        email                  VARCHAR(200) NOT NULL,
        phone                  VARCHAR(50),
        whatsapp               VARCHAR(50),
        country                VARCHAR(100) DEFAULT 'UAE',
        city                   VARCHAR(100),
        address                TEXT,
        website                VARCHAR(300),
        trade_type             VARCHAR(200),
        annual_turnover        VARCHAR(100),
        employee_count         VARCHAR(100),
        license_no             VARCHAR(200),
        tags                   TEXT[]       DEFAULT '{}',
        products               TEXT[]       DEFAULT '{}',
        status                 VARCHAR(50)  DEFAULT 'New',
        notes                  TEXT,
        note_history           JSONB        DEFAULT '[]',
        followup_count         INTEGER      DEFAULT 0,
        last_contacted         TIMESTAMPTZ,
        next_followup          TIMESTAMPTZ,
        source                 VARCHAR(100) DEFAULT 'manual',
        email_validation_status VARCHAR(50),
        email_validation_msg   TEXT,
        created_at             TIMESTAMPTZ  DEFAULT NOW(),
        updated_at             TIMESTAMPTZ  DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_email  ON leads(email)`);
    console.log('✅ Table: leads');

    // ── Campaigns ──────────────────────────────────────────────
    await client.query(`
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
      )
    `);
    console.log('✅ Table: campaigns');

    // ── Email Logs ─────────────────────────────────────────────
    await client.query(`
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
        sent_at       TIMESTAMPTZ DEFAULT NOW(),
        opened_at     TIMESTAMPTZ,
        replied_at    TIMESTAMPTZ
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_email_logs_lead ON email_logs(lead_id)`);
    console.log('✅ Table: email_logs');

    // ── Discovery Queue ────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS discovery_entries (
        id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        company_name         VARCHAR(300) NOT NULL,
        contact_person       VARCHAR(200),
        email                VARCHAR(200) UNIQUE NOT NULL,
        phone                VARCHAR(50),
        whatsapp             VARCHAR(50),
        country              VARCHAR(100) DEFAULT 'UAE',
        city                 VARCHAR(100),
        website              VARCHAR(300),
        trade_type           VARCHAR(200),
        tags                 TEXT[]  DEFAULT '{}',
        products             TEXT[]  DEFAULT '{}',
        notes                TEXT,
        annual_turnover      VARCHAR(100),
        employee_count       VARCHAR(100),
        source               VARCHAR(100) DEFAULT 'ai_discovery',
        status               VARCHAR(50)  DEFAULT 'pending',

        -- Groq Analysis
        groq_score           INTEGER DEFAULT 0,
        groq_analysis        TEXT,
        groq_recommendation  VARCHAR(20),

        -- Cloudflare Analysis
        cf_score             INTEGER DEFAULT 0,
        cf_analysis          TEXT,
        cf_recommendation    VARCHAR(20),
        cf_legitimacy        VARCHAR(20),
        cf_outreach_potential VARCHAR(20),

        -- Llama Analysis
        llama_score          INTEGER DEFAULT 0,
        llama_analysis       TEXT,
        llama_recommendation VARCHAR(20),

        -- Combined
        combined_score       INTEGER DEFAULT 0,
        final_verdict        VARCHAR(20) DEFAULT 'Hold',
        verdict_confidence   VARCHAR(20) DEFAULT 'Low',
        combined_insight     TEXT,
        suggested_action     TEXT,
        risk_level           VARCHAR(20) DEFAULT 'Medium',
        risk_flags           TEXT[] DEFAULT '{}',
        analysis_done        BOOLEAN DEFAULT FALSE,

        discovered_at        TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_discovery_status  ON discovery_entries(status)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_discovery_verdict ON discovery_entries(final_verdict)`);
    console.log('✅ Table: discovery_entries');

    // ── Notifications ──────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title      VARCHAR(300) NOT NULL,
        message    TEXT,
        type       VARCHAR(50)  DEFAULT 'info',
        is_read    BOOLEAN      DEFAULT FALSE,
        created_at TIMESTAMPTZ  DEFAULT NOW()
      )
    `);
    console.log('✅ Table: notifications');

    // ── Default admin user ─────────────────────────────────────
    const bcrypt = require('bcryptjs');
    const defaultHash = bcrypt.hashSync('password123', 12);
    await client.query(`
      INSERT INTO users (name, email, password_hash, company_name, role)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (email) DO NOTHING
    `, ['Export Manager', 'admin@tobaccocrm.in', defaultHash, 'Premium Tobacco Exports India', 'admin']);
    console.log('✅ Default user: admin@tobaccocrm.in / password123');

    await client.query('COMMIT');
    console.log('\n🎉 Database initialized successfully!\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('\n❌ DB init failed:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

initDB().catch(() => process.exit(1));
