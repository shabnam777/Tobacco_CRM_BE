const Groq = require("groq-sdk");

/**
 * Robustly extract JSON from LLM response
 * Handles: markdown fences, trailing text, single-item wrapping
 */
function extractJSON(raw) {
  if (!raw) return null;
  let text = raw.trim();

  // Remove ```json ... ``` or ``` ... ```
  text = text
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch (_) {}

  // Find first JSON array or object
  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      return JSON.parse(arrMatch[0]);
    } catch (_) {}
  }
  const objMatch = text.match(/\{[\s\S]*\}/);
  if (objMatch) {
    try {
      return JSON.parse(objMatch[0]);
    } catch (_) {}
  }
  return null;
}

function getGroqClient(apiKey) {
  const key = apiKey || process.env.GROQ_API_KEY;
  if (!key)
    throw new Error(
      "Groq API key not configured. Set GROQ_API_KEY in .env or app Settings.",
    );
  return new Groq({ apiKey: key });
}

/**
 * FIXED: Discover UAE tobacco importers via Groq
 * Returns guaranteed array, never empty if API works
 */
async function discoverImportersGroq(count = 10, groqKey = null) {
  const client = getGroqClient(groqKey);
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

  const systemPrompt = `You are a UAE B2B trade database expert. You provide realistic UAE company data.
CRITICAL: Respond ONLY with a valid JSON array. No explanation, no markdown, no extra text.
The array must contain exactly ${count} company objects.`;

  const userPrompt = `Generate ${count} UAE tobacco and FMCG import companies for B2B outreach by an Indian exporter.

Each object must have ALL these exact fields:
{
  "company_name": "Company Name Trading LLC",
  "contact_person": "Full Name",
  "email": "person@companydomain.ae",
  "phone": "+971-4-XXXXXXX",
  "whatsapp": "+9714XXXXXXX",
  "country": "UAE",
  "city": "Dubai",
  "website": "www.companydomain.ae",
  "trade_type": "Wholesale Distributor",
  "products": ["Tobacco", "Beedi"],
  "tags": ["tobacco", "wholesale"],
  "annual_turnover": "$1M-$5M",
  "employee_count": "20-50",
  "notes": "Brief 1-sentence description"
}

Cities to use: Dubai, Sharjah, Abu Dhabi, Ajman, Ras Al Khaimah
Trade types: Wholesale Distributor, Import-Export Company, General Trading, FMCG Distributor, Specialist Tobacco Trader

OUTPUT ONLY THE JSON ARRAY STARTING WITH [ AND ENDING WITH ]`;

  try {
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.8,
      max_tokens: 4000,
    });

    const raw = completion.choices[0]?.message?.content || "";
    const parsed = extractJSON(raw);

    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(normalizeImporter);
    }

    console.warn(
      "[Groq] JSON parse failed, using fallback. Raw:",
      raw.substring(0, 200),
    );
    return getStaticFallback(count);
  } catch (err) {
    console.error("[Groq Discovery Error]", err.message);
    throw new Error(`Groq discovery failed: ${err.message}`);
  }
}

/**
 * Validate importer with Groq
 */
async function validateImporterGroq(
  company,
  email,
  city,
  tradeType,
  groqKey = null,
) {
  const client = getGroqClient(groqKey);
  const model = process.env.GROQ_MODEL || "llama3-70b-8192";

  const prompt = `Analyze this UAE importer for an Indian tobacco exporter:
Company: ${company}
Email: ${email}
City: ${city || "UAE"}
Trade: ${tradeType || "General Trading"}

Return ONLY JSON (no markdown):
{"score":75,"analysis":"2-3 sentence assessment","recommendation":"Proceed","legitimacy":"High","outreach_potential":"High"}

Values: score=0-100, recommendation=Proceed/Hold/Revoke, legitimacy=High/Medium/Low/Suspicious, outreach_potential=High/Medium/Low`;

  try {
    const completion = await client.chat.completions.create({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 300,
    });

    const raw = completion.choices[0]?.message?.content || "";
    const parsed = extractJSON(raw);
    if (parsed && typeof parsed.score === "number") {
      return {
        score: parsed.score,
        analysis: parsed.analysis || "",
        recommendation: parsed.recommendation || "Hold",
        legitimacy: parsed.legitimacy || "Medium",
        outreach_potential: parsed.outreach_potential || "Medium",
        provider: "groq",
      };
    }
    return fallbackValidation(email, "groq");
  } catch (err) {
    console.error("[Groq Validate Error]", err.message);
    return fallbackValidation(email, "groq");
  }
}

/**
 * Generate cold email using Groq
 */
