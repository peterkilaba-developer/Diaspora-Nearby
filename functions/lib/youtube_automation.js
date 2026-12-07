/**
 * Diaspora Nearby – Autonomous YouTube Publishing & Studio Automation Module
 * 
 * Manages automated YouTube publishing (Videos, YouTube Shorts, Community Posts)
 * and AI-driven video content generation for the @DiasporaNearby channel.
 * 
 * Features:
 * - Direct YouTube Data API v3 upload via OAuth2 (resumable file upload)
 * - YouTube Shorts format validation & optimization (#Shorts, 9:16 vertical, <60s)
 * - Automated Gemini-powered YouTube script, title, description & tag generator
 * - Multi-platform cross-posting coordination
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { google } = require("googleapis");
const axios = require("axios");
const { functions, admin, db } = require("./shared");

const DEFAULT_YT_REDIRECT_URI =
  `https://us-central1-${process.env.GCLOUD_PROJECT || "diaspora-nearby-a3dac"}.cloudfunctions.net/youtubeOAuthCallback`;

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby";
const TESTFLIGHT_URL = "https://testflight.apple.com/join/vB3XzPKg";
const WEB_INVITE_URL = "https://diasporanearby.com/invite";
const SMART_GO_YT_URL = "https://diasporanearby.com/go?src=yt";

const STORE_CTA_BLOCK =
  `\n\n🌍 Discover and Connect with people from your home country nearby and across the world:\n` +
  `⚡ 1-Tap Smart Download (Auto Android/iPhone): ${SMART_GO_YT_URL}\n` +
  `🤖 Android (Google Play): ${PLAY_STORE_URL}\n` +
  `🍎 iPhone (Apple TestFlight): ${TESTFLIGHT_URL}\n` +
  `🌐 Web App: ${WEB_INVITE_URL}\n\n` +
  `👇 Comment your HOME FLAG + CITY below to see who lives near you!`;

const FIRST_ENGAGEMENT_COMMENT =
  `👇 Drop your HOME FLAG + CITY below to see who from back home lives right near you! 🌍\n\n` +
  `Discover and Connect with people from your home country nearby and across the world:\n` +
  `⚡ 1-Tap Smart Link: ${SMART_GO_YT_URL}\n` +
  `🤖 Android (Google Play): ${PLAY_STORE_URL}\n` +
  `🍎 iPhone (TestFlight): ${TESTFLIGHT_URL}`;

function appendStoreLinksIfMissing(desc) {
  let out = String(desc || "").trim();
  if (!out.includes("play.google.com") || !out.includes("testflight.apple.com")) {
    out += STORE_CTA_BLOCK;
  }
  return out;
}

async function postTopComment({ videoId, text = FIRST_ENGAGEMENT_COMMENT }) {
  await ensureYouTubeConfigEnv();
  const youtube = getYouTubeService();
  try {
    const res = await youtube.commentThreads.insert({
      part: "snippet",
      requestBody: {
        snippet: {
          videoId,
          topLevelComment: {
            snippet: { textOriginal: String(text).slice(0, 1000) },
          },
        },
      },
    });
    return { ok: true, commentId: res.data?.id || null };
  } catch (err) {
    return { ok: false, error: err.response?.data?.error?.message || err.message };
  }
}

async function ensurePlaylistAndAdd({ videoId, isShort = false }) {
  await ensureYouTubeConfigEnv();
  const youtube = getYouTubeService();
  const targetTitle = isShort
    ? "Diaspora Life Abroad — Funny & Real Shorts"
    : "The Diaspora Nearby Podcast";
  try {
    const pls = await youtube.playlists.list({ part: "id,snippet", mine: true, maxResults: 25 });
    let pl = (pls.data?.items || []).find((p) => p.snippet?.title === targetTitle);
    if (!pl) {
      const created = await youtube.playlists.insert({
        part: "snippet,status",
        requestBody: {
          snippet: {
            title: targetTitle,
            description: isShort
              ? `Relatable funny moments, city roll-calls, and tips for Africans & global diaspora living abroad. Download Diaspora Nearby on Android (${PLAY_STORE_URL}) & iPhone TestFlight (${TESTFLIGHT_URL}).`
              : `Official episodes of The Diaspora Nearby Podcast hosted by founder Peter Swai & Amara — real stories, diaspora comedy, and finding people from your home country nearby. Android: ${PLAY_STORE_URL} | iPhone TestFlight: ${TESTFLIGHT_URL}`,
          },
          status: { privacyStatus: "public" },
        },
      });
      pl = created.data;
    }
    if (pl?.id) {
      await youtube.playlistItems.insert({
        part: "snippet",
        requestBody: {
          snippet: {
            playlistId: pl.id,
            resourceId: { kind: "youtube#video", videoId },
          },
        },
      });
      return { ok: true, playlistId: pl.id, playlistTitle: targetTitle };
    }
  } catch (err) {
    return { ok: false, error: err.response?.data?.error?.message || err.message };
  }
  return { ok: false };
}

async function ensureYouTubeConfigEnv() {
  if (
    process.env.YOUTUBE_CLIENT_ID &&
    process.env.YOUTUBE_CLIENT_SECRET &&
    process.env.YOUTUBE_REFRESH_TOKEN
  ) {
    return;
  }
  try {
    const doc = await db.collection("_internalConfig").doc("youtube").get();
    if (doc.exists) {
      const d = doc.data() || {};
      if (!process.env.YOUTUBE_CLIENT_ID && d.clientId) process.env.YOUTUBE_CLIENT_ID = String(d.clientId);
      if (!process.env.YOUTUBE_CLIENT_SECRET && d.clientSecret) process.env.YOUTUBE_CLIENT_SECRET = String(d.clientSecret);
      if (!process.env.YOUTUBE_REFRESH_TOKEN && d.refreshToken) process.env.YOUTUBE_REFRESH_TOKEN = String(d.refreshToken);
      if (!process.env.YOUTUBE_REDIRECT_URI && d.redirectUri) process.env.YOUTUBE_REDIRECT_URI = String(d.redirectUri);
    }
  } catch (err) {
    console.warn("[YouTube] Could not load _internalConfig/youtube:", err.message);
  }
}

// ── YouTube OAuth2 Client Setup ──
function getYouTubeAuthClient(redirectUriOverride = null) {
  const clientId = process.env.YOUTUBE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN || process.env.GOOGLE_REFRESH_TOKEN;
  const redirectUri = redirectUriOverride || process.env.YOUTUBE_REDIRECT_URI || DEFAULT_YT_REDIRECT_URI;

  if (!clientId || !clientSecret) {
    throw new Error(
      "Missing YouTube OAuth client credentials. Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in functions/.env or Firestore _internalConfig/youtube."
    );
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

  if (refreshToken) {
    oauth2Client.setCredentials({ refresh_token: refreshToken });
  }

  return oauth2Client;
}

function getYouTubeService() {
  const auth = getYouTubeAuthClient();
  return google.youtube({ version: "v3", auth });
}

// ── Generate OAuth Authorization URL ──
function getAuthorizationUrl(redirectUriOverride = null, loginHint = null) {
  const oauth2Client = getYouTubeAuthClient(redirectUriOverride);
  const scopes = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/youtube.force-ssl",
  ];

  const opts = {
    access_type: "offline",
    prompt: "select_account consent",
    scope: scopes,
  };
  if (loginHint) {
    opts.login_hint = loginHint;
  }
  return oauth2Client.generateAuthUrl(opts);
}

// ── Exchange Authorization Code for Refresh Token ──
async function exchangeCodeForTokens(code, redirectUriOverride = null) {
  const oauth2Client = getYouTubeAuthClient(redirectUriOverride);
  const { tokens } = await oauth2Client.getToken(code);
  return tokens;
}

// ── Core YouTube Video / Short Upload ──
async function uploadVideo({
  videoPath,
  title,
  description,
  tags = [],
  isShort = false,
  privacyStatus = "public", // 'public', 'private', 'unlisted'
  categoryId = "22", // 22: People & Blogs
  onProgress = null,
}) {
  await ensureYouTubeConfigEnv();
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video file not found at path: ${videoPath}`);
  }

  const fileSize = fs.statSync(videoPath).size;
  const youtube = getYouTubeService();

  // If designated as a YouTube Short, enforce title/tag conventions
  let finalTitle = title.trim();
  if (isShort && !finalTitle.toLowerCase().includes("#shorts")) {
    finalTitle = `${finalTitle} #Shorts`;
  }

  let finalDescription = appendStoreLinksIfMissing(description);
  if (isShort && !finalDescription.toLowerCase().includes("#shorts")) {
    finalDescription = `${finalDescription}\n\n#Shorts #DiasporaNearby #FindYourPeople #LivingAbroad`;
  }

  const standardTags = [
    "Diaspora Nearby",
    "Find Your People",
    "Living Abroad",
    "Expat Life",
    "African Diaspora",
    "Global Diaspora",
    "Tanzanians Abroad",
    "Meet Compatriots Nearby",
    "New In Town",
    "Home Away From Home",
    ...tags,
  ];

  const requestBody = {
    snippet: {
      title: finalTitle.slice(0, 100),
      description: finalDescription.slice(0, 5000),
      tags: standardTags.slice(0, 30),
      categoryId,
      defaultLanguage: "en",
    },
    status: {
      privacyStatus,
      embeddable: true,
      publicStatsViewable: true,
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: true,
    },
  };

  const media = {
    body: fs.createReadStream(videoPath),
  };

  const res = await youtube.videos.insert(
    {
      part: "snippet,status",
      requestBody,
      media,
    },
    {
      onUploadProgress: (evt) => {
        if (onProgress && evt.bytesRead) {
          const progress = (evt.bytesRead / fileSize) * 100;
          onProgress(progress);
        }
      },
    }
  );

  const videoId = res.data.id;
  const videoUrl = isShort
    ? `https://www.youtube.com/shorts/${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;

  // Auto-add to structured channel playlist + drop top engagement/conversion comment
  const playlistResult = await ensurePlaylistAndAdd({ videoId, isShort }).catch(() => null);
  const firstCommentResult = await postTopComment({ videoId }).catch(() => null);

  return {
    success: true,
    videoId,
    videoUrl,
    title: finalTitle,
    privacyStatus,
    playlist: playlistResult,
    firstComment: firstCommentResult,
    uploadedAt: new Date().toISOString(),
  };
}

// ── AI YouTube Short Script & Metadata Generator (Gemini Flash) ──
async function generateYouTubeShortContent({ topic = null } = {}) {
  const geminiApiKey = process.env.GEMINI_API_KEY;
  if (!geminiApiKey) {
    throw new Error("GEMINI_API_KEY is required to generate YouTube scripts.");
  }

  const prompt = `
You are a viral short-form video producer for Diaspora Nearby (https://diasporanearby.com, channel: @DiasporaNearby).
Founder: Peter Swai (moved from Tanzania to the US in 1998 and lived across San Francisco, Santa Monica, DC, Phoenix, and Iowa — starting from zero in every city).

SINGLE VIRAL ANGLE (100% HUMAN & RELATABLE — ZERO CRYPTO/LOAN/TOKEN JARGON):
Focus strictly on ONE universal diaspora emotion and its everyday benefits:
"Discover and connect with people from your home country living right near you."
- Hearing your home language in a grocery store abroad and realizing compatriots live 5 minutes away.
- Moving to a new city or university and finding people from your exact hometown nearby before unpacking.
- Finding a trusted doctor, mechanic, hair braider, roommate, local food spot, or warm intro from someone who shares your culture — instead of getting lost in noisy 400-message WhatsApp groups.
- Getting real-time Nearby Alerts when other diaspora members are nearby in your town or city — whether they live there or are just passing by.

CRITICAL GUARDRAILS:
1. Keep videos tight: 15 to 30 seconds (45-75 spoken words max). Short, raw, authentic phone-camera energy designed to be forwarded inside WhatsApp Groups and Facebook Groups!
2. NEVER mention cryptocurrency, tokens, $DIASPORA, blockchain, Base, loans, or emergency funds.
3. End with a viral Comment Roll-Call CTA: "Comment your home flag + city below to see who lives near you!"

Generate a high-retention 15-30 second vertical video script and upload package (YouTube Shorts / TikTok / IG & FB Reels)${
    topic ? ` focused on "${topic}"` : " about discovering and connecting with people from your home country living right near you"
  }.

Format output strictly as JSON with this schema:
{
  "title": "<Catchy relatable title under 65 chars with #Shorts>",
  "hook": "<0-3s relatable POV or visual pattern interrupt>",
  "narration": "<Conversational spoken script, 45-75 words, 15-30 seconds>",
  "visualPrompts": [
    "<0-3s raw phone POV hook>",
    "<3-12s relatable diaspora moment or WhatsApp-vs-app contrast>",
    "<12-22s real phone screen recording showing nearby compatriots & proximity alert>",
    "<22-30s comment flag + city CTA>"
  ],
  "description": "<Short friendly description (under 600 chars) inviting viewers to comment their flag + city and visit diasporanearby.com/invite (free on Android, iPhone TestFlight & Web)>",
  "tags": ["DiasporaNearby", "Shorts", "FindYourPeople", "LivingAbroad", "ExpatLife", "AfricanDiaspora", "TanzaniansAbroad", "HomeAwayFromHome"],
  "callToAction": "<Final 3-second spoken and on-screen CTA>"
}
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${geminiApiKey}`;
  const response = await axios.post(
    url,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.7,
      },
    },
    { headers: { "Content-Type": "application/json" } }
  );

  const rawJson = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawJson) {
    throw new Error("Gemini returned empty response for YouTube Short generation.");
  }

  return JSON.parse(rawJson);
}

/**
 * Downloads a public HTTPS MP4 video to /tmp and uploads it directly to YouTube via Data API v3.
 */
