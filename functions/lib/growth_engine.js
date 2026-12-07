/**
 * Diaspora Nearby — 24/7 Autonomous Growth, Engagement & Scheduled Video Queue Engine
 *
 * Cloud Scheduler Crons (America/Chicago):
 *  1. viralPublishQueueCron   — 3x/day (9:00 AM Funny/POV, 1:30 PM Informative/Curiosity, 6:30 PM Roll-Call/Podcast Clip)
 *                               Publishes queued videos across Facebook Page, Instagram Reels & YouTube Shorts via official APIs.
 *  2. socialEngagementCron    — Every 2 hours: auto-replies to Facebook Page comments (+ private DM), Instagram Reel comments,
 *                               and scans/replies to YouTube Shorts & Podcast comments.
 *  3. diasporaDiscoveryRadarCron — Twice daily (8:00 AM & 4:00 PM): scours YouTube for fresh Kenyan, Nigerian, Tanzanian &
 *                               African diaspora discussions, drafts warm non-spammy helpful replies + video topic ideas,
 *                               and surfaces them in Founder GTM Mission Control (/gtm-admin).
 */

const axios = require("axios");
const { functions, admin, db } = require("./shared");
const { stableHash } = require("./security");

const GRAPH_API_BASE = "https://graph.facebook.com/v20.0";

const RADAR_QUERIES = [
  "Kenyans in USA",
  "Nigerians in USA",
  "African diaspora abroad",
  "Tanzanians in USA",
  "moving to USA from Africa",
  "African parents comedy abroad",
];

const DEFAULT_SCHEDULE_CONFIG = {
  enabled: true,
  postsPerDay: 3,
  timezone: "America/Chicago",
  slots: [
    { id: "morning_funny", hour: 9, minute: 0, vibe: "funny", label: "9:00 AM · Funny / Relatable POV" },
    { id: "midday_informative", hour: 13, minute: 30, vibe: "informative", label: "1:30 PM · Informative / Curiosity" },
    { id: "evening_rollcall", hour: 18, minute: 30, vibe: "rollcall", label: "6:30 PM · Roll-Call / Podcast Clip" },
  ],
};

function getCentralTimeParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = {};
  for (const p of fmt.formatToParts(now)) {
    parts[p.type] = p.value;
  }
  const hour = Number(parts.hour === "24" ? 0 : parts.hour);
  const minute = Number(parts.minute || 0);
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  return { hour, minute, dateKey };
}

async function getScheduleConfig() {
  try {
    const snap = await db.collection("_gtmControl").doc("schedule").get();
    if (snap.exists) {
      return { ...DEFAULT_SCHEDULE_CONFIG, ...(snap.data() || {}) };
    }
  } catch (_e) {}
  return DEFAULT_SCHEDULE_CONFIG;
}

/**
 * Uses Gemini 2.5 Flash to craft a warm, non-spammy, culturally grounded reply to a comment
 * or a curiosity-sparking helpful comment draft for a diaspora discussion.
 */
async function draftWarmReply({ platform, authorName, commentText, contextTitle = "", includeInviteLink = true }) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const fallback = includeInviteLink
    ? `Love this${authorName ? `, ${authorName}` : ""}! 🌍 Meet other diaspora members nearby in your town or city — living here or passing by — Android: https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby | iPhone TestFlight: https://testflight.apple.com/join/vB3XzPKg | Web: https://diasporanearby.com/invite`
    : `This hits so close to home 😂 Living abroad really is 10x easier once you realize how many people from back home live right in your neighborhood!`;

  if (!geminiKey) return fallback;

  const prompt = `
You are Peter Swai, founder of Diaspora Nearby (a free app that helps people living abroad or traveling connect with other diaspora members nearby in their town or city — whether they live there or are passing by). Never mention street addresses.
Write ONE short, warm, authentic, human reply (1 to 2 sentences max, under 260 characters) to this ${platform} ${contextTitle ? `discussion ("${contextTitle}")` : "comment"}:
Author: ${authorName || "Community member"}
Message: "${String(commentText || "").slice(0, 350)}"

RULES:
- Sound 100% like a friendly real diaspora neighbor — witty, empathetic, zero corporate marketing speak, zero spam.
- NEVER mention crypto, tokens, loans, blockchain, or invite codes.
- ${includeInviteLink
    ? "If they mentioned a city/country/flag or asked how to join/download, warmly welcome them and naturally include direct download links (Android: https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby , iPhone TestFlight: https://testflight.apple.com/join/vB3XzPKg , or https://diasporanearby.com/invite)."
    : "Do NOT drop a link or hard-sell an app — add genuine value, relate to their point, and spark natural curiosity about meeting neighbors from home nearby."}
Return ONLY the raw reply text (no quotes around it).
`;

  try {
    const res = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
      {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.75,
          maxOutputTokens: 300,
          thinkingConfig: { thinkingBudget: 0 },
        },
      },
      { timeout: 20000 }
    );
    const out = res.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (out && out.length > 10) {
      return out.replace(/^["']|["']$/g, "").slice(0, 260);
    }
  } catch (err) {
    console.warn("[GrowthEngine] Gemini reply draft fallback:", err.message);
  }
  return fallback;
}

