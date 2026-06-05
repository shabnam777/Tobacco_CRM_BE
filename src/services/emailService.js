const axios = require("axios");

async function sendEmail({ toEmail, subject, body, senderEmail, senderName }) {
  try {
    const provider = process.env.EMAIL_PROVIDER || "brevo";

    const fromEmail =
      senderEmail && senderEmail.trim() !== ""
        ? senderEmail
        : process.env.SENDER_EMAIL || "shabnrs@gmail.com";
    // const fromEmail = "onboarding@resend.dev";
    // const fromName = "Export Manager - Premium Tobacco India";
    const fromName =
      senderName && senderName.trim() !== ""
        ? senderName
        : process.env.SENDER_NAME || "Export Manager";

    // Replace placeholder in AI generated emails
    if (body.includes("[Your Name]")) {
      body = body.replace(/\[Your Name\]/g, fromName);
    }

    console.log("========== EMAIL DEBUG ==========");
    console.log("Provider:", provider);
    console.log("From:", fromEmail);
    console.log("From Name:", fromName);
    console.log("To:", toEmail);
    console.log("Subject:", subject);
    console.log("=================================");

    if (!toEmail) {
      throw new Error("Recipient email is required");
    }

    if (!subject) {
      throw new Error("Email subject is required");
    }

    if (!body) {
      throw new Error("Email body is required");
    }

    if (provider === "brevo") {
      return await sendBrevo({
        toEmail,
        subject,
        body,
        fromEmail,
        fromName,
      });
    }

    return await sendResend({
      toEmail,
      subject,
      body,
      fromEmail,
      fromName,
    });
  } catch (error) {
    console.log("SEND EMAIL ERROR:");

    if (error.response) {
      console.log("STATUS:", error.response.status);
      console.log("DATA:", error.response.data);
    } else {
      console.log(error.message);
    }

    throw error;
  }
}

async function sendResend({ toEmail, subject, body }) {
  try {
    const key = process.env.RESEND_API_KEY;

    if (!key) {
      throw new Error("RESEND_API_KEY not configured");
    }

    const payload = {
      from: "onboarding@resend.dev",
      to: [toEmail],
      subject: subject,
      text: body,
      html: body.replace(/\n/g, "<br>"),
    };

    console.log("RESEND PAYLOAD:", payload);

    const res = await axios.post("https://api.resend.com/emails", payload, {
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      timeout: 20000,
    });

    console.log("RESEND SUCCESS:", res.data);

    return res.data;
  } catch (error) {
    console.log("RESEND ERROR:");

    if (error.response) {
      console.log("STATUS:", error.response.status);
      console.log("DATA:", error.response.data);
    } else {
      console.log(error.message);
    }

    throw error;
  }
}

async function sendBrevo({ toEmail, subject, body, fromEmail, fromName }) {
  try {
    const key = process.env.BREVO_API_KEY;

    if (!key) {
      throw new Error("BREVO_API_KEY not configured");
    }

    console.log("FINAL SENDER:", fromEmail);
    console.log("FINAL NAME:", fromName);

    const payload = {
      sender: {
        name: fromName,
        email: fromEmail,
      },
      to: [
        {
          email: toEmail,
        },
      ],
      subject: subject,
      textContent: body,
      htmlContent: `<div style="font-family: Arial, sans-serif; background-color: #f5f5f5; padding: 30px;">
  
  <div style="max-width: 650px; margin: auto; background: #ffffff; border-radius: 10px; overflow: hidden; border: 1px solid #e5e5e5;">
    
    <!-- Header -->
    <br>
    <div style="background: #111827; padding: 25px; text-align: center;">
      <h1 style="color: #ffffff; margin: 0; font-size: 24px;">
        Premium Tobacco Exports India
      </h1>
      <p style="color: #d1d5db; margin-top: 8px; font-size: 14px;">
        Premium Indian Tobacco Exporters
      </p>
    </div> <div style="padding: 35px; color: #374151; line-height: 1.7; font-size: 15px;">
      ${body.replace(/\n/g, "<br><br>")}
    </div>
 <br>
    <!-- Footer -->
    <div style="background: #f9fafb; padding: 25px; border-top: 1px solid #e5e7eb;">
      
      <p style="margin: 0; font-size: 15px; font-weight: bold; color: #111827;">
        Export Manager
      </p>

      <p style="margin: 6px 0; color: #6b7280; font-size: 14px;">
        Premium Tobacco Exports India
      </p>

      <p style="margin: 6px 0; color: #6b7280; font-size: 14px;">
        India
      </p>

      <p style="margin-top: 15px; font-size: 12px; color: #9ca3af;">
        This email was sent for business communication purposes.
      </p>

    </div>
  </div>
</div>
`,
    };

    console.log("BREVO PAYLOAD:", payload);

    const res = await axios.post(
      "https://api.brevo.com/v3/smtp/email",
      payload,
      {
        headers: {
          "api-key": key,
          "Content-Type": "application/json",
          accept: "application/json",
        },
        timeout: 20000,
      },
    );

    console.log("BREVO SUCCESS:", res.data);

    return res.data;
  } catch (error) {
    console.log("BREVO ERROR:");

    if (error.response) {
      console.log("STATUS:", error.response.status);
      console.log("DATA:", error.response.data);
    } else {
      console.log(error.message);
    }

    throw error;
  }
}

module.exports = {
  sendEmail,
};