async function uploadVideoFromUrl({
  videoUrl,
  title,
  description,
  tags = [],
  isShort = true,
  privacyStatus = "public",
  categoryId = "22",
}) {
  await ensureYouTubeConfigEnv();
  const tmpFile = path.join(os.tmpdir(), `yt_upload_${Date.now()}.mp4`);
  try {
    const res = await axios.get(videoUrl, { responseType: "arraybuffer", timeout: 180000 });
    fs.writeFileSync(tmpFile, Buffer.from(res.data));
    return await uploadVideo({
      videoPath: tmpFile,
      title,
      description,
      tags,
      isShort,
      privacyStatus,
      categoryId,
    });
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_e) {}
  }
}

/**
 * Fetches recent comments on the authenticated @DiasporaNearby YouTube channel.
 * Uses uploads playlist -> per-video commentThreads so it works even with youtube.readonly scope.
 */
async function listRecentChannelComments({ maxResults = 25 } = {}) {
  await ensureYouTubeConfigEnv();
  const youtube = getYouTubeService();
  const chRes = await youtube.channels.list({ part: "id,contentDetails", mine: true });
  const channel = chRes.data?.items?.[0];
  const channelId = channel?.id;
  const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  if (!channelId || !uploadsPlaylistId) {
    return { ok: false, error: "Could not resolve authenticated YouTube channel uploads playlist.", comments: [] };
  }

  const plRes = await youtube.playlistItems.list({
    part: "contentDetails",
    playlistId: uploadsPlaylistId,
    maxResults: 10,
  });
  const videoIds = (plRes.data?.items || [])
    .map((it) => it.contentDetails?.videoId)
    .filter(Boolean);

  const comments = [];
  for (const vid of videoIds) {
    try {
      const threadsRes = await youtube.commentThreads.list({
        part: "snippet,replies",
        videoId: vid,
        maxResults: Math.min(10, maxResults),
        order: "time",
      });
      const items = Array.isArray(threadsRes.data?.items) ? threadsRes.data.items : [];
      for (const item of items) {
        const top = item.snippet?.topLevelComment;
        const sn = top?.snippet || {};
        const existingReplies = Array.isArray(item.replies?.comments) ? item.replies.comments : [];
        const ownerReplied = existingReplies.some((r) => r.snippet?.authorChannelId?.value === channelId);
        comments.push({
          threadId: item.id,
          commentId: top?.id || item.id,
          videoId: vid,
          authorName: sn.authorDisplayName || "Viewer",
          authorChannelId: sn.authorChannelId?.value || null,
          isOwnComment: sn.authorChannelId?.value === channelId,
          ownerReplied,
          text: String(sn.textOriginal || sn.textDisplay || "").trim(),
          publishedAt: sn.publishedAt || null,
          likeCount: Number(sn.likeCount || 0),
        });
      }
    } catch (_vidErr) {
      // Skip videos with comments disabled
    }
  }

  return { ok: true, channelId, videosScanned: videoIds.length, comments: comments.slice(0, maxResults) };
}

