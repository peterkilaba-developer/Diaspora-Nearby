/**
 * Diaspora Nearby — Scheduled Full-Episode Publisher (Tue & Fri 10:00 AM CT)
 *
 * Reads `scripts/video-studio/season1_plan.json`, finds any pre-produced ("banked")
 * episode whose `scheduledPublishDate <= today` (America/Chicago), and publishes it
 * cleanly strictly to Diaspora Nearby's official business pages: YouTube (@DiasporaNearby
 * with containsSyntheticMedia: true), Facebook Page (Diaspora Nearby), and Instagram (@diasporanearby).
 *
 * Never publishes a future episode early — daily banked episodes wait cleanly for
 * their scheduled Tue/Fri release day while their 3 Shorts drop daily!
 *
 * Usage:
 *   node scripts/video-studio/publish_scheduled_episode.cjs
 *   node scripts/video-studio/publish_scheduled_episode.cjs --episode 2 --force
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});
const { google } = require(path.join(ROOT, "functions/node_modules/googleapis"));
const { auditCopyText } = require("./audit_media_qa.cjs");

const PLAN_PATH = path.join(__dirname, "season1_plan.json");
const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";

function getChicagoDateStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { episode: null, force: false, scheduleNative: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--episode" && args[i + 1]) out.episode = Number(args[++i]);
    else if (args[i] === "--force") out.force = true;
    else if (args[i] === "--schedule-native") out.scheduleNative = true;
  }
  return out;
}

async function getFirebaseToken() {
  const cfgPath = path.join(process.env.USERPROFILE, ".config/configstore/firebase-tools.json");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const authMod = require("C:/Users/Nemo CLAW/AppData/Roaming/npm/node_modules/firebase-tools/lib/auth");
  const tok = await authMod.getAccessToken(cfg.tokens.refresh_token, cfg.tokens.scopes);
  return typeof tok === "string" ? tok : tok.access_token;
}

function verifyZeroDriftCfr(mp4Path) {
  const streams = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "stream=codec_type,avg_frame_rate,duration,nb_frames", "-of", "json", mp4Path],
      { encoding: "utf8" }
    )
  ).streams;
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  const diffMs = Math.abs(parseFloat(v.duration) - parseFloat(a.duration)) * 1000;
  if (v.avg_frame_rate !== "30/1" || diffMs > 80) {
    throw new Error(`CFR/Sync check failed for ${mp4Path}: afr=${v.avg_frame_rate}, v=${v.duration}s, a=${a.duration}s`);
  }
  return { durationSec: parseFloat(v.duration), frames: Number(v.nb_frames) };
}

(async () => {
  const opts = parseArgs();
  const plan = JSON.parse(fs.readFileSync(PLAN_PATH, "utf8"));
  const today = getChicagoDateStr();

  const due = plan.episodes.find((ep) => {
    if (opts.episode != null) return ep.episode === opts.episode && (opts.force || ep.status === "banked");
    if (opts.scheduleNative) return ep.status === "banked";
    return ep.status === "banked" && ep.scheduledPublishDate <= today;
  });

  if (!due) {
    const nextBanked = plan.episodes.find((ep) => ep.status === "banked");
    const nextPlanned = plan.episodes.find((ep) => ep.status === "planned");
    console.log(
      `📅 Today is ${today} (CT). No banked episode due yet.` +
        (nextBanked ? ` Next banked drop: Ep. ${nextBanked.episode} on ${nextBanked.scheduledPublishDate} (${nextBanked.scheduledSlot}).` : "") +
        (nextPlanned ? ` Next episode to produce: Ep. ${nextPlanned.episode} (${nextPlanned.title}).` : "")
    );
    return;
  }

  if (!due.mp4Path || !fs.existsSync(due.mp4Path)) {
    throw new Error(`Banked MP4 missing for Episode ${due.episode}: ${due.mp4Path}`);
  }

  const syncInfo = verifyZeroDriftCfr(due.mp4Path);
  console.log(`✅ Verified zero-drift CFR master for Ep. ${due.episode}: ${syncInfo.durationSec.toFixed(2)}s (${syncInfo.frames} frames @ 30/1)`);

  // Build crisp social master (~50-54 MB) in landing/video/podcasts & host via Firebase Hosting
  const webDir = path.join(ROOT, "landing/video/podcasts");
  fs.mkdirSync(webDir, { recursive: true });
  const webFile = `veo3-podcast-ep${due.episode}-full.mp4`;
  const webPath = path.join(webDir, webFile);
  if (!fs.existsSync(webPath) || fs.statSync(webPath).size < 1000000) {
    console.log(`🎬 Encoding 1080p CFR social master -> ${webPath}...`);
    execFileSync(
      "ffmpeg",
      [
        "-y", "-i", due.mp4Path,
        "-fps_mode", "cfr", "-r", "30",
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "medium", "-crf", "23", "-maxrate", "2000k", "-bufsize", "4000k",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
        "-metadata", `title=${due.title}`,
        "-metadata", "artist=Diaspora Nearby",
        "-metadata", "comment=https://diasporanearby.com",
        "-movflags", "+faststart",
        webPath,
      ],
      { stdio: "pipe" }
    );
  }
  const publicVideoUrl = `https://diasporanearby.com/video/podcasts/${webFile}`;

  console.log("🚀 Deploying social master to Firebase Hosting...");
  execFileSync("firebase", ["deploy", "--only", "hosting:landing", "--project", "diaspora-nearby-a3dac"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
  });

  const chaptersText = (due.chapters || []).map((c) => `${c.time} ${c.label}`).join("\n");
  const ytDesc =
    `Welcome to Episode ${due.episode} of The Diaspora Nearby Podcast! 🎙️🌍\n\n` +
    `${due.theme}\n\n` +
    `CHAPTERS:\n${chaptersText}\n\n` +
    `🌍 Discover and Connect with people from your home country nearby and across the world — with Dual Geographic Identity, Dual-Geography Community Chats, Community Events, and Home Country Live Radio Broadcasts:\n` +
    `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
    `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
    `🍎 iPhone (Apple TestFlight): https://testflight.apple.com/join/vB3XzPKg\n` +
    `🌐 Web App: https://diasporanearby.com/invite\n\n` +
    `👇 Comment your HOME FLAG + CITY below to see who is nearby!\n\n` +
    `#DiasporaNearbyPodcast #DiasporaNearby #AfricanDiaspora #LivingAbroad #KenyansInUSA #NigeriansInUSA #TanzaniansAbroad`;

  const copyQa = await auditCopyText({ title: due.title, description: ytDesc });
  if (!copyQa.ok) throw new Error("Copy QA failed: " + JSON.stringify(copyQa.issues));

  // 1. Upload to YouTube (@DiasporaNearby) with compliant containsSyntheticMedia: true
  const auth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI || "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/youtubeOAuthCallback"
  );
  auth.setCredentials({ refresh_token: process.env.YOUTUBE_REFRESH_TOKEN });
  const yt = google.youtube({ version: "v3", auth });

  const isFutureNativeSchedule = opts.scheduleNative && due.scheduledPublishDate && due.scheduledPublishDate > today;
  const publishAtIso = isFutureNativeSchedule ? `${due.scheduledPublishDate}T16:00:00.000Z` : undefined; // 10:00 AM CST

  console.log(
    isFutureNativeSchedule
      ? `📺 Uploading & natively scheduling Ep. ${due.episode} on @DiasporaNearby for ${publishAtIso}...`
      : `📺 Uploading Ep. ${due.episode} to @DiasporaNearby...`
  );
  const upRes = await yt.videos.insert({
    part: "snippet,status",
    requestBody: {
      snippet: {
        title: due.title.slice(0, 100),
        description: ytDesc.slice(0, 5000),
        tags: [
          "Diaspora Nearby Podcast",
          "Diaspora Nearby",
          "African Diaspora",
          "Living Abroad",
          "Kenyans in USA",
          "Nigerians in USA",
          "Tanzanians Abroad",
          "Expat Life",
          "Find Your People",
        ],
        categoryId: "22",
        defaultLanguage: "en",
      },
      status: {
        privacyStatus: isFutureNativeSchedule ? "private" : "public",
        ...(publishAtIso ? { publishAt: publishAtIso } : {}),
        embeddable: true,
        publicStatsViewable: true,
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: true,
      },
    },
    media: { body: fs.createReadStream(due.mp4Path) },
  });

  const videoId = upRes.data.id;
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
  console.log(`🎉 Ep. ${due.episode} LIVE on YouTube: ${youtubeUrl}`);

  // Add to Podcast playlist, set thumbnail if present, drop top comment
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
                `👇 Drop your HOME FLAG + CITY below to see who from back home is nearby! 🌍\n\n` +
                `Discover and Connect with people from your home country nearby and across the world:\n` +
                `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
                `🤖 Android: https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
                `🍎 iPhone (TestFlight): https://testflight.apple.com/join/vB3XzPKg`,
            },
          },
        },
      },
    });
    if (due.thumbPath && fs.existsSync(due.thumbPath)) {
      await yt.thumbnails.set({ videoId, media: { body: fs.createReadStream(due.thumbPath) } });
    }
  } catch (e) {
    console.warn("YouTube polish note:", e.message);
  }

  // Record in Firestore _socialYouTubePosts
  try {
    const at = await getFirebaseToken();
    await fetch("https://firestore.googleapis.com/v1/projects/diaspora-nearby-a3dac/databases/(default)/documents/_socialYouTubePosts", {
      method: "POST",
      headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: {
          videoId: { stringValue: videoId },
          postUrl: { stringValue: youtubeUrl },
          title: { stringValue: due.title },
          channelHandle: { stringValue: "@diasporanearby" },
          isShort: { booleanValue: false },
          postedAt: { timestampValue: new Date().toISOString() },
        },
      }),
    });
  } catch (_e) {}

  // 2. Cross-post to Facebook Page and Instagram via gtmDashboardAction (core channels: FB, IG, TikTok, YouTube, WhatsApp)
  const socialCaption = (src) =>
    `🎙️🌍 FULL EPISODE ${due.episode} IS LIVE: ${due.title.replace(/^The Diaspora Nearby Podcast Ep\.\s*\d+:\s*/i, "")}\n\n` +
    `${due.theme}\n\n` +
    `Discover and Connect with people from your home country nearby and across the world.\n\n` +
    `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=${src}\n` +
    `📺 Watch on YouTube: ${youtubeUrl}\n\n` +
    `👇 Drop your HOME FLAG + CITY below!\n\n` +
    `#DiasporaNearbyPodcast #DiasporaNearby #AfricanDiaspora #LivingAbroad`;

  const socialResults = {};
  if (isFutureNativeSchedule) {
    // Enqueue into Firebase Cloud Scheduler (native cloud queue) for FB/IG instead of publishing early!
    try {
      const r = await fetch(ACTION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
        body: JSON.stringify({
          action: "enqueue_video",
          payload: {
            videoUrl: publicVideoUrl,
            title: due.title,
            caption: socialCaption("social"),
            vibe: "podcast",
            isShort: false,
            scheduledSlot: `${due.scheduledPublishDate} 10:00 CT`,
            targets: ["facebook", "instagram"],
            source: "publish_scheduled_episode_native",
          },
        }),
      });
      socialResults.cloudQueue = await r.json();
      console.log("   [FIREBASE CLOUD QUEUE FB+IG]", JSON.stringify(socialResults.cloudQueue));
    } catch (e) {
      socialResults.cloudQueue = { error: e.message };
    }
  } else {
    for (const [target, src] of [["facebook", "fb"], ["instagram", "ig"]]) {
      try {
        const r = await fetch(ACTION_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
          body: JSON.stringify({
            action: "publish_viral_video",
            payload: { videoUrl: publicVideoUrl, title: due.title, caption: socialCaption(src), targets: [target] },
          }),
        });
        socialResults[target] = await r.json();
        console.log(`   [${target.toUpperCase()}]`, JSON.stringify(socialResults[target]));
      } catch (e) {
        socialResults[target] = { error: e.message };
      }
    }
  }

  // Update season1_plan.json
  due.status = isFutureNativeSchedule ? "scheduled_native" : "published";
  if (isFutureNativeSchedule) due.scheduledAtNative = publishAtIso;
  else due.publishedAt = new Date().toISOString();
  due.socialMp4Path = webPath;
  due.youtubeUrl = youtubeUrl;
  due.facebookUrl = socialResults.facebook?.results?.facebook?.postUrl || null;
  due.instagramUrl = socialResults.instagram?.results?.instagram?.postUrl || null;
  fs.writeFileSync(PLAN_PATH, JSON.stringify(plan, null, 2), "utf8");

  console.log(`\n✅ Episode ${due.episode} published to official Diaspora Nearby brand pages & saved in season1_plan.json!`);
  console.log("NEXT_BRAND_PAGE_POLISH:", JSON.stringify({
    episode: due.episode,
    instagramUrl: due.instagramUrl,
    facebookUrl: due.facebookUrl,
    tiktokBrandHandle: "@diaspora.nearby",
    tiktokSourceMp4: due.mp4Path,
    note: "Brand-page polish when Hub window is open: enable native AI label on @diasporanearby Instagram Reel, pin on Diaspora Nearby Facebook Page (acting as Page), and upload <48 MiB copy strictly to TikTok @diaspora.nearby with AI-generated content toggle ON (NEVER personal FB or @peter_kilaba).",
  }));
})();
