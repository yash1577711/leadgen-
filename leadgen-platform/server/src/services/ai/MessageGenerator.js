'use strict';

/**
 * MessageGenerator — produces personalised outreach messages.
 *
 * Priority order:
 *  1. If a templateId is provided, load that template.
 *  2. If no templateId, look for the channel's default active template in DB.
 *  3. If template.useAI = false → fill {variable} placeholders directly (no API call).
 *  4. If template.useAI = true  → send template.trainingExamples as few-shot to Claude.
 *  5. If no template at all → use built-in Claude prompt (legacy behaviour).
 */

const Anthropic = require('@anthropic-ai/sdk');
const { retry } = require('../../utils/retryHelper');

let logger;
try { logger = require('../../config/logger'); }
catch (_) {
  logger = {
    info:  (...a) => console.info('[MessageGenerator]', ...a),
    warn:  (...a) => console.warn('[MessageGenerator]', ...a),
    error: (...a) => console.error('[MessageGenerator]', ...a),
  };
}

const MODEL        = 'claude-sonnet-4-6';
const VALID_CHANNELS = ['sms', 'email', 'whatsapp'];

// ---------------------------------------------------------------------------
// Variable substitution helper
// ---------------------------------------------------------------------------

/**
 * Replaces {variable} placeholders in a string with values from lead.
 * Unknown placeholders are left as-is.
 */
function fillVariables(template, lead) {
  const vars = {
    businessName: lead.businessName || 'your business',
    ownerName:    lead.ownerName    || 'there',
    city:         lead.city         || 'your area',
    category:     lead.category     || 'business',
    phone:        lead.phone        || '',
    website:      lead.website      || '',
    source:       lead.source       || '',
  };
  let result = template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
  );
  // Clean up any double-spaces or double-commas from empty optional fields
  result = result.replace(/[ \t]{2,}/g, ' ').replace(/,\s*,/g, ',').trim();
  return result;
}

// ---------------------------------------------------------------------------
// Default built-in prompts (used when no template is configured)
// ---------------------------------------------------------------------------

function buildDefaultPrompt(lead, channel) {
  const lines = [];
  if (lead.businessName) lines.push(`Business Name: ${lead.businessName}`);
  if (lead.ownerName)    lines.push(`Owner: ${lead.ownerName}`);
  if (lead.category)     lines.push(`Category: ${lead.category}`);
  if (lead.city)         lines.push(`City: ${lead.city}`);
  if (lead.website)      lines.push(`Website: ${lead.website}`);
  const businessInfo = lines.join('\n') || 'No specific business details available.';

  switch (channel) {
    case 'sms':
      return `You are crafting a sales outreach SMS targeting an Indian small business owner.

Business info:
${businessInfo}

Write a casual, friendly SMS in Hinglish (natural mix of Hindi and English) to introduce our digital marketing and automation services.

Hard rules:
- Total length MUST be 160 characters or fewer
- Casual tone — like texting a friend
- Mix Hindi and English naturally
- End with a short call-to-action
- NO subject line

Reply with ONLY the SMS text. Nothing else.`;

    case 'email':
      return `You are writing a professional sales outreach email targeting an Indian small business owner.

Business info:
${businessInfo}

Write an email to introduce our digital marketing and automation services.

Rules:
- Professional yet warm tone
- Personalise to their business/category
- Subject line: compelling, under 60 characters
- Body: 3–4 short paragraphs, under 200 words
- End with clear call-to-action

Reply in this EXACT format:
SUBJECT: <subject line>
BODY:
<email body>`;

    case 'whatsapp':
      return `You are writing a WhatsApp outreach message targeting an Indian small business owner.

Business info:
${businessInfo}

Write a conversational WhatsApp message to introduce our digital marketing and automation services.

Hard rules:
- EXACTLY 4 lines — no more, no less
- Friendly and conversational
- 1–2 simple emojis max
- Last line must be a question inviting a reply

Reply with ONLY the 4-line message.`;

    default:
      throw new Error(`Unknown channel: "${channel}"`);
  }
}

// ---------------------------------------------------------------------------
// Static fallback messages (used when AI is unavailable)
// ---------------------------------------------------------------------------

function buildStaticFallback(lead, channel) {
  const name = lead.businessName || lead.ownerName || 'there';
  const city = lead.city ? ` in ${lead.city}` : '';

  switch (channel) {
    case 'sms':
      return {
        message: `Hi ${name}! Hum aapke business${city} ko online grow karne mein help kar sakte hain. Free demo ke liye reply karein! - LeadGen`,
      };
    case 'whatsapp':
      return {
        message: `Hi ${name}! 👋\nAapke business ko online grow karna chahte hain?\nHum digital marketing & automation tools offer karte hain.\nFree demo ke liye reply karein — kya aap interested hain?`,
      };
    case 'email':
    default:
      return {
        subject: `Grow ${name}'s business with automation`,
        message: `<p>Hi ${name},</p>
<p>We help businesses like yours${city} grow faster with smart automation and digital marketing tools.</p>
<p>Our platform can help you:</p>
<ul>
  <li>Reach more customers automatically</li>
  <li>Save time on follow-ups</li>
  <li>Track leads and conversions</li>
</ul>
<p>Would you be open to a quick 15-minute demo? Reply to this email and we'll set it up.</p>
<p>Best regards,<br/>LeadGen Platform Team</p>`,
      };
  }
}

// ---------------------------------------------------------------------------
// Template-based prompt builders
// ---------------------------------------------------------------------------

/**
 * Builds a Claude prompt that uses the template's training examples as few-shot.
 */
