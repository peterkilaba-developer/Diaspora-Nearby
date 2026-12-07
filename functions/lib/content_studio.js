/**
 * Diaspora Nearby – Autonomous Multimedia Content Studio
 * 
 * Generates coordinated, multi-format daily content packs:
 * - Platform-tailored text (X, LinkedIn, Facebook, Instagram, YouTube, TikTok)
 * - Programmatic Branded SVG Graphic Cards (1080x1080 square for IG/FB/LI/X)
 * - YouTube Shorts & TikTok Video Storyboards with Voiceover Narration Scripts
 */

const axios = require("axios");
const fs = require("fs");
const path = require("path");

/**
 * Generate a complete multi-platform multimedia content pack using Gemini
 */
async function generateDailyContentPack({ topic = null } = {}) {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    throw new Error("GEMINI_API_KEY is required in functions/.env");
  }

  const prompt = `
You are the Creative Director for Diaspora Nearby (https://diasporanearby.com).
Founder: Peter Swai, who moved from Tanzania to the US in 1998 and lived across San Francisco, Santa Monica, DC, Phoenix, and Iowa — starting from zero in every new city until he built Diaspora Nearby so nobody from home ever feels alone abroad.

SINGLE CORE FOCUS (100% HUMAN NEARBY DISCOVERY — ZERO CRYPTO/LOAN/TOKEN JARGON):
Every post and video script MUST focus strictly on ONE core promise and its everyday human benefits:
"Discover and connect with people from your home country living right near you."

Associated everyday benefits you may highlight naturally:
1. TOWN/CITY & HOMETOWN DISCOVERY: See other diaspora members from your home country (and even your exact hometown like Arusha, Dar, Moshi, Nairobi, Lagos) nearby in your town or city — whether they live there or are just passing by.
2. REAL-TIME NEARBY ALERTS: Know when someone from home is nearby at the grocery store, university campus, airport, or neighborhood so you stop passing compatriots as strangers.
3. TRUSTED LOCAL HELP & RECOMMENDATIONS: Instantly message a neighbor nearby when you need a trusted doctor, mechanic, hair braider, roommate, immigration tip, home-country grocery store, or job referral — instead of getting buried in a 400-message WhatsApp chat.
4. NEVER STARTING FROM ZERO WHEN MOVING OR TRAVELING: Connect with compatriots already settled in a new city before you land, turn online acquaintances into real-life friends, and find local weekend hangouts & meetups.

CRITICAL GUARDRAILS:
1. NEVER mention cryptocurrency, tokens, $DIASPORA, blockchain, Base, DDI Loans, emergency funds, or invite codes. Those trigger spam/scam alarms in social feeds and diaspora groups.
2. Write like a real human talking to a friend — warm, relatable, culturally grounded, punchy, and shareable inside Facebook Groups and WhatsApp Groups.
3. End social posts with a Comment Roll-Call hook (e.g., "Comment your flag + city below to see who lives near you!").

Create a synchronized, high-impact DAILY MULTIMEDIA CONTENT PACK${topic ? ` focused on "${topic}"` : " on discovering and connecting with people from your home country nearby"}.

Return ONLY valid JSON matching this schema:
{
  "theme": "<Theme title>",
  "quoteCard": {
    "headline": "<Punchy relatable headline, 5-8 words max>",
    "bodyQuote": "<Memorable 1-2 sentence human message about discovering people from your home country nearby, max 25 words>",
    "subtext": "Peter Swai • Founder, Diaspora Nearby"
  },
  "textCopy": {
    "x": "<Punchy relatable tweet strictly under 235 chars with #DiasporaNearby #FindYourPeople>",
    "linkedIn": "<Authentic founder story LinkedIn post, 700-1100 chars, short paragraphs, CTA to diasporanearby.com/invite, #DiasporaNearby #FindYourPeople>",
    "facebook": "<Warm, shareable Facebook post, 350-550 chars, ending with a Comment Roll-Call asking for home country + city, #DiasporaNearby #FindYourPeople>",
    "instagramCaption": "<Relatable IG Reels/Feed caption with short hook + Comment your flag + city CTA, #DiasporaNearby #FindYourPeople #LivingAbroad>",
    "tikTokCaption": "<Short viral POV caption under 100 chars with #DiasporaNearby #FindYourPeople #LivingAbroad>"
  },
  "shortVideoStoryboard": {
    "title": "<Catchy 15-30s viral vertical video title with #Shorts>",
    "hook": "<0-3s relatable POV or pattern-interrupt visual & spoken hook>",
    "narrationScript": "<45-75 word conversational spoken script (15-30 seconds max) built to be forwarded in WhatsApp & Facebook groups>",
    "visualBeats": [
      "<Beat 1: 0-3s raw phone POV hook>",
      "<Beat 2: 3-12s relatable diaspora moment>",
      "<Beat 3: 12-22s real phone screen showing Diaspora Nearby compatriots & nearby alert>",
      "<Beat 4: 22-30s comment flag + city CTA>"
    ],
    "soundtrackMood": "Warm Afrobeats / Relatable Everyday Acoustic"
  },
  "hashtags": ["DiasporaNearby", "FindYourPeople", "LivingAbroad", "DiasporaLife", "HomeAwayFromHome"]
}
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${geminiApiKey}`;
  const response = await axios.post(
    url,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.75,
      },
    },
    { headers: { "Content-Type": "application/json" } }
  );

  const rawJson = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawJson) {
    throw new Error("Failed to receive content pack from Gemini AI.");
  }

  const pack = JSON.parse(rawJson);

  // Clean whitespace across generated text copy (no crypto/token hashtag injection)
  if (pack.textCopy) {
    for (const key of Object.keys(pack.textCopy)) {
      if (typeof pack.textCopy[key] === "string") {
        pack.textCopy[key] = enforceBaseBlockchainTerminology(pack.textCopy[key], false);
      }
    }
  }
  if (pack.quoteCard?.bodyQuote) {
    pack.quoteCard.bodyQuote = enforceBaseBlockchainTerminology(pack.quoteCard.bodyQuote, false);
  }

  // Generate branded SVG Graphic Card
  pack.quoteCard.svg = generateBrandedQuoteCardSvg(pack.quoteCard);

  return pack;
}

