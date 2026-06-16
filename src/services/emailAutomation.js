const cron = require("node-cron");
const pool = require("../config/db");
const { sendEmail } = require("../services/emailService");

// Monday 9 AM
cron.schedule("0 9 * * 1", async () => {
  console.log("MONDAY LEAD EMAIL JOB");

  const { rows } = await pool.query(`
SELECT *
FROM leads
WHERE status='New'
AND email IS NOT NULL
`);

  for (const lead of rows) {
    try {
      await sendEmail({
        toEmail: lead.email,

        subject: "Business Partnership Opportunity",

        body: `
Dear ${lead.contact_person || lead.company_name},

We would like to introduce our premium export products.

Please let us know if you are interested.

Regards,
Export Manager
`,
      });

      await pool.query(
        `
UPDATE leads
SET
status='Contacted',
last_contacted=NOW(),
next_followup=NOW()+INTERVAL '4 days',
updated_at=NOW()
WHERE id=$1
`,
        [lead.id],
      );
    } catch (err) {
      console.log("Email failed:", lead.email, err.message);
    }
  }
});

// Friday 10 AM
cron.schedule("0 10 * * 5", async () => {
  console.log("FRIDAY FOLLOWUP JOB");

  const { rows } = await pool.query(`
SELECT *
FROM leads
WHERE status='Contacted'
AND next_followup <= NOW()
`);

  for (const lead of rows) {
    await sendEmail({
      toEmail: lead.email,

      subject: "Following up on our proposal",

      body: `
Dear ${lead.contact_person || lead.company_name},

I wanted to follow up on my previous email.

Please let us know if we can discuss further.

Regards,
Export Manager
`,
    });

    await pool.query(
      `
UPDATE leads
SET
followup_count = followup_count + 1,
next_followup = NOW()+INTERVAL '7 days',
updated_at=NOW()
WHERE id=$1
`,
      [lead.id],
    );
  }
});
