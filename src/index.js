require("dotenv").config();
require("express-async-errors");
require("./services/emailAutomation"); // <-- import the email automation service
const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const { query } = require("./db/pool");
const { generateEmailGroq } = require("./ai/groqService");
const { sendEmail } = require("./services/emailService");

const { Resend } = require("resend");

const authRoutes = require("./routes/auth");
const leadsRoutes = require("./routes/leads");
const emailRoutes = require("./routes/email");
const aiRoutes = require("./routes/ai");
const discoveryRoutes = require("./routes/discovery");
const analyticsRoutes = require("./routes/analytics");

const app = express();
const PORT = process.env.PORT || 8000;

// ─── Middleware ───────────────────────────────────────────────
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "*"],
    credentials: false,
  }),
);

// Handle preflight OPTIONS for all routes
app.options("*", cors());

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Request logger
app.use((req, _, next) => {
  console.log(
    `[${new Date().toTimeString().slice(0, 8)}] ${req.method} ${req.path}`,
  );
  next();
});

// ─── Root & Health ────────────────────────────────────────────
app.get("/", (_, res) =>
  res.json({
    app: "TobaccoCRM API",
    version: "3.0.0",
    status: "running",
    endpoints: [
      "/health",
      "/auth/login",
      "/leads",
      "/discovery/search",
      "/discovery/suggestions",
    ],
  }),
);

app.get("/health", (_, res) =>
  res.json({
    status: "healthy",
    timestamp: new Date().toISOString(),
  }),
);

// ─── Main Routes ──────────────────────────────────────────────
app.use("/auth", authRoutes);
app.use("/leads", leadsRoutes);
app.use("/email", emailRoutes);
app.use("/ai", aiRoutes);
app.use("/discovery", discoveryRoutes);
app.use("/analytics", analyticsRoutes);

// ─── FIX: Shortcut aliases (proper way, not re-using router) ──
// /campaigns → same as /analytics/campaigns
app.get("/campaigns", async (req, res) => {
  const { rows } = await query(
    "SELECT * FROM campaigns ORDER BY created_at DESC",
  );
  res.json(
    rows.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      status: c.status,
      total_emails: c.total_emails,
      sent_emails: c.sent_emails,
      failed_emails: c.failed_emails,
      opened_emails: c.opened_emails,
      replied_emails: c.replied_emails,
      subject: c.subject,
      template_type: c.template_type,
      lead_ids: c.lead_ids || [],
      created_at: c.created_at,
      scheduled_at: c.scheduled_at,
      completed_at: c.completed_at,
    })),
  );
});

app.post("/campaigns", async (req, res) => {
  const {
    name,
    type = "Bulk Outreach",
    subject,
    template_type,
    lead_ids = [],
  } = req.body;
  const { rows } = await query(
    "INSERT INTO campaigns(name,type,subject,template_type,lead_ids) VALUES($1,$2,$3,$4,$5) RETURNING *",
    [name, type, subject || null, template_type || null, lead_ids],
  );
  res.status(201).json(rows[0]);
});

app.get("/campaigns/:id/logs", async (req, res) => {
  const { rows } = await query(
    "SELECT * FROM email_logs WHERE campaign_id=$1 ORDER BY sent_at DESC",
    [req.params.id],
  );
  res.json(rows);
});

app.get("/notifications", async (req, res) => {
  const { rows } = await query(
    "SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50",
  );
  res.json(
    rows.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      is_read: n.is_read,
      created_at: n.created_at,
    })),
  );
});

app.patch("/notifications/:id/read", async (req, res) => {
  await query("UPDATE notifications SET is_read=TRUE WHERE id=$1", [
    req.params.id,
  ]);
  res.json({ status: "ok" });
});

// ─── Global error handler ─────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error("[ERROR]", err.message);
  console.error(err.stack);
  res
    .status(err.status || 500)
    .json({ detail: err.message || "Internal server error" });
});