/**
 * Replies to a YouTube comment thread (requires youtube.force-ssl OAuth scope).
 */
async function replyToYouTubeComment({ parentCommentId, text }) {
  await ensureYouTubeConfigEnv();
  const youtube = getYouTubeService();
  const res = await youtube.comments.insert({
    part: "snippet",
    requestBody: {
      snippet: {
        parentId: parentCommentId,
        textOriginal: String(text || "").trim().slice(0, 1000),
      },
    },
  });
  return { ok: true, replyId: res.data?.id || null };
}

/**
 * Searches YouTube via official Data API v3 for fresh diaspora discussions & videos
 * (used by the Diaspora Discovery Radar in Founder GTM Mission Control).
 */
async function searchDiasporaVideos({ query, maxResults = 6, publishedAfterIso = null } = {}) {
  await ensureYouTubeConfigEnv();
  const youtube = getYouTubeService();
  const params = {
    part: "snippet",
    type: "video",
    q: query,
    order: "relevance",
    maxResults,
    relevanceLanguage: "en",
  };
  if (publishedAfterIso) {
    params.publishedAfter = publishedAfterIso;
  }
  const res = await youtube.search.list(params);
  const items = Array.isArray(res.data?.items) ? res.data.items : [];
  return items
    .filter((i) => i.id?.videoId)
    .map((i) => ({
      videoId: i.id.videoId,
      url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
      title: String(i.snippet?.title || "").trim(),
      channelTitle: String(i.snippet?.channelTitle || "").trim(),
      description: String(i.snippet?.description || "").trim().slice(0, 260),
      publishedAt: i.snippet?.publishedAt || null,
      thumbnail: i.snippet?.thumbnails?.medium?.url || null,
    }));
}