/**
 * Normalizes spacing cleanly without injecting token/blockchain hashtags into consumer outreach copy.
 * Export name retained for backwards compatibility.
 */
function enforceBaseBlockchainTerminology(text) {
  if (!text) return text;
  return String(text)
    .replace(/\s+#\$DIASPORA\b/gi, "")
    .replace(/\s+#BaseBlockchain\b/gi, "")
    .trim();
}

/**
 * Generate a clean, borderless 1080x1080 SVG graphic quote card focused on finding your people nearby.
 * Uses pure SVG <text>/<tspan> elements (no <foreignObject>) so it renders cleanly in all rasterizers.
 */
function generateBrandedQuoteCardSvg({ headline, bodyQuote, subtext }) {
  const escapeXml = (str) =>
    (str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");

  const cleanHeadline = escapeXml((headline || "FIND YOUR PEOPLE NEARBY").toUpperCase());
  const cleanSubtext = escapeXml(subtext || "Peter Swai • Founder, Diaspora Nearby");

  // Wrap bodyQuote into lines of ~36 chars for clean SVG <tspan> rendering
  const words = (bodyQuote || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let currentLine = "";
  for (const word of words) {
    if ((currentLine + " " + word).trim().length > 36 && currentLine.length > 0) {
      lines.push(currentLine.trim());
      currentLine = word;
    } else {
      currentLine = (currentLine + " " + word).trim();
    }
  }
  if (currentLine.trim().length > 0) {
    lines.push(currentLine.trim());
  }

  const tspans = lines
    .slice(0, 6)
    .map((line, idx) => `<tspan x="100" dy="${idx === 0 ? 0 : 54}">${escapeXml(line)}</tspan>`)
    .join("\n      ");

  return `<svg width="1080" height="1080" viewBox="0 0 1080 1080" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- Background Gradient -->
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B1612" />
      <stop offset="50%" stop-color="#10211B" />
      <stop offset="100%" stop-color="#07100D" />
    </linearGradient>

    <!-- Warm Accent Gradient -->
    <linearGradient id="warmGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#F59E0B" />
      <stop offset="100%" stop-color="#FBBF24" />
    </linearGradient>

    <!-- Soft Glow Filter -->
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="60" result="blur" />
      <feComposite in="SourceGraphic" in2="blur" operator="over" />
    </filter>
  </defs>

  <!-- Canvas Background -->
  <rect width="1080" height="1080" fill="url(#bgGrad)" />

  <!-- Ambient Glow Elements -->
  <circle cx="900" cy="150" r="240" fill="#2E9E6B" opacity="0.20" filter="url(#glow)" />
  <circle cx="150" cy="950" r="280" fill="#E5933A" opacity="0.16" filter="url(#glow)" />

  <!-- Top Header Pill (Borderless Opacity Fill) -->
  <g transform="translate(100, 110)">
    <rect width="280" height="48" rx="24" fill="#FFFFFF" opacity="0.08" />
    <circle cx="28" cy="24" r="8" fill="#2E9E6B" />
    <text x="50" y="31" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#E2E8F0" letter-spacing="2">DIASPORA NEARBY</text>
  </g>

  <!-- Right Pill: Find Your People Nearby -->
  <g transform="translate(700, 110)">
    <rect width="280" height="48" rx="24" fill="#E5933A" opacity="0.14" />
    <circle cx="28" cy="24" r="8" fill="#E5933A" />
    <text x="48" y="30" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#FBBF24" letter-spacing="1">FIND YOUR PEOPLE</text>
  </g>

  <!-- Main Headline -->
  <text x="100" y="290" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="900" fill="url(#warmGrad)" letter-spacing="1">
    ${cleanHeadline}
  </text>

  <!-- Quote Mark Icon -->
  <text x="100" y="410" font-family="Georgia, serif" font-size="110" fill="#2E9E6B" opacity="0.5">“</text>

  <!-- Body Quote (Multi-line pure SVG text) -->
  <text x="100" y="470" font-family="Arial, Helvetica, sans-serif" font-size="36" font-weight="500" fill="#F8FAFC">
      ${tspans}
  </text>

  <!-- Author Signature & Title -->
  <g transform="translate(100, 890)">
    <circle cx="36" cy="36" r="36" fill="#2E9E6B" opacity="0.22" />
    <text x="36" y="44" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="800" fill="#4ADE80" text-anchor="middle">PS</text>
    <text x="96" y="32" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#FFFFFF">Peter Swai</text>
    <text x="96" y="58" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="500" fill="#94A3B8">${cleanSubtext}</text>
  </g>

  <!-- Web & App Callout Bottom Right -->
  <g transform="translate(730, 905)">
    <text x="250" y="24" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="700" fill="#F59E0B" text-anchor="end">diasporanearby.com</text>
    <text x="250" y="48" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="500" fill="#94A3B8" text-anchor="end">Android • iPhone (TestFlight) • Web</text>
  </g>
</svg>`;
}

module.exports = {
  generateDailyContentPack,
  generateBrandedQuoteCardSvg,
  enforceBaseBlockchainTerminology,
};