// ─── Cron Jobs ────────────────────────────────────────────────
// Monday 9:00 AM UTC — auto outreach
cron.schedule("0 9 * * 1", async () => {
  console.log("\n[CRON] Monday outreach started...");
  try {
    const { rows: leads } = await query(
      `SELECT * FROM leads WHERE status='New'
       AND (last_contacted IS NULL OR last_contacted <= NOW() - INTERVAL '7 days')
       LIMIT 20`,
    );
    if (!leads.length) return console.log("[CRON] No new leads to contact");

    const {
      rows: [campaign],
    } = await query(
      `INSERT INTO campaigns(name,type,status,total_emails)
       VALUES($1,'Monday Automation','Running',$2) RETURNING *`,
      [`Monday Outreach — ${new Date().toLocaleDateString()}`, leads.length],
    );

    let sent = 0;
    for (const lead of leads) {
      try {
        const email = await generateEmailGroq(
          lead.company_name,
          lead.contact_person || "",
          "Cold Outreach",
        );
        await sendEmail({
          toEmail: lead.email,
          subject: email.subject,
          body: email.body,
        });
        await query(
          `INSERT INTO email_logs(lead_id,campaign_id,to_email,subject,body,template_type,status)
           VALUES($1,$2,$3,$4,$5,'Cold Outreach','sent')`,
          [lead.id, campaign.id, lead.email, email.subject, email.body],
        );
        const days = parseInt(process.env.FOLLOWUP_DAYS) || 5;
        await query(
          `UPDATE leads SET status='Contacted', last_contacted=NOW(),
           next_followup=NOW() + INTERVAL '${days} days',
           followup_count=followup_count+1 WHERE id=$1`,
          [lead.id],
        );
        sent++;
        await new Promise((r) =>
          setTimeout(
            r,
            (parseInt(process.env.EMAIL_DELAY_SECONDS) || 5) * 1000,
          ),
        );
      } catch (e) {
        console.error("[CRON email fail]", lead.email, e.message);
      }
    }

    await query(
      "UPDATE campaigns SET status=$1, sent_emails=$2, completed_at=NOW() WHERE id=$3",
      ["Completed", sent, campaign.id],
    );
    await query(
      "INSERT INTO notifications(title,message,type) VALUES($1,$2,$3)",
      [
        "Monday Campaign Done",
        `${sent} emails sent`,
        sent > 0 ? "success" : "warning",
      ],
    );
    console.log(`[CRON] Monday done: ${sent}/${leads.length}`);
  } catch (e) {
    console.error("[CRON Monday Error]", e.message);
  }
});

// Daily 8:00 AM UTC — followup check
cron.schedule("0 8 * * *", async () => {
  try {
    const { rows } = await query(
      `SELECT id, company_name FROM leads WHERE status='Contacted' AND next_followup <= NOW()`,
    );
    if (!rows.length) return;
    await query("UPDATE leads SET status=$1 WHERE id = ANY($2)", [
      "Followup Due",
      rows.map((r) => r.id),
    ]);
    await query(
      "INSERT INTO notifications(title,message,type) VALUES($1,$2,$3)",
      [
        `${rows.length} Followup(s) Due`,
        rows
          .slice(0, 3)
          .map((r) => r.company_name)
          .join(", "),
        "warning",
      ],
    );
    console.log(`[CRON] ${rows.length} leads marked Followup Due`);
  } catch (e) {
    console.error("[CRON Followup Error]", e.message);
  }
});
const resend = new Resend(process.env.RESEND_API_KEY);

app.post("/send-email", async (req, res) => {
  try {
    console.log("API KEY EXISTS:", !!process.env.RESEND_API_KEY);
    console.log("SENDER:", process.env.SENDER_EMAIL);

    const response = await resend.emails.send({
      from: process.env.SENDER_EMAIL,
      to: ["YOUR_GMAIL@gmail.com"],
      subject: "Test Email",
      html: "<h1>Email Working</h1>",
    });

    console.log("SUCCESS:", response);

    res.json(response);
  } catch (error) {
    console.log("FULL ERROR:");

    if (error.response) {
      console.log(error.response.status);
      console.log(error.response.data);
    } else {
      console.log(error);
    }

    res.status(500).json({
      error: error.message,
      details: error.response?.data || null,
    });
  }
});

// ─── Start ────────────────────────────────────────────────────
app.listen(PORT, "0.0.0.0", () => {
  console.log(`\n🚀 TobaccoCRM v3 running on http://0.0.0.0:${PORT}`);
  console.log(`📡 Health: http://localhost:${PORT}/health`);
  console.log(`🤖 Triple AI: Groq + Cloudflare + Meta Llama`);
  console.log(`🗄️  Database: PostgreSQL via pg\n`);
});

module.exports = app;