async function generateEmailGroq(
  companyName,
  contactPerson,
  templateType,
  senderName,
  senderCompany,
  groqKey = null,
) {
  const client = getGroqClient(groqKey);
  const model = process.env.GROQ_MODEL || "llama3-70b-8192";

  const templates = {
    "Cold Outreach": "a professional first-contact cold outreach email",
    "Premium Distributor Pitch": "a premium partnership pitch email",
    "Soft Followup": "a gentle non-pushy follow-up email",
    "Aggressive Sales Followup": "an assertive follow-up creating urgency",
    "Pricing-Focused Followup":
      "a pricing-led follow-up with competitive rates",
    "Sample Shipment Offer":
      "an offer for a complimentary product sample shipment",
    "MOQ Discussion": "an email discussing flexible minimum order quantities",
  };

  const desc = templates[templateType] || templates["Cold Outreach"];

  const prompt = `Write ${desc} from an Indian tobacco exporter to ${companyName} (contact: ${contactPerson || "Sir/Madam"}).
Products: Premium Indian Beedi, Natural Leaf Tobacco, Hookah Tobacco.
Sign off: ${senderName || "Export Manager"}, ${senderCompany || "Premium Tobacco Exports India"}.
Keep body under 280 words. Professional tone.

Return ONLY JSON (no markdown):
{"subject":"subject line here","body":"full email body here"}`;

  try {
    const completion = await client.chat.completions.create({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.75,
      max_tokens: 900,
    });

    const raw = completion.choices[0]?.message?.content || "";
    const parsed = extractJSON(raw);
    if (parsed && parsed.subject && parsed.body) {
      return { subject: parsed.subject, body: parsed.body, provider: "groq" };
    }
    return {
      subject: `Partnership Opportunity — ${companyName}`,
      body: raw,
      provider: "groq",
    };
  } catch (err) {
    throw new Error(`Groq email generation failed: ${err.message}`);
  }
}

/**
 * Generate followup options using Groq
 */
async function generateFollowupsGroq(
  companyName,
  contactPerson,
  daysSince,
  groqKey = null,
) {
  const types = [
    { type: "soft", label: "Soft Followup" },
    { type: "aggressive", label: "Aggressive Sales Followup" },
    { type: "pricing", label: "Pricing-Focused Followup" },
    { type: "sample", label: "Sample Shipment Offer" },
  ];

  const results = [];
  for (const t of types) {
    try {
      const email = await generateEmailGroq(
        companyName,
        contactPerson,
        t.label,
        null,
        null,
        groqKey,
      );
      results.push({ ...t, subject: email.subject, body: email.body });
    } catch (_) {
      results.push({
        ...t,
        subject: `Follow-up — ${companyName}`,
        body: `Dear ${contactPerson || "Sir/Madam"},\n\nI wanted to follow up on my previous message...`,
      });
    }
  }
  return results;
}

// ─── Helpers ──────────────────────────────────────────────────

function normalizeImporter(imp) {
  return {
    company_name: imp.company_name || imp.companyName || "Unknown Company",
    contact_person: imp.contact_person || imp.contactPerson || "",
    email: (imp.email || "").toLowerCase().trim(),
    phone: imp.phone || "",
    whatsapp: imp.whatsapp || imp.phone || "",
    country: imp.country || "UAE",
    city: imp.city || "Dubai",
    website: imp.website || "",
    trade_type: imp.trade_type || imp.tradeType || "General Trading",
    products: Array.isArray(imp.products) ? imp.products : [],
    tags: Array.isArray(imp.tags) ? imp.tags : ["tobacco"],
    annual_turnover: imp.annual_turnover || imp.annualTurnover || "",
    employee_count: imp.employee_count || imp.employeeCount || "",
    notes: imp.notes || "",
  };
}

function fallbackValidation(email, provider) {
  const isPersonal = /gmail|yahoo|hotmail|outlook/.test(email);
  return {
    score: isPersonal ? 25 : 65,
    analysis: isPersonal
      ? "Personal email detected. Low suitability for B2B outreach."
      : "Business email domain. Suitable for B2B outreach.",
    recommendation: isPersonal ? "Revoke" : "Hold",
    legitimacy: isPersonal ? "Low" : "Medium",
    outreach_potential: isPersonal ? "Low" : "Medium",
    provider: `${provider}_fallback`,
  };
}