function buildTrainedPrompt(lead, channel, template) {
  const lines = [];
  if (lead.businessName) lines.push(`Business: ${lead.businessName}`);
  if (lead.ownerName)    lines.push(`Owner: ${lead.ownerName}`);
  if (lead.category)     lines.push(`Category: ${lead.category}`);
  if (lead.city)         lines.push(`City: ${lead.city}`);
  if (lead.website)      lines.push(`Website: ${lead.website}`);
  const businessInfo = lines.join('\n') || 'No specific business details.';

  const systemPrompt = template.systemInstruction ||
    `You generate ${channel} outreach messages for an Indian lead generation platform. ` +
    `Match EXACTLY the style, tone, length, and language of the examples below.`;

  const examples = (template.trainingExamples || []).slice(0, 8).map((ex, i) => ({
    role:    i % 2 === 0 ? 'user' : 'assistant',
    content: i % 2 === 0
      ? `Write a ${channel} message for: ${ex.context || 'a small business'}`
      : ex.message,
  }));

  // Build final user message
  const userMsg = `Write a ${channel} message for:\n${businessInfo}\n\n` +
    (channel === 'email'
      ? 'Reply as:\nSUBJECT: <subject>\nBODY:\n<body>'
      : 'Reply with ONLY the message text.');

  return { systemPrompt, messages: [...examples, { role: 'user', content: userMsg }] };
}

// ---------------------------------------------------------------------------
// Template loader
// ---------------------------------------------------------------------------

async function loadTemplate(channel, templateId) {
  try {
    const OutreachTemplate = require('../../models/OutreachTemplate.model');
    if (templateId) {
      const t = await OutreachTemplate.findById(templateId).lean();
      if (t && t.isActive) return t;
    }
    // Try channel-specific default, then 'all'-channel default
    return await OutreachTemplate.findOne({
      channel:   { $in: [channel, 'all'] },
      isDefault: true,
      isActive:  true,
    }).sort({ channel: 1 }).lean(); // 'all' sorts after 'sms'/'email'/'whatsapp'
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * @param {object} lead
 * @param {string} channel  - 'sms' | 'email' | 'whatsapp'
 * @param {string} [templateId]  - optional MongoDB ObjectId to use a specific template
 * @returns {Promise<{ subject?: string, message: string }>}
 */
async function generateOutreachMessage(lead, channel, templateId = null) {
  if (!lead) throw new Error('lead is required');
  const ch = (channel || '').toLowerCase().trim();
  if (!VALID_CHANNELS.includes(ch)) {
    throw new Error(`Invalid channel "${channel}". Must be one of: ${VALID_CHANNELS.join(', ')}`);
  }

  const leadLabel = String(lead._id || lead.businessName || 'unknown');

  // ── Step 1: Try to load a template ────────────────────────────────────────
  const template = await loadTemplate(ch, templateId);

  // ── Step 2: Direct template (no AI) ───────────────────────────────────────
  if (template && !template.useAI) {
    const message = fillVariables(template.body, lead);
    const subject = template.subject
      ? fillVariables(template.subject, lead)
      : 'Exciting Opportunity for Your Business';

    logger.info(`[MessageGenerator] Direct template used | lead: ${leadLabel} | template: ${template.name}`);

    return ch === 'email' ? { subject, message } : { message };
  }

  // ── Step 3: AI call (either trained or default prompt) ────────────────────
  const client    = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const maxTokens = ch === 'sms' ? 80 : ch === 'whatsapp' ? 200 : 500;

  let rawText;

  if (template && template.useAI && template.trainingExamples?.length > 0) {
    // Trained prompt mode
    const { systemPrompt, messages } = buildTrainedPrompt(lead, ch, template);
    logger.info(`[MessageGenerator] AI+training used | lead: ${leadLabel} | template: ${template.name}`);

    rawText = await retry(async () => {
      const resp = await client.messages.create({
        model: MODEL,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages,
      });
      const text = resp?.content?.[0]?.text;
      if (!text) throw new Error('Empty response from Anthropic');
      return text;
    }, { retries: 3, delay: 1000, backoff: 2 });

  } else {
    // Default built-in prompt
    const prompt = buildDefaultPrompt(lead, ch);
    logger.info(`[MessageGenerator] Default AI prompt | lead: ${leadLabel} | channel: ${ch}`);

    try {
      rawText = await retry(async () => {
        const resp = await client.messages.create({
          model: MODEL,
          max_tokens: maxTokens,
          messages: [{ role: 'user', content: prompt }],
        });
        const text = resp?.content?.[0]?.text;
        if (!text) throw new Error('Empty response from Anthropic');
        return text;
      }, { retries: 3, delay: 1000, backoff: 2 });
    } catch (aiErr) {
      // AI unavailable (out of credits, network error, etc.) — use static fallback
      logger.warn(`[MessageGenerator] AI unavailable, using static fallback | ${aiErr.message.slice(0, 80)}`);
      return buildStaticFallback(lead, ch);
    }
  }

  // ── Step 4: Parse and return ──────────────────────────────────────────────
  const text = rawText.trim();
  let result;

  if (ch === 'email') {
    const subjectMatch = text.match(/^SUBJECT:\s*(.+)/im);
    const bodyMatch    = text.match(/^BODY:\s*([\s\S]+)/im);
    result = {
      subject: subjectMatch ? subjectMatch[1].trim() : 'Exciting Opportunity for Your Business',
      message: bodyMatch    ? bodyMatch[1].trim()    : text,
    };
  } else {
    result = { message: text };
  }

  if (ch === 'sms' && result.message.length > 160) {
    logger.warn(`[MessageGenerator] SMS truncated (${result.message.length} → 160)`);
    result.message = result.message.substring(0, 157) + '...';
  }

  logger.info(`[MessageGenerator] Done | lead: ${leadLabel} | channel: ${ch}`);
  return result;
}

module.exports = { generateOutreachMessage };
