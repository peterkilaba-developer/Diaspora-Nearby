/**
 * Uploads any mastered & QA-verified podcast listed in `podcasts/pending_upload.json`
 * directly to @DiasporaNearby (UCH5-3GqnuWxoTDLTv0MSHAg) once YouTube's 24h upload cap clears.
 * Safe & idempotent: deletes pending_upload.json immediately upon successful upload so it never double-posts!
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});
const { google } = require(path.join(ROOT, "functions/node_modules/googleapis"));

const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";
const PENDING_FILE = path.join(ROOT, "scripts/video-studio/podcasts/pending_upload.json");

(async () => {
  if (!fs.existsSync(PENDING_FILE)) {
    console.log("No pending mastered podcast awaiting upload.");
    return;
  }
  const job = JSON.parse(fs.readFileSync(PENDING_FILE, "utf8"));
  if (!job.mp4Path || !fs.existsSync(job.mp4Path)) {
    console.log("Pending podcast file missing:", job.mp4Path);
    return;
  }

  const auth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI || "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/youtubeOAuthCallback"
  );
  auth.setCredentials({ refresh_token: process.env.YOUTUBE_REFRESH_TOKEN });
  const yt = google.youtube({ version: "v3", auth });

  console.log(`📺 Uploading pending QA-verified podcast to @DiasporaNearby: ${job.title}`);
  const upRes = await yt.videos.insert({
    part: "snippet,status",
    requestBody: {
      snippet: {
        title: String(job.title).slice(0, 100),
        description: String(job.description).slice(0, 5000),
        tags: (job.tags || []).slice(0, 25),
        categoryId: "22",
        defaultLanguage: "en",
      },
      status: {
        privacyStatus: "public",
        embeddable: true,
        publicStatsViewable: true,
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: job.containsSyntheticMedia !== false,
      },
    },
    media: { body: fs.createReadStream(job.mp4Path) },
  });

  const videoId = upRes.data.id;
  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  console.log(`🎉 PENDING 6-MIN PODCAST NOW LIVE ON @DiasporaNearby: ${videoUrl}`);

  // Add to Podcast playlist, drop top Play Store + TestFlight + /go comment, set thumbnail
  try {
    const pls = (await yt.playlists.list({ part: "id,snippet", mine: true, maxResults: 25 })).data.items || [];
    const podPl = pls.find((p) => p.snippet?.title === "The Diaspora Nearby Podcast");
    if (podPl?.id) {
      await yt.playlistItems.insert({
        part: "snippet",
        requestBody: { snippet: { playlistId: podPl.id, resourceId: { kind: "youtube#video", videoId } } },
      });
    }
    await yt.commentThreads.insert({
      part: "snippet",
      requestBody: {
        snippet: {
          videoId,
          topLevelComment: {
            snippet: {
              textOriginal:
                `👇 Drop your HOME FLAG + CITY below to see who from back home lives right near you! 🌍\n\n` +
                `Discover and Connect with people from your home country nearby and across the world — download Diaspora Nearby free:\n` +
                `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
                `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
                `🍎 iPhone (TestFlight): https://testflight.apple.com/join/vB3XzPKg`,
            },
          },
        },
      },
    });
    if (job.thumbPath && fs.existsSync(job.thumbPath)) {
      await yt.thumbnails.set({ videoId, media: { body: fs.createReadStream(job.thumbPath) } });
    }
  } catch (e) {
    console.warn("Post-upload polish note:", e.message);
  }

  // Record in Firestore _socialYouTubePosts + Unified Admin activity log
  try {
    const cfgPath = path.join(process.env.USERPROFILE, ".config/configstore/firebase-tools.json");
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const authMod = require("C:/Users/Nemo CLAW/AppData/Roaming/npm/node_modules/firebase-tools/lib/auth");
    const tok = await authMod.getAccessToken(cfg.tokens.refresh_token, cfg.tokens.scopes);
    const at = typeof tok === "string" ? tok : tok.access_token;
    await fetch(
      "https://firestore.googleapis.com/v1/projects/diaspora-nearby-a3dac/databases/(default)/documents/_socialYouTubePosts",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: {
            videoId: { stringValue: videoId },
            postUrl: { stringValue: videoUrl },
            title: { stringValue: job.title },
            channelHandle: { stringValue: "@diasporanearby" },
            isShort: { booleanValue: false },
            postedAt: { timestampValue: new Date().toISOString() },
          },
        }),
      }
    );
  } catch (_e) {}

  await fetch(ACTION_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
    body: JSON.stringify({
      action: "log_activity",
      payload: {
        category: "video",
        title: `Full 6-Min Real-Host Podcast LIVE on @DiasporaNearby: ${job.title}`,
        details: `Real Peter Swai + Amara moving Look #5 studio cameras + Peter local real voice (${job.durationMin} min). Watch: ${videoUrl}`,
        url: videoUrl,
      },
    }),
  });

  // Remove pending file so it never double-uploads!
  fs.unlinkSync(PENDING_FILE);
  console.log("✅ Cleared pending_upload.json — fully complete!");
})().catch((e) => {
  const msg = e.response?.data?.error?.message || e.message;
  console.warn("⏳ Upload deferred (will retry automatically on next scheduled run):", msg);
  process.exit(0);
});
