/**
 * Diaspora Nearby – Autonomous Social Media & Founder Authority Module
 * 
 * Manages automated and on-demand publishing across X (Twitter) and LinkedIn
 * on behalf of Peter Swai and the Diaspora Nearby ecosystem.
 * 
 * Features:
 * - Direct X API v2 posting (OAuth 1.0a User Context)
 * - X Thread chaining (multi-part sequential tweets)
 * - LinkedIn Personal and Organization (Company Page 112722655) publishing
 * - AI Content Generation Engine powered by Gemini & NVIDIA tuned for Diaspora Nearby
 * - Daily scheduled cron publishing & audit logging
 */

const { functions, admin, db } = require("./shared");
const { TwitterApi } = require("twitter-api-v2");
const axios = require("axios");

// ── Environment & Firestore Config Fallback ──
let _socialConfigLoaded = false;
async function ensureSocialConfigEnv() {
  if (_socialConfigLoaded && process.env.X_API_KEY && process.env.GEMINI_API_KEY) {
    return;
  }
  try {
    const doc = await db.collection("_internalConfig").doc("social").get();
    if (doc.exists) {
      const d = doc.data() || {};
      const map = {
        X_API_KEY: d.xApiKey,
        X_API_KEY_SECRET: d.xApiSecret,
        X_ACCESS_TOKEN: d.xAccessToken,
        X_ACCESS_TOKEN_SECRET: d.xAccessSecret,
        X_BUSINESS_API_KEY: d.xBusinessApiKey,
        X_BUSINESS_API_KEY_SECRET: d.xBusinessApiSecret,
        X_BUSINESS_ACCESS_TOKEN: d.xBusinessAccessToken,
        X_BUSINESS_ACCESS_TOKEN_SECRET: d.xBusinessAccessSecret,
        GEMINI_API_KEY: d.geminiApiKey,
        NVIDIA_API_KEY: d.nvidiaApiKey,
        META_APP_ID: d.metaAppId,
        META_PAGE_ID: d.metaPageId,
        META_IG_ACCOUNT_ID: d.metaIgAccountId,
        META_PAGE_ACCESS_TOKEN: d.metaPageAccessToken,
        LINKEDIN_CLIENT_ID: d.linkedInClientId,
        LINKEDIN_CLIENT_SECRET: d.linkedInClientSecret,
        LINKEDIN_ORG_CLIENT_ID: d.linkedInOrgClientId,
        LINKEDIN_ORG_CLIENT_SECRET: d.linkedInOrgClientSecret,
        LINKEDIN_ORG_ID: d.linkedInOrgId,
        LINKEDIN_ACCESS_TOKEN: d.linkedInAccessToken,
        LINKEDIN_ORG_ACCESS_TOKEN: d.linkedInOrgAccessToken,
        LINKEDIN_MEMBER_SUB: d.linkedInMemberSub,
      };
      for (const [envKey, val] of Object.entries(map)) {
        if (!process.env[envKey] && val) {
          process.env[envKey] = String(val);
        }
      }
      _socialConfigLoaded = true;
    }
  } catch (err) {
    console.warn("Could not load _internalConfig/social fallback:", err.message);
  }
}

function getXClient(accountType = "personal") {
  const isBusiness = accountType === "business";
  const apiKey = isBusiness
    ? process.env.X_BUSINESS_API_KEY || process.env.X_API_KEY
    : process.env.X_API_KEY;
  const apiSecret = isBusiness
    ? process.env.X_BUSINESS_API_KEY_SECRET || process.env.X_API_KEY_SECRET
    : process.env.X_API_KEY_SECRET;
  const accessToken = isBusiness
    ? process.env.X_BUSINESS_ACCESS_TOKEN
    : process.env.X_ACCESS_TOKEN;
  const accessSecret = isBusiness
    ? process.env.X_BUSINESS_ACCESS_TOKEN_SECRET
    : process.env.X_ACCESS_TOKEN_SECRET;

  if (!apiKey || !apiSecret || !accessToken || !accessSecret) {
    throw new Error(
      `X API credentials (${accountType}) missing in environment (.env or _internalConfig/social)`
    );
  }

  return new TwitterApi({
    appKey: apiKey,
    appSecret: apiSecret,
    accessToken: accessToken,
    accessSecret: accessSecret,
  });
}

// ── Rate Limit Check ──
async function checkXRateLimit(maxPerDay = 50) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const snapshot = await db.collection("_socialXPosts")
    .where("postedAt", ">=", today)
    .get();

  if (snapshot.size >= maxPerDay) {
    throw new Error(`Daily X rate limit reached (${snapshot.size}/${maxPerDay} posts today).`);
  }
  return snapshot.size;
}

// ── Core Post to X (Personal + Optional Business Account) ──
async function postTweet(text, inReplyToId = null, options = {}) {
  await ensureSocialConfigEnv();

  if (!text || text.trim().length === 0) {
    throw new Error("Tweet text cannot be empty.");
  }

  const cleanText = text.trim();
  if (cleanText.length > 280) {
    throw new Error(`Tweet exceeds 280 characters (${cleanText.length}/280).`);
  }

  await checkXRateLimit(50);

  const accountType = options.accountType || "personal";
  const client = getXClient(accountType);
  const payload = { text: cleanText };
  if (inReplyToId) {
    payload.reply = { in_reply_to_tweet_id: inReplyToId };
  }

  const result = await client.v2.tweet(payload);
  const tweetId = result.data.id;
  const tweetUrl = `https://x.com/i/status/${tweetId}`;

  // Also cross-post to Business X account if configured and not already in business mode
  let businessTweetUrl = null;
  let businessTweetId = null;
  if (
    accountType === "personal" &&
    options.postToBusiness !== false &&
    process.env.X_BUSINESS_ACCESS_TOKEN &&
    process.env.X_BUSINESS_ACCESS_TOKEN_SECRET &&
    process.env.X_BUSINESS_ACCESS_TOKEN !== process.env.X_ACCESS_TOKEN
  ) {
    try {
      const bizClient = getXClient("business");
      const bizRes = await bizClient.v2.tweet({ text: cleanText });
      businessTweetId = bizRes.data.id;
      businessTweetUrl = `https://x.com/i/status/${businessTweetId}`;
    } catch (bizErr) {
      console.warn("X Business cross-post warning:", bizErr.message);
    }
  }

  // Log to Firestore
  await db.collection("_socialXPosts").add({
    tweetId,
    tweetUrl,
    businessTweetId,
    businessTweetUrl,
    text: cleanText,
    inReplyToId: inReplyToId || null,
    accountType,
    postedAt: admin.firestore.FieldValue.serverTimestamp(),
    author: accountType === "business" ? "Diaspora Nearby" : "Peter Swai | Diaspora Nearby",
  });

  return {
    success: true,
    tweetId,
    tweetUrl,
    businessTweetId,
    businessTweetUrl,
    text: cleanText,
  };
}