/**
 * Polls recent Instagram Reels & feed posts on @diasporanearby via official Meta Graph API
 * and replies warmly to every unreplied comment (deduplicated in Firestore).
 */
async function pollInstagramComments({ limitMedia = 12 } = {}) {
  const socialMedia = require("./social_media");
  await socialMedia.ensureSocialConfigEnv();
  const metaPublisher = require("./meta_publisher");
  const { pageAccessToken, igAccountId } = metaPublisher.getMetaCredentials();

  if (!pageAccessToken || !igAccountId) {
    return { ok: false, error: "Missing META_PAGE_ACCESS_TOKEN or META_IG_ACCOUNT_ID", commentsProcessed: 0 };
  }

  try {
    const mediaRes = await axios.get(`${GRAPH_API_BASE}/${igAccountId}/media`, {
      params: {
        fields: "id,caption,permalink,timestamp,comments.limit(30){id,text,username,timestamp}",
        limit: limitMedia,
        access_token: pageAccessToken,
      },
      timeout: 20000,
    });

    const mediaItems = Array.isArray(mediaRes.data?.data) ? mediaRes.data.data : [];
    const processed = [];

    for (const item of mediaItems) {
      const comments = Array.isArray(item.comments?.data) ? item.comments.data : [];
      for (const c of comments) {
        const username = String(c.username || "").trim();
        if (!c.id || !c.text) continue;
        if (username.toLowerCase() === "diasporanearby") continue;

        const docId = stableHash(`ig:${c.id}`);
        const ref = db.collection("_engagementInbox").doc(docId);
        const existing = await ref.get();
        if (existing.exists) continue;

        const replyText = await draftWarmReply({
          platform: "Instagram Reel",
          authorName: username ? `@${username}` : "",
          commentText: c.text,
          includeInviteLink: true,
        });

        let replied = false;
        let replyError = null;
        try {
          await axios.post(
            `${GRAPH_API_BASE}/${c.id}/replies`,
            { message: replyText, access_token: pageAccessToken },
            { timeout: 15000 }
          );
          replied = true;
        } catch (repErr) {
          replyError = repErr.response?.data?.error?.message || repErr.message;
        }

        const record = {
          platform: "instagram",
          commentId: c.id,
          mediaId: item.id,
          postUrl: item.permalink || null,
          authorName: username ? `@${username}` : "IG Viewer",
          commentText: String(c.text).slice(0, 280),
          replyText,
          replied,
          replyError,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        await ref.set(record);
        processed.push(record);
      }
    }

    return { ok: true, mediaScanned: mediaItems.length, commentsProcessed: processed.length };
  } catch (err) {
    return {
      ok: false,
      error: err.response?.data?.error?.message || err.message,
      commentsProcessed: 0,
    };
  }
}

/**
 * Polls recent YouTube channel comments (Shorts & Podcasts) via official YouTube Data API v3,
 * drafts warm replies, auto-posts if youtube.force-ssl scope is granted, and logs all to _engagementInbox.
 */
async function pollYouTubeComments({ maxResults = 25 } = {}) {
  const socialMedia = require("./social_media");
  await socialMedia.ensureSocialConfigEnv();
  const yt = require("./youtube_automation");

  try {
    const listed = await yt.listRecentChannelComments({ maxResults });
    if (!listed.ok) {
      return { ok: false, error: listed.error, commentsProcessed: 0 };
    }

    const processed = [];
    for (const c of listed.comments) {
      if (c.isOwnComment || c.ownerReplied || !c.text) continue;
      const docId = stableHash(`yt:${c.commentId}`);
      const ref = db.collection("_engagementInbox").doc(docId);
      const existing = await ref.get();
      if (existing.exists) continue;

      const replyText = await draftWarmReply({
        platform: "YouTube",
        authorName: c.authorName,
        commentText: c.text,
        includeInviteLink: true,
      });

      let replied = false;
      let replyError = null;
      try {
        await yt.replyToYouTubeComment({ parentCommentId: c.commentId, text: replyText });
        replied = true;
      } catch (repErr) {
        replyError = repErr.response?.data?.error?.message || repErr.message;
      }

      const record = {
        platform: "youtube",
        commentId: c.commentId,
        videoId: c.videoId,
        postUrl: c.videoId ? `https://www.youtube.com/watch?v=${c.videoId}&lc=${c.commentId}` : null,
        authorName: c.authorName,
        commentText: c.text.slice(0, 280),
        replyText,
        replied,
        replyError,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      };
      await ref.set(record);
      processed.push(record);
    }

    return { ok: true, commentsScanned: listed.comments.length, commentsProcessed: processed.length };
  } catch (err) {
    return {
      ok: false,
      error: err.response?.data?.error?.message || err.message,
      commentsProcessed: 0,
    };
  }
}

/**
 * Runs complete 3-platform official-API engagement sweep (Facebook Page + Instagram Reels + YouTube).
 */
async function executeEngagementSweep() {
  const outreachBot = require("./outreach_bot");
  const [fbRes, igRes, ytRes] = await Promise.all([
    outreachBot.pollFacebookPageComments({ limitPosts: 15 }).catch((e) => ({ ok: false, error: e.message })),
    pollInstagramComments({ limitMedia: 12 }),
    pollYouTubeComments({ maxResults: 25 }),
  ]);

  const totalProcessed =
    (fbRes.commentsProcessed || 0) +
    (igRes.commentsProcessed || 0) +
    (ytRes.commentsProcessed || 0);

  if (totalProcessed > 0) {
    await db.collection("_gtmActivityLog").add({
      category: "engagement",
      title: `24/7 Engagement Agent: ${totalProcessed} new comment(s) handled`,
      details: `FB: ${fbRes.commentsProcessed || 0} | IG: ${igRes.commentsProcessed || 0} | YT: ${ytRes.commentsProcessed || 0}`,
      status: "done",
      actor: "socialEngagementCron",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }

  return { ok: true, totalProcessed, facebook: fbRes, instagram: igRes, youtube: ytRes };
}

/**
 * Scours YouTube via official Data API v3 for fresh Kenyan, Nigerian, Tanzanian & African diaspora
 * videos/discussions, generates warm non-spammy conversation replies + video ideas, and saves to _discoveryRadar.
 */
async function executeDiscoveryRadarSweep({ maxQueries = 2 } = {}) {
  const socialMedia = require("./social_media");
  await socialMedia.ensureSocialConfigEnv();
  const yt = require("./youtube_automation");

  const daySlot = Math.floor(Date.now() / (1000 * 60 * 60 * 6));
  const selectedQueries = [];
  for (let i = 0; i < Math.min(maxQueries, RADAR_QUERIES.length); i++) {
    selectedQueries.push(RADAR_QUERIES[(daySlot + i) % RADAR_QUERIES.length]);
  }

  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const discovered = [];

  for (const q of selectedQueries) {
    try {
      const videos = await yt.searchDiasporaVideos({
        query: q,
        maxResults: 4,
        publishedAfterIso: ninetyDaysAgo,
      });

      const skipPattern = /\b(extradit\w*|arrest\w*|murder\w*|crime|scam\w*|fraud\w*|killed|shooting|prison|indict\w*|traffick\w*)\b/i;

      for (const v of videos) {
        if (skipPattern.test(`${v.title} ${v.description}`)) continue;
        const docId = stableHash(`radar:yt:${v.videoId}`);
        const ref = db.collection("_discoveryRadar").doc(docId);
        const existing = await ref.get();
        if (existing.exists) continue;

        const suggestedReply = await draftWarmReply({
          platform: "YouTube video",
          authorName: v.channelTitle,
          commentText: `${v.title} — ${v.description}`,
          contextTitle: v.title,
          includeInviteLink: false,
        });

        const item = {
          platform: "youtube",
          query: q,
          videoId: v.videoId,
          url: v.url,
          title: v.title,
          channelTitle: v.channelTitle,
          description: v.description,
          publishedAt: v.publishedAt,
          thumbnail: v.thumbnail,
          suggestedReply,
          status: "new",
          discoveredAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        await ref.set(item);
        discovered.push(item);
      }
    } catch (qErr) {
      console.warn(`[DiscoveryRadar] Query "${q}" warning:`, qErr.response?.data?.error?.message || qErr.message);
    }
  }

  await db.collection("_gtmActivityLog").add({
    category: "radar",
    title: `Diaspora Discovery Radar: ${discovered.length} fresh discussion(s) surfaced`,
    details: `Scanned queries: ${selectedQueries.join(" | ")}`,
    status: "done",
    actor: "diasporaDiscoveryRadarCron",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { ok: true, queries: selectedQueries, newCount: discovered.length, discovered };
}

/**
 * Enqueues a ready video (Short or Long-Form Podcast) into _viralVideoQueue for scheduled multi-platform drops.
 */
async function enqueueViralVideo({
  videoUrl,
  title,
  caption,
  vibe = "funny",
  isShort = true,
  targets = ["facebook", "instagram", "youtube"],
  scheduledSlot = null,
  source = "studio",
}) {
  if (!videoUrl || !title || !caption) {
    throw new Error("videoUrl, title, and caption are required to enqueue a video.");
  }
  const cleanUrl = String(videoUrl).trim();
  const doc = {
    videoUrl: cleanUrl,
    title: String(title).trim().slice(0, 100),
    caption: String(caption).trim(),
    vibe: String(vibe || "funny"),
    isShort: isShort !== false,
    targets: Array.isArray(targets) && targets.length ? targets : ["facebook", "instagram", "youtube"],
    scheduledSlot: scheduledSlot || null,
    source,
    status: "queued",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  };
  // Deduplicate by videoUrl so re-mastering or retrying never creates duplicate queued slots!
  const existingSnap = await db
    .collection("_viralVideoQueue")
    .where("status", "==", "queued")
    .where("videoUrl", "==", cleanUrl)
    .limit(1)
    .get();
  if (!existingSnap.empty) {
    const existingRef = existingSnap.docs[0].ref;
    await existingRef.set(doc, { merge: true });
    return { id: existingRef.id, deduplicated: true, ...doc, createdAt: new Date().toISOString() };
  }
  const ref = await db.collection("_viralVideoQueue").add(doc);
  return { id: ref.id, ...doc, createdAt: new Date().toISOString() };
}

/**
 * Publishes the next queued video from _viralVideoQueue for the given vibe/slot across
 * Facebook Page, Instagram Reels, and YouTube Shorts/Podcasts via official APIs.
 */
async function publishNextQueuedVideo({ preferredVibe = null, slotLabel = "Scheduled Drop", allowFallbackCard = true } = {}) {
  const socialMedia = require("./social_media");
  await socialMedia.ensureSocialConfigEnv();
  const metaPublisher = require("./meta_publisher");
  const yt = require("./youtube_automation");

  const snap = await db
    .collection("_viralVideoQueue")
    .where("status", "==", "queued")
    .limit(20)
    .get();

  const candidates = snap.docs
    .map((d) => ({ id: d.id, ref: d.ref, ...(d.data() || {}) }))
    .sort((a, b) => {
      const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return ta - tb;
    });

  let picked = null;
  if (preferredVibe) {
    picked = candidates.find((c) => String(c.vibe || "").toLowerCase() === preferredVibe.toLowerCase()) || null;
  }
  if (!picked && candidates.length > 0) {
    picked = candidates[0];
  }

  if (!picked) {
    if (!allowFallbackCard) {
      return { ok: true, published: false, reason: "queue_empty" };
    }
    // Keep the 3x/day rhythm alive with a fresh funny/curiosity visual post on FB Page + IG
    const fallbackTopics = {
      funny:
        "Funny relatable POV: Hearing your home language in a grocery store abroad and pretending not to eavesdrop while realizing they live 5 minutes away",
      informative:
        "How Diaspora Nearby lets you connect with other diaspora members nearby in your town or city — whether they live there or are just passing by",
      rollcall:
        "Diaspora City Roll Call (Houston · Dallas · Atlanta · DMV · Seattle · London · Toronto): Comment your home flag + city below to see who lives near you!",
    };
    const topic = fallbackTopics[preferredVibe] || fallbackTopics.funny;
    const cardUrl = metaPublisher.getRotatingVisualCardUrl(topic);
    const results = {};

    try {
      const fbMsg = await socialMedia.generateDiasporaContent({ platform: "facebook", topic, corridor: "global", lang: "en" });
      results.facebook = await metaPublisher.postPhotoToFacebookPage({ imageUrl: cardUrl, caption: fbMsg });
      await db.collection("_socialFacebookPosts").add({
        postId: results.facebook.photoId || results.facebook.postId,
        postUrl: results.facebook.postUrl,
        imageUrl: cardUrl,
        text: fbMsg,
        topic,
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (e) {
      results.facebook = { error: e.message };
    }

    try {
      const igCap = await socialMedia.generateDiasporaContent({ platform: "instagram", topic, corridor: "global", lang: "en" });
      results.instagram = await metaPublisher.postPhotoToInstagram({ imageUrl: cardUrl, caption: igCap });
      await db.collection("_socialInstagramPosts").add({
        mediaId: results.instagram.mediaId,
        postUrl: results.instagram.postUrl,
        imageUrl: cardUrl,
        caption: igCap,
        topic,
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (e) {
      results.instagram = { error: e.message };
    }

    await db.collection("_gtmActivityLog").add({
      category: "social",
      title: `Scheduled Drop (${slotLabel}) — Fresh Visual Roll-Call`,
      details: `Queue was empty, published fresh FB + IG visual post automatically. FB: ${results.facebook?.postUrl || "err"} | IG: ${results.instagram?.postUrl || "err"}`,
      status: "done",
      url: results.instagram?.postUrl || results.facebook?.postUrl || null,
      actor: "viralPublishQueueCron",
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return { ok: true, published: true, type: "fallback_visual", slotLabel, results };
  }

  // Mark publishing to prevent double-posts
  await picked.ref.set(
    { status: "publishing", publishStartedAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );

  const targets = Array.isArray(picked.targets) ? picked.targets : ["facebook", "instagram", "youtube"];
  const results = {};

  if (targets.includes("facebook")) {
    try {
      const fbRes = await metaPublisher.postVideoToFacebookPage({
        videoUrl: picked.videoUrl,
        title: picked.title,
        description: picked.caption,
      });
      results.facebook = fbRes;
      await db.collection("_socialFacebookPosts").add({
        postId: fbRes.videoId,
        postUrl: fbRes.postUrl,
        videoUrl: picked.videoUrl,
        text: picked.caption,
        mediaType: "VIDEO",
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      results.facebook = { error: err.response?.data?.error?.message || err.message };
    }
  }

  if (targets.includes("instagram") && picked.isShort !== false) {
    try {
      const igRes = await metaPublisher.postReelToInstagram({
        videoUrl: picked.videoUrl,
        caption: picked.caption,
      });
      results.instagram = igRes;
      await db.collection("_socialInstagramPosts").add({
        mediaId: igRes.mediaId,
        postUrl: igRes.postUrl,
        videoUrl: picked.videoUrl,
        caption: picked.caption,
        mediaType: "REELS",
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      results.instagram = { error: err.response?.data?.error?.message || err.message };
    }
  }

  if (targets.includes("youtube")) {
    try {
      const ytRes = await yt.uploadVideoFromUrl({
        videoUrl: picked.videoUrl,
        title: picked.title,
        description: picked.caption,
        isShort: picked.isShort !== false,
        privacyStatus: "public",
      });
      results.youtube = ytRes;
      await db.collection("_socialYouTubePosts").add({
        videoId: ytRes.videoId,
        postUrl: ytRes.videoUrl,
        title: ytRes.title,
        isShort: picked.isShort !== false,
        videoUrl: picked.videoUrl,
        postedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      results.youtube = { error: err.response?.data?.error?.message || err.message };
    }
  }

  const liveUrls = [
    results.facebook?.postUrl,
    results.instagram?.postUrl,
    results.youtube?.videoUrl,
  ].filter(Boolean);

  await picked.ref.set(
    {
      status: liveUrls.length > 0 ? "published" : "failed",
      results,
      liveUrls,
      slotLabel,
      publishedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.collection("_gtmActivityLog").add({
    category: "video",
    title: `Auto-Published (${slotLabel}): ${picked.title}`,
    details: liveUrls.join(" | ") || JSON.stringify(results).slice(0, 350),
    status: liveUrls.length > 0 ? "done" : "warning",
    url: liveUrls[0] || picked.videoUrl,
    actor: "viralPublishQueueCron",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { ok: liveUrls.length > 0, published: true, queueId: picked.id, title: picked.title, liveUrls, results };
}

// ── Cloud Scheduler Crons ──

/**
 * Scheduled 3x/Day Multi-Platform Video & Content Publisher
 * Fires at :00 and :30 during configured America/Chicago hours and matches configured slots
 * (default: 9:00 AM Funny/POV, 1:30 PM Informative/Curiosity, 6:30 PM Roll-Call/Podcast Clip).
 */
exports.viralPublishQueueCron = functions
  .runWith({ timeoutSeconds: 300, memory: "1GB" })
  .pubsub
  .schedule("0,30 8,9,10,11,12,13,14,17,18,19,20 * * *")
  .timeZone("America/Chicago")
  .onRun(async () => {
    const cfg = await getScheduleConfig();
    if (!cfg.enabled) {
      console.log("[viralPublishQueueCron] Schedule paused via _gtmControl/schedule.");
      return null;
    }

    const { hour, minute, dateKey } = getCentralTimeParts(new Date());
    const slots = Array.isArray(cfg.slots) ? cfg.slots : DEFAULT_SCHEDULE_CONFIG.slots;
    const matched = slots.find(
      (s) => Number(s.hour) === hour && Math.abs(Number(s.minute || 0) - minute) <= 10
    );

    if (!matched) {
      return null;
    }

    // Deduplicate per date + slotId
    const lockRef = db.collection("_gtmScheduleRuns").doc(`${dateKey}_${matched.id}`);
    const lockSnap = await lockRef.get();
    if (lockSnap.exists) {
      console.log(`[viralPublishQueueCron] Slot ${dateKey}_${matched.id} already executed.`);
      return null;
    }
    await lockRef.set({
      dateKey,
      slotId: matched.id,
      vibe: matched.vibe,
      startedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    console.log(`🚀 [viralPublishQueueCron] Firing slot ${matched.label} (${matched.vibe})...`);
    const result = await publishNextQueuedVideo({
      preferredVibe: matched.vibe,
      slotLabel: matched.label,
      allowFallbackCard: true,
    });
    await lockRef.set({ completedAt: admin.firestore.FieldValue.serverTimestamp(), ok: result.ok }, { merge: true });
    return result;
  });

/**
 * Scheduled 24/7 Official-API Engagement Responder
 * Runs every 2 hours (America/Chicago) across Facebook Page, Instagram Reels & YouTube.
 */
exports.socialEngagementCron = functions
  .runWith({ timeoutSeconds: 240, memory: "512MB" })
  .pubsub
  .schedule("0 */2 * * *")
  .timeZone("America/Chicago")
  .onRun(async () => {
    console.log("💬 [socialEngagementCron] Sweeping FB Page, IG Reels & YouTube comments...");
    return await executeEngagementSweep();
  });

/**
 * Scheduled Diaspora Discovery Radar
 * Runs twice daily at 8:00 AM and 4:00 PM America/Chicago to surface fresh diaspora discussions
 * and warm, non-spammy helpful reply drafts in Founder GTM Mission Control (/gtm-admin).
 */
exports.diasporaDiscoveryRadarCron = functions
  .runWith({ timeoutSeconds: 240, memory: "512MB" })
  .pubsub
  .schedule("0 8,16 * * *")
  .timeZone("America/Chicago")
  .onRun(async () => {
    console.log("📡 [diasporaDiscoveryRadarCron] Scouring YouTube for fresh diaspora discussions...");
    return await executeDiscoveryRadarSweep({ maxQueries: 2 });
  });

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby";
const TESTFLIGHT_URL = "https://testflight.apple.com/join/vB3XzPKg";
const WEB_INVITE_URL = "https://diasporanearby.com/invite";

/**
 * Smart OS-Detecting 1-Tap Download & Platform Attribution Redirect:
 *   GET https://diasporanearby.com/go?src=yt_ep1
 *   - Android -> Google Play Store (with utm_source referrer)
 *   - iPhone / iPad -> Apple TestFlight
 *   - Desktop / Other -> https://diasporanearby.com/invite?src=...
 * Logs atomic attribution counters in `_gtmStats/installClicks` for /admin!
 */
exports.smartDownloadRedirect = functions.https.onRequest(async (req, res) => {
  const ua = String(req.headers["user-agent"] || "");
  const rawSrc = String(req.query.src || req.query.utm_source || req.path.replace(/^\/go\/?/, "") || "direct")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32) || "direct";
  const campaign = String(req.query.c || req.query.utm_campaign || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 32);

  let platform = "web";
  let targetUrl = `${WEB_INVITE_URL}?src=${encodeURIComponent(rawSrc)}${campaign ? `&c=${encodeURIComponent(campaign)}` : ""}`;

  if (/android/i.test(ua)) {
    platform = "android";
    const referrer = encodeURIComponent(`utm_source=${rawSrc}${campaign ? `&utm_campaign=${campaign}` : ""}`);
    targetUrl = `${PLAY_STORE_URL}&referrer=${referrer}`;
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    platform = "ios";
    targetUrl = TESTFLIGHT_URL;
  }

  // Record attribution cleanly (bounded timeout so redirect stays instant!)
  try {
    await Promise.race([
      Promise.all([
        db.collection("_gtmStats").doc("installClicks").set(
          {
            total: admin.firestore.FieldValue.increment(1),
            byPlatform: { [platform]: admin.firestore.FieldValue.increment(1) },
            bySource: { [rawSrc]: admin.firestore.FieldValue.increment(1) },
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        ),
        db.collection("_installClicks").add({
          src: rawSrc,
          campaign: campaign || null,
          platform,
          targetUrl,
          referer: String(req.headers.referer || "").slice(0, 180) || null,
          at: admin.firestore.FieldValue.serverTimestamp(),
        }),
      ]),
      new Promise((r) => setTimeout(r, 900)),
    ]);
  } catch (err) {
    console.warn("[smartDownloadRedirect] Click log warning:", err.message);
  }

  res.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return res.redirect(302, targetUrl);
});

module.exports = {
  DEFAULT_SCHEDULE_CONFIG,
  getScheduleConfig,
  draftWarmReply,
  pollInstagramComments,
  pollYouTubeComments,
  executeEngagementSweep,
  executeDiscoveryRadarSweep,
  enqueueViralVideo,
  publishNextQueuedVideo,
  smartDownloadRedirect: exports.smartDownloadRedirect,
  viralPublishQueueCron: exports.viralPublishQueueCron,
  socialEngagementCron: exports.socialEngagementCron,
  diasporaDiscoveryRadarCron: exports.diasporaDiscoveryRadarCron,
};