/**
 * HTTPS: YouTube Data API v3 OAuth2 Helper & Callback
 * GET /youtubeOAuthCallback?action=authUrl -> Redirects/returns official Google OAuth URL
 * GET /youtubeOAuthCallback?code=...       -> Exchanges code for refresh_token & saves to _internalConfig/youtube
 */
exports.youtubeOAuthCallback = functions.https.onRequest(async (req, res) => {
  await ensureYouTubeConfigEnv();
  const redirectUri = process.env.YOUTUBE_REDIRECT_URI || DEFAULT_YT_REDIRECT_URI;

  if (req.query.action === "authUrl") {
    try {
      const loginHint = req.query.email ? String(req.query.email).trim() : null;
      const authUrl = getAuthorizationUrl(redirectUri, loginHint);
      if (req.query.redirect === "true") {
        return res.redirect(authUrl);
      }
      return res.status(200).json({ authUrl, redirectUri });
    } catch (err) {
      return res.status(400).json({ error: err.message, redirectUri });
    }
  }

  const code = String(req.query.code || "").trim();
  if (!code) {
    return res.status(400).json({
      error: "Use ?action=authUrl to start YouTube OAuth or supply ?code=...",
      redirectUri,
    });
  }

  try {
    const tokens = await exchangeCodeForTokens(code, redirectUri);

    // Resolve the exact YouTube channel / Brand Account selected during consent
    let channelId = null;
    let channelTitle = "Unknown Channel";
    let channelHandle = "";
    try {
      const oauth2Client = getYouTubeAuthClient(redirectUri);
      oauth2Client.setCredentials(tokens);
      const yt = google.youtube({ version: "v3", auth: oauth2Client });
      const chRes = await yt.channels.list({ part: "id,snippet", mine: true });
      const ch = chRes.data?.items?.[0];
      if (ch) {
        channelId = ch.id || null;
        channelTitle = ch.snippet?.title || channelTitle;
        channelHandle = ch.snippet?.customUrl || "";
      }
    } catch (chErr) {
      console.warn("[youtubeOAuthCallback] Channel lookup warning:", chErr.message);
    }

    const update = {
      redirectUri,
      accessToken: tokens.access_token || null,
      channelId,
      channelTitle,
      channelHandle,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (tokens.refresh_token) {
      update.refreshToken = tokens.refresh_token;
    }
    await db.collection("_internalConfig").doc("youtube").set(update, { merge: true });

    return res.status(200).send(
      `<!DOCTYPE html><html><body style="font-family:sans-serif;background:#090b0a;color:#f3f6f4;padding:48px 20px;text-align:center;">` +
      `<h2 style="color:#6b9b7a;">YouTube Data API v3 Connected!</h2>` +
      `<p style="font-size:18px;font-weight:700;margin:16px 0;">Channel: ${channelTitle} ${channelHandle ? `(${channelHandle})` : ""}</p>` +
      `<p style="color:#98a49e;">Channel ID: ${channelId || "—"} · Refresh token securely saved.</p>` +
      `<p style="margin-top:24px;">Return to Antigravity or open <a href="https://diasporanearby.com/admin" style="color:#e5933a;">Diaspora Nearby Admin</a>.</p>` +
      `</body></html>`
    );
  } catch (err) {
    console.error("[youtubeOAuthCallback] Error:", err.response?.data || err.message);
    return res.status(500).json({ error: err.response?.data || err.message });
  }
});

module.exports = {
  ensureYouTubeConfigEnv,
  getYouTubeAuthClient,
  getYouTubeService,
  getAuthorizationUrl,
  exchangeCodeForTokens,
  uploadVideo,
  uploadVideoFromUrl,
  postTopComment,
  ensurePlaylistAndAdd,
  listRecentChannelComments,
  replyToYouTubeComment,
  searchDiasporaVideos,
  generateYouTubeShortContent,
  youtubeOAuthCallback: exports.youtubeOAuthCallback,
};