// ── Post Sequential X Thread ──
async function postThread(tweetsArray) {
  await ensureSocialConfigEnv();

  if (!Array.isArray(tweetsArray) || tweetsArray.length === 0) {
    throw new Error("Thread must contain an array of tweet texts.");
  }

  const posted = [];
  let previousTweetId = null;

  for (let i = 0; i < tweetsArray.length; i++) {
    const text = tweetsArray[i].trim();
    const res = await postTweet(text, previousTweetId, { postToBusiness: i === 0 });
    posted.push(res);
    previousTweetId = res.tweetId;
    // Small delay to ensure order and avoid momentary burst limits
    await new Promise((r) => setTimeout(r, 1200));
  }

  return {
    success: true,
    totalTweets: posted.length,
    firstTweetUrl: posted[0].tweetUrl,
    thread: posted,
  };
}

// ── Core Post to LinkedIn (Personal Profile + Company Page) ──
async function postToLinkedIn(text, options = {}) {
  await ensureSocialConfigEnv();

  if (!text || text.trim().length === 0) {
    throw new Error("LinkedIn post text cannot be empty.");
  }

  const cleanText = text.trim();
  if (cleanText.length > 3000) {
    throw new Error(`LinkedIn post exceeds 3000 characters (${cleanText.length}/3000).`);
  }

  // 1. Fetch OAuth token from Firestore config (or fallback to env vars)
  let accessToken = process.env.LINKEDIN_ACCESS_TOKEN || null;
  let orgAccessToken = process.env.LINKEDIN_ORG_ACCESS_TOKEN || null;
  let memberSub = process.env.LINKEDIN_MEMBER_SUB || null;

  const configDoc = await db.collection("_internalConfig").doc("linkedin").get();
  if (configDoc.exists) {
    const data = configDoc.data();
    accessToken = data.accessToken || accessToken;
    orgAccessToken = data.orgAccessToken || orgAccessToken;
    memberSub = data.memberSub || memberSub;
    const expiresAt = data.expiresAt;
    const expiry = expiresAt?.toDate ? expiresAt.toDate() : (expiresAt ? new Date(expiresAt) : null);

    // Attempt silent auto-refresh if expired and refreshToken is present
    if (expiry && expiry < new Date()) {
      const refreshToken = data.refreshToken || process.env.LINKEDIN_REFRESH_TOKEN;
      const clientId = process.env.LINKEDIN_CLIENT_ID;
      const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;

      if (refreshToken && clientId && clientSecret) {
        console.log("🔄 LinkedIn access token expired — attempting silent refresh...");
        try {
          const refreshRes = await axios.post(
            "https://www.linkedin.com/oauth/v2/accessToken",
            null,
            {
              params: {
                grant_type: "refresh_token",
                refresh_token: refreshToken,
                client_id: clientId,
                client_secret: clientSecret,
              },
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
            }
          );

          const {
            access_token: newAccessToken,
            expires_in: expiresIn,
            refresh_token: newRefreshToken,
          } = refreshRes.data;
          const newExpiry = new Date(Date.now() + (expiresIn || 5184000) * 1000);
          accessToken = newAccessToken;

          await db.collection("_internalConfig").doc("linkedin").set(
            {
              accessToken: newAccessToken,
              expiresAt: newExpiry,
              ...(newRefreshToken ? { refreshToken: newRefreshToken } : {}),
              lastRefreshedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          console.log(`✅ LinkedIn token refreshed silently. New expiry: ${newExpiry.toISOString()}`);
        } catch (refreshErr) {
          throw new Error(
            `LinkedIn access token expired and refresh failed: ${
              refreshErr.response?.data?.error_description || refreshErr.message
            }`
          );
        }
      } else {
        throw new Error("LinkedIn access token expired. Re-authentication required.");
      }
    }
  }

  if (!accessToken) {
    throw new Error(
      "LinkedIn account not connected in Firestore _internalConfig/linkedin (or LINKEDIN_ACCESS_TOKEN in .env)."
    );
  }

  // Resolve memberSub via /v2/userinfo or /v2/me if we have an accessToken but no memberSub yet
  if (!memberSub) {
    try {
      const profileRes = await axios.get("https://api.linkedin.com/v2/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      memberSub = profileRes.data?.sub;
      if (memberSub) {
        await db.collection("_internalConfig").doc("linkedin").set(
          {
            accessToken,
            memberSub,
            memberName: profileRes.data?.name || "Peter Swai",
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (_uErr) {
      try {
        const meRes = await axios.get("https://api.linkedin.com/v2/me", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        memberSub = meRes.data?.id;
        if (memberSub) {
          const name = [meRes.data?.localizedFirstName, meRes.data?.localizedLastName]
            .filter(Boolean)
            .join(" ") || "Peter Swai";
          await db.collection("_internalConfig").doc("linkedin").set(
            {
              accessToken,
              memberSub,
              memberName: name,
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }
      } catch (meErr) {
        console.warn("Could not auto-resolve LinkedIn memberSub:", meErr.response?.data || meErr.message);
      }
    }
  }

  // 2. Post to Personal Profile (if memberSub is available)
  let postId = "unknown";
  let postUrl = null;
  const baseShareContent = {
    "com.linkedin.ugc.ShareContent": {
      shareCommentary: { text: cleanText },
      shareMediaCategory: "NONE",
    },
  };

  if (memberSub) {
    const postPayload = {
      author: `urn:li:person:${memberSub}`,
      lifecycleState: "PUBLISHED",
      specificContent: baseShareContent,
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    };

    const personalRes = await axios.post("https://api.linkedin.com/v2/ugcPosts", postPayload, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Restli-Protocol-Version": "2.0.0",
      },
    });

    postId = personalRes.headers["x-restli-id"] || personalRes.data?.id || "unknown";
    postUrl = `https://www.linkedin.com/feed/update/${postId}`;
  }

  // 3. Cross-post to Organization (Diaspora Nearby Company Page) if configured
  const orgId = process.env.LINKEDIN_ORG_ID || "112722655";
  const effectiveOrgToken = orgAccessToken || accessToken;
  let orgPostUrl = null;
  if (options.postToOrg !== false && orgId && effectiveOrgToken) {
    try {
      const orgPayload = {
        author: `urn:li:organization:${orgId}`,
        lifecycleState: "PUBLISHED",
        specificContent: baseShareContent,
        visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
      };
      const orgRes = await axios.post("https://api.linkedin.com/v2/ugcPosts", orgPayload, {
        headers: {
          Authorization: `Bearer ${effectiveOrgToken}`,
          "Content-Type": "application/json",
          "X-Restli-Protocol-Version": "2.0.0",
        },
      });
      const orgPostId = orgRes.headers["x-restli-id"] || orgRes.data?.id || "unknown";
      orgPostUrl = `https://www.linkedin.com/feed/update/${orgPostId}`;
      if (!postUrl) {
        postId = orgPostId;
        postUrl = orgPostUrl;
      }
    } catch (orgErr) {
      console.warn("LinkedIn organization cross-post error:", orgErr.response?.data?.message || orgErr.message);
      if (!postUrl) {
        throw orgErr;
      }
    }
  }

  // Log to Firestore
  await db.collection("_socialLinkedInPosts").add({
    postId,
    postUrl,
    orgPostUrl,
    text: cleanText,
    postedAt: admin.firestore.FieldValue.serverTimestamp(),
    author: memberSub || `organization:${orgId}`,
  });

  return { success: true, postId, postUrl, orgPostUrl };
}

/**
 * Helper: Uploads a remote MP4 video binary to LinkedIn for a given owner URN and publishes a UGC video post.
 */
async function uploadAndPostLinkedInVideoForOwner({ ownerUrn, accessToken, videoBuffer, text, title }) {
  const regRes = await axios.post(
    "https://api.linkedin.com/v2/assets?action=registerUpload",
    {
      registerUploadRequest: {
        recipes: ["urn:li:digitalmediaRecipe:feedshare-video"],
        owner: ownerUrn,
        serviceRelationships: [
          { relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" },
        ],
      },
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Restli-Protocol-Version": "2.0.0",
      },
    }
  );

  const assetUrn = regRes.data?.value?.asset;
  const uploadUrl =
    regRes.data?.value?.uploadMechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"]?.uploadUrl;
  if (!assetUrn || !uploadUrl) {
    throw new Error("LinkedIn registerUpload did not return assetUrn/uploadUrl.");
  }

  await axios.put(uploadUrl, videoBuffer, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/octet-stream",
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 120000,
  });

  // Brief wait for LinkedIn media ingestion
  await new Promise((r) => setTimeout(r, 4000));

  const postPayload = {
    author: ownerUrn,
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text },
        shareMediaCategory: "VIDEO",
        media: [
          {
            status: "READY",
            description: { text: String(title || "Diaspora Nearby").slice(0, 200) },
            media: assetUrn,
            title: { text: String(title || "Find Your People Nearby").slice(0, 200) },
          },
        ],
      },
    },
    visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
  };

  const pubRes = await axios.post("https://api.linkedin.com/v2/ugcPosts", postPayload, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "X-Restli-Protocol-Version": "2.0.0",
    },
  });

  const postId = pubRes.headers["x-restli-id"] || pubRes.data?.id || "unknown";
  return { postId, postUrl: `https://www.linkedin.com/feed/update/${postId}` };
}

/**
 * Publishes a native MP4 video post to BOTH Peter Swai's Personal LinkedIn Profile
 * and the Diaspora Nearby Company Page (Org 112722655).
 */
async function postVideoToLinkedIn({ videoUrl, text, title = "Find Your People Nearby", postToOrg = true }) {
  await ensureSocialConfigEnv();
  const cleanText = String(text || "").trim();
  if (!videoUrl || !cleanText) {
    throw new Error("videoUrl and text are required for postVideoToLinkedIn.");
  }

  const configDoc = await db.collection("_internalConfig").doc("linkedin").get();
  const data = configDoc.exists ? configDoc.data() || {} : {};
  const accessToken = data.accessToken || process.env.LINKEDIN_ACCESS_TOKEN || null;
  const orgAccessToken = data.orgAccessToken || process.env.LINKEDIN_ORG_ACCESS_TOKEN || null;
  const memberSub = data.memberSub || process.env.LINKEDIN_MEMBER_SUB || null;
  const orgId = process.env.LINKEDIN_ORG_ID || "112722655";

  if (!accessToken) {
    throw new Error("LinkedIn access token not connected in Firestore _internalConfig/linkedin.");
  }

  const videoRes = await axios.get(videoUrl, { responseType: "arraybuffer", timeout: 60000 });
  const videoBuffer = Buffer.from(videoRes.data);

  let personalResult = null;
  let orgResult = null;

  if (memberSub) {
    try {
      personalResult = await uploadAndPostLinkedInVideoForOwner({
        ownerUrn: `urn:li:person:${memberSub}`,
        accessToken,
        videoBuffer,
        text: cleanText,
        title,
      });
    } catch (pErr) {
      personalResult = { error: pErr.response?.data?.message || pErr.message };
    }
  }

  if (postToOrg && orgId && (orgAccessToken || accessToken)) {
    try {
      orgResult = await uploadAndPostLinkedInVideoForOwner({
        ownerUrn: `urn:li:organization:${orgId}`,
        accessToken: orgAccessToken || accessToken,
        videoBuffer,
        text: cleanText,
        title,
      });
    } catch (oErr) {
      orgResult = { error: oErr.response?.data?.message || oErr.message };
    }
  }

  const primaryUrl = personalResult?.postUrl || orgResult?.postUrl || null;
  if (primaryUrl) {
    await db.collection("_socialLinkedInPosts").add({
      postId: personalResult?.postId || orgResult?.postId || "video",
      postUrl: personalResult?.postUrl || null,
      orgPostUrl: orgResult?.postUrl || null,
      videoUrl,
      text: cleanText,
      mediaType: "VIDEO",
      postedAt: admin.firestore.FieldValue.serverTimestamp(),
      author: memberSub || `organization:${orgId}`,
    });
  }

  return {
    success: !!(personalResult?.postUrl || orgResult?.postUrl),
    personal: personalResult,
    organization: orgResult,
  };
}

// ── Sanitize Social Copy (Strip Crypto/Token Hashtags for Human Consumer Feeds) ──
function enforceBaseBlockchainTerminology(text) {
  if (!text) return text;
  return String(text)
    .replace(/\s+#\$DIASPORA\b/gi, "")
    .replace(/\s+#BaseBlockchain\b/gi, "")
    .trim();
}

// ── Diaspora Nearby AI Content Generator ──
async function generateDiasporaContent(options = {}) {
  await ensureSocialConfigEnv();

  const geminiKey = process.env.GEMINI_API_KEY;
  const nvidiaKey = process.env.NVIDIA_API_KEY;

  if (!geminiKey && !nvidiaKey) {
    throw new Error("Neither GEMINI_API_KEY nor NVIDIA_API_KEY is configured in .env");
  }

  const platform = (options.platform || "x").toLowerCase(); // "x", "linkedin", "facebook", "instagram"
  const topic = options.topic || "discover_and_connect_with_people_from_your_home_country_nearby";
  const corridor = options.corridor || (topic.includes("[TZ_ABROAD]") ? "tz_abroad" : topic.includes("[EXPAT_IN_TZ]") ? "expat_in_tz" : "global");
  const lang = options.lang || (corridor === "tz_abroad" ? "sw" : "en");

  const corridorGuidance =
    corridor === "tz_abroad"
      ? `
TARGET AUDIENCE & LANGUAGE REQUIREMENT (COHORT A — TANZANIANS LIVING OUTSIDE TANZANIA):
- Write MOSTLY IN NATURAL, WARM TANZANIAN KISWAHILI addressing Watanzania waishio nje ya Tanzania (US, UK, UAE/Dubai, South Africa, Kenya, Canada, Europe).
- Focus 100% on ONE clear promise and its everyday benefits:
  "Gundua na ungana na Watanzania wenzako walio karibu nawe mtaa au mji unaoishi."
  • Ona Watanzania wenzako walio karibu katika mji wako (na hata mkoa wanaotoka kama Arusha, Dar, Moshi, Mwanza, Zanzibar) — wawe wanaishi hapo au wanapita tu.
  • Pata taarifa Mtanzania mwenzako akiwa karibu ili msipishane dukani au mtaani kama wageni.
  • Pata msaada wa karibu na ushauri wa kuaminika (nyumba, kazi, fundi, daktari, chakula cha nyumbani, kukutana wikendi).
- NEVER mention loans, DDI Loans, emergency funds, crypto, tokens, or invite codes.
- On Facebook and Instagram, end with a natural Kiswahili Roll-Call hook: "Andika mtaa/mji ulipo sasa + mkoa unaotoka TZ kwenye comment (mfano: Katy/Houston — Arusha) uone majirani zako!"
`
      : corridor === "expat_in_tz"
      ? `
TARGET AUDIENCE & LANGUAGE REQUIREMENT (COHORT B — NON-TANZANIANS / EXPATS LIVING INSIDE TANZANIA):
- Target international expats, diplomats, professionals, students, and digital nomads living inside Tanzania (Dar es Salaam, Arusha, Zanzibar).
- Language: ${
          lang && lang !== "en"
            ? `Write in ${lang.toUpperCase()} paired with warm English.`
            : "Write in warm, conversational English."
        }
- Focus 100% on ONE clear promise and its everyday benefits:
  "Discover and connect with people from your home country living near you in Dar, Arusha, or Zanzibar."
  • See other diaspora members nearby in your town or city — whether they live there or are just passing by — and get nearby alerts.
  • Share trusted local tips (housing, doctors, schools, mechanics, weekend meetups) with people who get your culture.
- NEVER mention loans, funds, crypto, tokens, or invite codes.
- On Facebook and Instagram, end with a Comment Roll-Call hook: "Comment your neighborhood + home country (e.g., 'Masaki — Kenya' or 'Paje — UK') to see who lives nearby!"
`
      : "";

  const platformInstructions = {
    x: `
- Write a punchy, relatable tweet strictly under 245 characters about "${topic}".
- Focus strictly on discovering and connecting with people from your home country nearby (and everyday benefits like nearby alerts, hometown match, warm local intros, and never feeling alone in a new city).
- Zero crypto, zero tokens, zero loans, zero funds. Include #DiasporaNearby #FindYourPeople
- Output ONLY the raw tweet text. No quotes or markdown headers.
`,
    linkedin: `
- Write an authentic founder-voice LinkedIn post (around 700-1100 characters) on "${topic}".
- Focus strictly on Peter Swai's lived story of moving across cities and building Diaspora Nearby so anyone living away from home can immediately discover compatriots nearby, get warm local recommendations, and never start from zero.
- Short readable paragraphs, zero crypto/loan/token buzzwords, CTA to https://diasporanearby.com/invite, and #DiasporaNearby #FindYourPeople.
- Output ONLY raw post text.
`,
    facebook: `
- Write an authentic, warm, community-first Facebook post (around 350-600 characters) on "${topic}".
- Start with a relatable everyday hook ("Ever pass someone at the grocery store and realize they're from your home country?").
- Focus strictly on connecting with other diaspora members nearby in your town or city (whether living there or passing by) and its everyday benefits (hometown match, nearby alerts, trusted local tips, meetups). Never mention home street addresses.
- End with a Comment Roll-Call asking people to comment their neighborhood + home country/hometown. Zero crypto/loans/funds/invite codes.
- Output ONLY raw post text.
`,
    instagram: `
- Write a warm, relatable Instagram caption (around 300-550 characters) on "${topic}".
- Hook in line 1 about discovering people from your home country living 10 minutes away, followed by 3 crisp everyday benefits (neighborhood & hometown discovery, nearby alerts, trusted local tips & meetups).
- End with: "Comment your flag + city below to see who's near you 👇 Link in bio." with #DiasporaNearby #FindYourPeople #LivingAbroad
- Output ONLY raw caption text.
`,
  };

  const systemInstructions = `You are the warm, human voice of Peter Swai, Founder of Diaspora Nearby.
Peter Swai moved from Tanzania to the US in 1998 and lived across San Francisco, Santa Monica, DC, Phoenix, and Iowa — starting from zero every time he moved to a new city.

SINGLE CORE PROMISE (100% FOCUS):
Every post MUST center on ONE simple, immediately understandable value proposition and its everyday human benefits:
"Discover and connect with people from your home country living right near you."
- Town/city diaspora discovery — connect with compatriots living nearby or passing through
- Real-time nearby alerts when someone from home is around the corner
- Finding neighbors from your exact hometown or profession
- Trusted local recommendations (housing, doctors, mechanics, jobs, food, roommates) without digging through chaotic 400-message WhatsApp groups
- Warm welcomes when moving to a new city or traveling, plus local meetups & friendships

CRITICAL GUARDRAILS:
1. NEVER mention cryptocurrency, tokens, $DIASPORA, Base Blockchain, DDI Loans, Ubuntu Emergency Fund, or invite codes.
2. Sound like a friendly neighbor, never like a corporate ad or fintech pitch.

${corridorGuidance}
${platformInstructions[platform] || platformInstructions.linkedin}`;

  // 1. Try Gemini
  if (geminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${geminiKey}`;
      const userPrompt = `Write a relatable, human ${platform} post on: "${topic}". Zero crypto/loan/token mentions. Start directly:`;

      const payload = {
        contents: [
          {
            parts: [
              {
                text: `${systemInstructions}\n\n${userPrompt}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.75,
        },
      };

      const res = await axios.post(url, payload);
      let text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
      text = text.replace(/^(here\s+is|here's)[^\n:]*[:\n]\s*/i, "");
      text = text.replace(/^["']/, "").replace(/["']$/, "").trim();
      text = enforceBaseBlockchainTerminology(text);
      if (platform === "x" && text.length > 280) {
        text = text.substring(0, 275) + "...";
      }
      return text;
    } catch (gErr) {
      console.warn("⚠️ Gemini generation failed, trying secondary engine:", gErr.message);
    }
  }

  // 2. Fallback to NVIDIA API if configured
  if (nvidiaKey) {
    try {
      const res = await axios.post(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        {
          model: "meta/llama-3.3-70b-instruct",
          messages: [
            { role: "system", content: systemInstructions },
            { role: "user", content: `Write a relatable, human ${platform} post on: "${topic}". Zero crypto/loan/token mentions. Start directly:` },
          ],
          temperature: 0.7,
          max_tokens: 800,
        },
        {
          headers: {
            Authorization: `Bearer ${nvidiaKey}`,
            "Content-Type": "application/json",
          },
        }
      );
      let text = res.data?.choices?.[0]?.message?.content?.trim() || "";
      text = text.replace(/^(here\s+is|here's)[^\n:]*[:\n]\s*/i, "");
      text = text.replace(/^["']/, "").replace(/["']$/, "").trim();
      text = enforceBaseBlockchainTerminology(text);
      if (platform === "x" && text.length > 280) {
        text = text.substring(0, 275) + "...";
      }
      if (text) return text;
    } catch (nErr) {
      console.warn("⚠️ NVIDIA generation fallback warning, using curated corridor copy bank:", nErr.message);
    }
  }

  // 3. Zero-Failure Curated Corridor Copy Bank (Kiswahili TZ Abroad / Expat in TZ / Global)
  return buildCuratedCorridorCopy({ platform, corridor, lang });
}

function buildCuratedCorridorCopy({ platform = "facebook", corridor = "global", lang = "en" }) {
  const idx = Math.floor(Date.now() / (1000 * 60 * 10)) % 3;

  if (corridor === "tz_abroad") {
    const xPool = [
      "🇹🇿 Ushawahi kupishana na Mtanzania dukani ughaibuni bila kujua mnaishi dakika 5 tu? Gundua Watanzania walio karibu nawe mtaa wako 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
      "🇹🇿 Unapohamia mji mpya ughaibuni, usianze upya peke yako. Ona Watanzania walio karibu na mtaa wako, mkoa wanaotoka nyumbani, na msaidiane 👉 https://diasporanearby.com/invite #DiasporaNearby",
      "🇹🇿 Kutoka Arusha, Dar, Moshi na Mwanza hadi mtaa unaoishi leo — pata taarifa Mtanzania mwenzako akiwa karibu nawe 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
    ];
    const longSw = [
      "🇹🇿 Roll Call ya Watanzania ughaibuni! 📍\n\nUshawahi kusikia mtu akiongea Kiswahili dukani ughaibuni ukagundua kumbe mko mji mmoja tu? 😅\n\nKupitia Diaspora Nearby (app ya bure), unaweza:\n📍 Kuona Watanzania wenzako walio karibu katika mji wako — wawe wanaishi hapo au wanapita tu\n🔔 Kupata taarifa Mtanzania mwenzako akiwa karibu nawe\n🤝 Kupata ushauri wa kuaminika wa nyumba, kazi, fundi, chakula cha nyumbani, na marafiki wa mji mmoja\n\n💬 Andika mji ulipo sasa + mkoa unaotoka Tanzania kwenye comment (mfano: Houston — Arusha) uone Watanzania wenzako karibu!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #WatanzaniaUghaibuni #FindYourPeople",
      "🇹🇿 Unapohamia mji mpya au chuo kipya nje ya Tanzania, kitu kigumu zaidi ni kuanza upya bila kumjua mtu yeyote.\n\nDiaspora Nearby inakuonyesha Watanzania wenzako wanaoishi karibu nawe, mkoa wanaotoka nyumbani, na kukuwezesha kusalimiana moja kwa moja bila kuhangaika kwenye meseji 500 za WhatsApp.\n\n💬 Comment mji ulipo sasa + mkoa unaotoka nyumbani hapa chini tuone nani ni majirani!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #TanzaniaDiaspora #FindYourPeople",
      "🇹🇿 Watanzania wenzangu — tupo wangapi kwenye mji unaoishi sasa hivi? 🌍\n\nKujua Mtanzania mwenzako anayeishi dakika 5 kutoka kwako kunafanya maisha ughaibuni kuwa rahisi mara 10 — kuanzia kupata daktari au fundi mwaminifu, kukutana wikendi kwa nyama choma, hadi kupokea wageni wanaohamia mji wako.\n\n💬 Weka bendera ya 🇹🇿 + mji wako kwenye comment!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople",
    ];
    return platform === "x" ? xPool[idx] : longSw[idx];
  }

  if (corridor === "expat_in_tz") {
    if (lang === "fr") {
      return platform === "x"
        ? "🇫🇷🌍 Vous vivez en Tanzanie (Dar, Arusha, Zanzibar) ? Découvrez facilement vos compatriotes dans votre quartier et créez de vraies amitiés 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople"
        : "🇫🇷🌍 Appel à la communauté francophone vivant en Tanzanie (Dar es Salaam, Arusha, Zanzibar) ! 📍\n\nDécouvrez qui vient du même pays que vous dans votre quartier (votre adresse exacte reste toujours privée), recevez une alerte quand un compatriote est proche, et partagez vos meilleurs bons plans locaux.\n\n💬 Commentez votre quartier + pays d'origine pour voir qui vit près de chez vous !\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople";
    }
    const xExpat = [
      "🌍 Living in Dar, Arusha, or Zanzibar? See people from your home country living right in your neighborhood — no digging through messy group chats 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
      "🌍 Just moved to Tanzania? Meet compatriots already living 5 minutes from you in Masaki, Arusha, or Zanzibar 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
      "🌍 Never feel like a stranger in a new city. Find neighbors from your home country nearby and share trusted local tips 👉 https://diasporanearby.com/invite #DiasporaNearby",
    ];
    const longExpat = [
      "🌍 Living in or visiting Dar es Salaam, Arusha, or Zanzibar? 📍\n\nSometimes people from your exact home country — or even your hometown — are right in your town or city and you never know!\n\nOn Diaspora Nearby (free app), you can:\n📍 Connect with other diaspora members nearby in your town or city — whether living there or passing by\n🔔 Get a heads-up when someone from home is nearby\n🤝 Swap trusted local tips on housing, doctors, schools, and weekend hangouts\n\n💬 Comment your city + home country below (e.g., 'Dar es Salaam — Kenya' or 'Arusha — UK') to see who is nearby!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople #ExpatsInTanzania",
      "🌍 Roll Call for expats & international neighbors in Tanzania (Dar · Arusha · Zanzibar)! 📍\n\nDrop your neighborhood + where home is in the comments — let's see who lives 10 minutes from each other and didn't even know it.\n\nWant to see compatriots around your neighborhood anytime? Join free on Diaspora Nearby:\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople #LivingAbroad",
      "🌍 Moving to a new country gets 10x easier the moment you know a few people from home right in your neighborhood.\n\nWhether you need a trusted local recommendation, a weekend coffee friend, or someone who speaks your language nearby, Diaspora Nearby connects you in seconds.\n\n💬 Comment your flag + city below!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople",
    ];
    return platform === "x" ? xExpat[idx] : longExpat[idx];
  }

  const xGlobal = [
    "🌍 Ever hear someone speaking your language at the grocery store abroad and realize you live 5 minutes apart? Meet people from your home country nearby 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
    "🌍 Moving to a new city abroad shouldn't mean starting from zero. See who from your home country lives right in your neighborhood 👉 https://diasporanearby.com/invite #DiasporaNearby #FindYourPeople",
    "🌍 Find compatriots nearby by hometown & neighborhood, get nearby alerts, and share trusted local tips — free on Android, iPhone & Web 👉 https://diasporanearby.com/invite #DiasporaNearby",
  ];
  const longGlobal = [
    "🌍 Have you ever heard someone speaking your home language at a grocery store abroad and realized you are in the exact same town or city?\n\nDiaspora Nearby makes it effortless to discover other diaspora members nearby in your town or city:\n📍 Connect with people from your home country nearby — whether they live there or are just passing by\n🔔 Get a heads-up when a compatriot is nearby\n🤝 Share trusted local recommendations, warm welcomes, and weekend meetups\n\n💬 Comment your flag + city below to see who is nearby!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople #LivingAbroad",
    "🌍 Living abroad gets 10x easier the moment you know who from home lives 5 miles away.\n\nNeed a trusted doctor, mechanic, roommate, job tip, or just a weekend hangout with people who share your culture? Stop scrolling through 400 chaotic WhatsApp messages — see your real neighbors nearby on Diaspora Nearby.\n\n💬 Drop your home flag + current city below!\n👉 https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople",
    "🌍 Never start from zero in a new city again.\n\nWhether you just landed for university, relocated for work, or have lived abroad for years, Diaspora Nearby connects you with people from your home country right in your neighborhood.\n\n👉 Find who's near you: https://diasporanearby.com/invite\n\n#DiasporaNearby #FindYourPeople #HomeAwayFromHome",
  ];
  return platform === "x" ? xGlobal[idx] : longGlobal[idx];
}

// ── Cloud Functions (HTTPS & Scheduled) ──

/**
 * HTTPS: Publish to X (Single tweet or thread)
 * POST /xMarketingPublish
 * Body: { text?: string, thread?: string[], inReplyToId?: string, accountType?: "personal"|"business" }
 */
exports.xMarketingPublish = functions.https.onRequest(async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return;
  }

  try {
    await ensureSocialConfigEnv();
    const { text, thread, inReplyToId, accountType } = req.body;

    if (Array.isArray(thread) && thread.length > 0) {
      const result = await postThread(thread);
      res.json(result);
      return;
    }

    if (!text) {
      res.status(400).json({ error: "Missing 'text' or 'thread' in request body." });
      return;
    }

    const result = await postTweet(text, inReplyToId, { accountType });
    res.json(result);
  } catch (err) {
    console.error("xMarketingPublish error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * HTTPS: Publish to LinkedIn (or configure LinkedIn OAuth credentials)
 * POST /postToLinkedIn
 * Body:
 *   - To post: { text: string, postToOrg?: boolean }
 *   - To save/connect OAuth token: { configureToken: { accessToken, refreshToken?, expiresIn?, memberSub? } }
 *   - To exchange OAuth code: { exchangeCode: { code, redirectUri } }
 */
exports.postToLinkedIn = functions.https.onRequest(async (req, res) => {
  await ensureSocialConfigEnv();

  if (req.method === "GET") {
    // Support OAuth 2.0 callback or auth URL generation
    const { code, action, state: queryState } = req.query;
    const isOrgOAuth = req.query.org === "true" || (typeof queryState === "string" && queryState.startsWith("org_"));
    const clientId = isOrgOAuth
      ? process.env.LINKEDIN_ORG_CLIENT_ID || process.env.LINKEDIN_CLIENT_ID
      : process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = isOrgOAuth
      ? process.env.LINKEDIN_ORG_CLIENT_SECRET || process.env.LINKEDIN_CLIENT_SECRET
      : process.env.LINKEDIN_CLIENT_SECRET;
    const redirectUri =
      req.query.redirectUri ||
      process.env.LINKEDIN_REDIRECT_URI ||
      `https://us-central1-${process.env.GCLOUD_PROJECT || "diaspora-nearby-a3dac"}.cloudfunctions.net/postToLinkedIn`;

    if (action === "authUrl") {
      if (!clientId) {
        res.status(400).json({ error: "LINKEDIN_CLIENT_ID is not set." });
        return;
      }
      const scope = isOrgOAuth
        ? "w_organization_social r_organization_social"
        : "openid profile email w_member_social";
      const statePrefix = isOrgOAuth ? "org_" : "personal_";
      const state = statePrefix + Math.random().toString(36).substring(2, 15);
      const authUrl = `https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(
        redirectUri
      )}&scope=${encodeURIComponent(scope)}&state=${state}`;
      res.json({ authUrl, redirectUri, scope, isOrgOAuth, clientId });
      return;
    }

    if (code) {
      try {
        const tokenRes = await axios.post("https://www.linkedin.com/oauth/v2/accessToken", null, {
          params: {
            grant_type: "authorization_code",
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            client_secret: clientSecret,
          },
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        });

        const { access_token: accessToken, expires_in: expiresIn, refresh_token: refreshToken } = tokenRes.data;
        const expiresAt = new Date(Date.now() + (expiresIn || 5184000) * 1000);

        if (isOrgOAuth) {
          await db.collection("_internalConfig").doc("linkedin").set(
            {
              orgAccessToken: accessToken,
              orgExpiresAt: expiresAt,
              ...(refreshToken ? { orgRefreshToken: refreshToken } : {}),
              orgClientId: clientId,
              orgUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          res.json({
            success: true,
            message: `LinkedIn Business Page (org: ${process.env.LINKEDIN_ORG_ID || "112722655"}) token connected!`,
            orgExpiresAt: expiresAt.toISOString(),
          });
          return;
        }

        let memberSub = null;
        let memberName = "Peter Swai";
        try {
          const profileRes = await axios.get("https://api.linkedin.com/v2/userinfo", {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          memberSub = profileRes.data?.sub;
          memberName = profileRes.data?.name || memberName;
        } catch (_e) {
          const meRes = await axios.get("https://api.linkedin.com/v2/me", {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          memberSub = meRes.data?.id;
          memberName =
            [meRes.data?.localizedFirstName, meRes.data?.localizedLastName].filter(Boolean).join(" ") ||
            memberName;
        }

        await db.collection("_internalConfig").doc("linkedin").set(
          {
            accessToken,
            expiresAt,
            ...(refreshToken ? { refreshToken } : {}),
            memberSub,
            memberName,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        res.json({
          success: true,
          message: `LinkedIn connected for ${memberName} (${memberSub})`,
          expiresAt: expiresAt.toISOString(),
        });
        return;
      } catch (err) {
        console.error("LinkedIn OAuth callback error:", err.response?.data || err.message);
        res.status(500).json({ error: err.response?.data || err.message });
        return;
      }
    }

    res.status(400).json({ error: "Use ?action=authUrl to get LinkedIn OAuth URL, or POST to publish." });
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed. Use POST or GET." });
    return;
  }

  try {
    const { text, postToOrg, configureToken } = req.body;

    if (configureToken && configureToken.accessToken) {
      let memberSub = configureToken.memberSub || null;
      let memberName = configureToken.memberName || "Peter Swai";
      if (!memberSub) {
        try {
          const profileRes = await axios.get("https://api.linkedin.com/v2/userinfo", {
            headers: { Authorization: `Bearer ${configureToken.accessToken}` },
          });
          memberSub = profileRes.data?.sub;
          memberName = profileRes.data?.name || memberName;
        } catch (_e) {
          const meRes = await axios.get("https://api.linkedin.com/v2/me", {
            headers: { Authorization: `Bearer ${configureToken.accessToken}` },
          });
          memberSub = meRes.data?.id;
          memberName =
            [meRes.data?.localizedFirstName, meRes.data?.localizedLastName].filter(Boolean).join(" ") ||
            memberName;
        }
      }
      const expiresIn = configureToken.expiresIn || 5184000; // default 60 days
      const expiresAt = new Date(Date.now() + expiresIn * 1000);
      await db.collection("_internalConfig").doc("linkedin").set(
        {
          accessToken: configureToken.accessToken,
          expiresAt,
          ...(configureToken.refreshToken ? { refreshToken: configureToken.refreshToken } : {}),
          memberSub,
          memberName,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      res.json({ success: true, memberSub, memberName, expiresAt: expiresAt.toISOString() });
      return;
    }

    if (!text) {
      res.status(400).json({ error: "Missing 'text' in request body." });
      return;
    }

    const result = await postToLinkedIn(text, { postToOrg: postToOrg !== false });
    res.json(result);
  } catch (err) {
    console.error("postToLinkedIn error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Scheduled Cron: Daily Diaspora Nearby Social Authority Publication
 * Runs daily at 9:00 AM Central Time.
 */
exports.diasporaSocialCron = functions
  .runWith({ timeoutSeconds: 300, memory: "512MB" })
  .pubsub
  .schedule("every day 09:00")
  .timeZone("America/Chicago")
  .onRun(async (_context) => {
    console.log("⏰ Running Diaspora Nearby Daily Social Cron...");
    return await executeDailySocialPublication();
  });

/**
 * HTTPS: Force Daily Social Cron (Admin on-demand trigger)
 */
exports.forceDiasporaSocialCron = functions
  .runWith({ timeoutSeconds: 300, memory: "512MB" })
  .https.onRequest(async (req, res) => {
    try {
      const overrides = {
        corridor: req.body?.corridor || req.query?.corridor || null,
        lang: req.body?.lang || req.query?.lang || null,
        topic: req.body?.topic || req.query?.topic || null,
      };
      const result = await executeDailySocialPublication(overrides);
      res.json({ success: true, message: "Diaspora social publication executed!", result });
    } catch (err) {
      console.error("forceDiasporaSocialCron error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

// Helper that executes the automated publication flow
async function executeDailySocialPublication(overrides = {}) {
  await ensureSocialConfigEnv();

  const topics = [
    "[TZ_ABROAD] Watanzania waishio nje ya Tanzania: Gundua Watanzania walio karibu nawe mtaa wako, pata taarifa Mtanzania mwenzako akiwa karibu, na msaidiane mawazo ya nyumba, kazi na maisha ughaibuni",
    "[TZ_ABROAD] Ushawahi kupishana na Mtanzania dukani ughaibuni bila kujua mnaishi dakika 5 tu? Jinsi Diaspora Nearby inavyowaunganisha majirani wa Tanzania popote duniani",
    "[EXPAT_IN_TZ] Living in Dar es Salaam, Arusha, or Zanzibar from abroad? Discover compatriots from your home country living right in your neighborhood and share trusted local tips",
    "[EXPAT_IN_TZ] Never land alone in Tanzania: Find people from your home country near Masaki, Arusha, or Zanzibar without digging through noisy group chats",
    "Discover and connect with people from your home country living 5 minutes away — and why knowing your local neighbors abroad changes everything",
    "Hearing your home language in a grocery store abroad: turning passing strangers into real neighbors and friends",
    "Moving to a new city or university abroad without starting from zero: finding compatriots by hometown and neighborhood before you unpack",
    "Replacing noisy 400-message diaspora group chats with a clean way to see who from home lives right around the corner",
  ];

  const selectedTopic =
    overrides.topic ||
    (overrides.corridor === "tz_abroad"
      ? topics[0]
      : overrides.corridor === "expat_in_tz"
      ? topics[2]
      : topics[Math.floor(Math.random() * topics.length)]);
  const corridor =
    overrides.corridor ||
    (selectedTopic.includes("[TZ_ABROAD]")
      ? "tz_abroad"
      : selectedTopic.includes("[EXPAT_IN_TZ]")
      ? "expat_in_tz"
      : "global");
  const lang = overrides.lang || (corridor === "tz_abroad" ? "sw" : "en");

  // Check if Unified API (Ayrshare) is available for 6-platform broadcast
  if (process.env.AYRSHARE_API_KEY) {
    try {
      const contentStudio = require("./content_studio");
      const unifiedPublisher = require("./unified_social_publisher");
      console.log(`📡 AYRSHARE_API_KEY detected. Generating multimedia content pack on: "${selectedTopic}"...`);
      const pack = await contentStudio.generateDailyContentPack({ topic: selectedTopic });
      const broadcastRes = await unifiedPublisher.broadcastUnifiedPost({
        post: pack.textCopy.x + "\n\n" + pack.textCopy.linkedIn.slice(0, 300) + "...\n\n👉 Join: https://diasporanearby.com",
        videoTitle: pack.shortVideoStoryboard.title,
      });
      return { topic: selectedTopic, corridor, lang, type: "unified_broadcast", result: broadcastRes };
    } catch (unifiedErr) {
      console.warn("⚠️ Unified broadcast failed, falling back to direct native publishers:", unifiedErr.message);
    }
  }

  // ── 1 & 2. X (Twitter) and LinkedIn disabled per audience focus (FB, IG, TikTok, YouTube, WhatsApp) ──
  const xResult = { status: "disabled", reason: "Audience channels focused on Facebook, Instagram, TikTok, YouTube & WhatsApp" };
  const linkedInResult = { status: "disabled", reason: "Audience channels focused on Facebook, Instagram, TikTok, YouTube & WhatsApp" };

  // ── 3. Native Direct Post to Facebook Page (AI-generated copy) ──
  let facebookResult = null;
  const metaPublisher = require("./meta_publisher");
  const rotatingCardUrl = metaPublisher.getRotatingVisualCardUrl(selectedTopic);
  if (process.env.META_PAGE_ACCESS_TOKEN) {
    try {
      const fbMessage = await generateDiasporaContent({ platform: "facebook", topic: selectedTopic, corridor, lang });
      facebookResult = await metaPublisher.postPhotoToFacebookPage({
        imageUrl: rotatingCardUrl,
        caption: fbMessage,
      });
      console.log(`✅ [Free Native] Facebook Page photo post published: ${facebookResult.postUrl}`);

      await db.collection("_socialFacebookPosts").add({
        postId: facebookResult.photoId || facebookResult.postId,
        postUrl: facebookResult.postUrl,
        imageUrl: rotatingCardUrl,
        text: fbMessage,
        topic: selectedTopic,
        corridor,
        lang,
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (fbErr) {
      console.error("Facebook publishing error:", fbErr.message);
      facebookResult = { error: fbErr.message };
    }
  } else {
    facebookResult = { status: "skipped", reason: "META_PAGE_ACCESS_TOKEN not yet added to .env" };
  }

  // ── 4. Native Direct Post to Instagram Professional Account ──
  let instagramResult = null;
  if (process.env.META_PAGE_ACCESS_TOKEN) {
    try {
      const igCaption = await generateDiasporaContent({ platform: "instagram", topic: selectedTopic, corridor, lang });
      const igImageUrl = rotatingCardUrl;
      instagramResult = await metaPublisher.postPhotoToInstagram({
        imageUrl: igImageUrl,
        caption: igCaption,
      });
      console.log(`✅ [Free Native] Instagram post published: ${instagramResult.postUrl}`);

      await db.collection("_socialInstagramPosts").add({
        mediaId: instagramResult.mediaId,
        postUrl: instagramResult.postUrl,
        imageUrl: igImageUrl,
        caption: igCaption,
        topic: selectedTopic,
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (igErr) {
      console.error("Instagram publishing error:", igErr.response?.data?.error?.message || igErr.message);
      instagramResult = { error: igErr.response?.data?.error?.message || igErr.message };
    }
  } else {
    instagramResult = { status: "skipped", reason: "META_PAGE_ACCESS_TOKEN not yet added to .env" };
  }

  return {
    topic: selectedTopic,
    publishedAt: new Date().toISOString(),
    platforms: {
      x: xResult,
      linkedIn: linkedInResult,
      facebook: facebookResult,
      instagram: instagramResult,
    },
  };
}

// Export module functions for CLI and internal use
module.exports = {
  ensureSocialConfigEnv,
  postTweet,
  postThread,
  postToLinkedIn,
  postVideoToLinkedIn,
  generateDiasporaContent,
  enforceBaseBlockchainTerminology,
  executeDailySocialPublication,
  xMarketingPublish: exports.xMarketingPublish,
  postToLinkedInFunc: exports.postToLinkedIn,
  diasporaSocialCron: exports.diasporaSocialCron,
  forceDiasporaSocialCron: exports.forceDiasporaSocialCron,
};