function getStaticFallback(count) {
  const companies = [
    {
      company_name: "Gulf Trade Masters LLC",
      contact_person: "Ahmed Al Rashidi",
      email: "info@gulftradellc.ae",
      phone: "+971-4-3561234",
      whatsapp: "+97143561234",
      country: "UAE",
      city: "Dubai",
      website: "www.gulftradellc.ae",
      trade_type: "Wholesale Distributor",
      products: ["Tobacco", "Beedi"],
      tags: ["tobacco", "wholesale"],
      annual_turnover: "$2M-$5M",
      employee_count: "30-60",
      notes: "Active UAE tobacco distributor.",
    },
    {
      company_name: "Horizon General Trading LLC",
      contact_person: "Khalid Al Mansoori",
      email: "trade@horizontrading.ae",
      phone: "+971-6-5324891",
      whatsapp: "+97165324891",
      country: "UAE",
      city: "Sharjah",
      website: "www.horizontrading.ae",
      trade_type: "Import-Export Company",
      products: ["FMCG", "Tobacco"],
      tags: ["fmcg", "import"],
      annual_turnover: "$5M-$10M",
      employee_count: "50-100",
      notes: "Large volume FMCG importer.",
    },
    {
      company_name: "Desert Star Commodities",
      contact_person: "Omar Abdullah",
      email: "omar@desertstar.ae",
      phone: "+971-4-2298765",
      whatsapp: "+97142298765",
      country: "UAE",
      city: "Dubai",
      website: "www.desertstar.ae",
      trade_type: "General Trading",
      products: ["Consumer Goods", "Tobacco"],
      tags: ["general-trading"],
      annual_turnover: "$1M-$3M",
      employee_count: "20-40",
      notes: "Diversified UAE trader.",
    },
    {
      company_name: "Al Noor Tobacco Trading",
      contact_person: "Hassan Al Farsi",
      email: "contact@alnoortobacco.ae",
      phone: "+971-4-4521897",
      whatsapp: "+97144521897",
      country: "UAE",
      city: "Dubai",
      website: "www.alnoortobacco.ae",
      trade_type: "Specialist Tobacco Trader",
      products: ["Tobacco", "Beedi", "Hookah"],
      tags: ["tobacco-specialist"],
      annual_turnover: "$3M-$7M",
      employee_count: "25-50",
      notes: "Specialist tobacco business.",
    },
    {
      company_name: "Emirates Gold Trading FZE",
      contact_person: "Rashid Al Ketbi",
      email: "sales@emiratesgold.ae",
      phone: "+971-6-5621034",
      whatsapp: "+97165621034",
      country: "UAE",
      city: "Ajman",
      website: "www.emiratesgold.ae",
      trade_type: "Free Zone Re-exporter",
      products: ["FMCG", "Tobacco"],
      tags: ["free-zone", "re-export"],
      annual_turnover: "$5M-$15M",
      employee_count: "40-80",
      notes: "Free zone re-exporter for GCC.",
    },
    {
      company_name: "Pearl Coast General Trading",
      contact_person: "Fatima Al Zaabi",
      email: "procurement@pearlcoast.ae",
      phone: "+971-2-6742389",
      whatsapp: "+97126742389",
      country: "UAE",
      city: "Abu Dhabi",
      website: "www.pearlcoast.ae",
      trade_type: "FMCG Distributor",
      products: ["FMCG", "Consumer Goods"],
      tags: ["fmcg", "premium"],
      annual_turnover: "$10M+",
      employee_count: "100-200",
      notes: "Large Abu Dhabi FMCG distributor.",
    },
    {
      company_name: "Falcon Wings Trading LLC",
      contact_person: "Mohammed Al Suwaidi",
      email: "info@falconwings.ae",
      phone: "+971-4-3874521",
      whatsapp: "+97143874521",
      country: "UAE",
      city: "Dubai",
      website: "www.falconwings.ae",
      trade_type: "Wholesale Distributor",
      products: ["Tobacco", "Pan Masala", "Beedi"],
      tags: ["south-asian", "tobacco"],
      annual_turnover: "$500K-$2M",
      employee_count: "10-25",
      notes: "South Asian product specialist.",
    },
    {
      company_name: "Golden Crescent FMCG",
      contact_person: "Yusuf Al Zarooni",
      email: "yusuf@goldencresent.ae",
      phone: "+971-4-2671845",
      whatsapp: "+97142671845",
      country: "UAE",
      city: "Dubai",
      website: "www.goldencresent.ae",
      trade_type: "FMCG Distributor",
      products: ["FMCG", "Tobacco"],
      tags: ["fmcg", "wholesale"],
      annual_turnover: "$2M-$4M",
      employee_count: "35-70",
      notes: "FMCG distributor with wide retail network.",
    },
    {
      company_name: "Zafran Trade International",
      contact_person: "Saeed Bin Khalifa",
      email: "saeed@zafrantrade.ae",
      phone: "+971-4-8839021",
      whatsapp: "+97148839021",
      country: "UAE",
      city: "Dubai",
      website: "www.zafrantrade.ae",
      trade_type: "Import-Export Company",
      products: ["Spices", "Tobacco", "FMCG"],
      tags: ["south-asian", "importer"],
      annual_turnover: "$3M-$8M",
      employee_count: "30-60",
      notes: "Indian product specialist in UAE.",
    },
    {
      company_name: "Oasis Premium Distribution",
      contact_person: "Ali Al Muhairi",
      email: "ali@oasispremium.ae",
      phone: "+971-6-5873421",
      whatsapp: "+97165873421",
      country: "UAE",
      city: "Sharjah",
      website: "www.oasispremium.ae",
      trade_type: "Wholesale Distributor",
      products: ["Premium Tobacco", "Hookah", "Cigars"],
      tags: ["premium", "hookah"],
      annual_turnover: "$4M-$9M",
      employee_count: "45-90",
      notes: "Premium tobacco and hookah wholesale.",
    },
  ];
  return companies.slice(0, count).map(normalizeImporter);
}

module.exports = {
  discoverImportersGroq,
  validateImporterGroq,
  generateEmailGroq,
  generateFollowupsGroq,
};
