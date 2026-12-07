/**
 * Diaspora Nearby — YouTube Channel Optimization, Conversion Links, Playlists & Thumbnail Manager
 *
 * Updates @DiasporaNearby (UCH5-3GqnuWxoTDLTv0MSHAg) via official YouTube Data API v3:
 *  1. Replaces outdated channel description/keywords with clean single-wedge consumer mission
 *     + direct Android Google Play Store & Apple TestFlight download links!
 *  2. Creates structured playlists ("The Diaspora Nearby Podcast" + "Diaspora Life Abroad — Funny & Real Shorts").
 *  3. Updates existing public videos with direct Play Store + TestFlight CTAs, playlist membership,
 *     and a warm top engagement comment inviting viewers to drop their HOME FLAG + CITY.
 *  4. Generates & uploads a high-CTR 1280x720 custom thumbnail featuring BOTH Peter Swai & Amara for Episode 1.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});
const { google } = require(path.join(ROOT, "functions/node_modules/googleapis"));

const PLAY_URL = "https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby";
const TESTFLIGHT_URL = "https://testflight.apple.com/join/vB3XzPKg";
const WEB_URL = "https://diasporanearby.com/invite";

const STORE_CTA =
  `🌍 Discover other diaspora members nearby in your town or city — whether they live there or are passing by:\n` +
  `🤖 Android (Google Play): ${PLAY_URL}\n` +
  `🍎 iPhone (Apple TestFlight): ${TESTFLIGHT_URL}\n` +
  `🌐 Web App: ${WEB_URL}\n\n` +
  `👇 Comment your HOME FLAG + CITY below to see who lives near you!`;

const CHANNEL_DESCRIPTION =
  `Welcome to Diaspora Nearby (@DiasporaNearby) — discover and connect with people from your home country living right near you! 🌍✨\n\n` +
  `Founded by Peter Swai (who moved from Tanzania to the U.S. in 1998 and started from zero across five cities), Diaspora Nearby helps Kenyans, Nigerians, Tanzanians, Ghanaians, Ethiopians, and global diaspora communities connect with compatriots nearby in their town or city — whether they live there or are just passing by.\n\n` +
  `🎙️ Watch The Diaspora Nearby Podcast & daily hilarious Shorts about real life abroad!\n\n` +
  `DOWNLOAD DIASPORA NEARBY FREE:\n` +
  `🤖 Android (Google Play Store): ${PLAY_URL}\n` +
  `🍎 iPhone (Apple TestFlight): ${TESTFLIGHT_URL}\n` +
  `🌐 Web App: ${WEB_URL}\n\n` +
  `📱 Follow us on Instagram, Facebook & TikTok: @diasporanearby`;

const TOP_COMMENT =
  `👇 Drop your HOME FLAG + CITY below to see who from back home lives right near you! 🌍\n\n` +
  `Download Diaspora Nearby free — connect with diaspora members nearby in your town or city (living here or passing by):\n` +
  `🤖 Android (Google Play): ${PLAY_URL}\n` +
  `🍎 iPhone (TestFlight): ${TESTFLIGHT_URL}\n` +
  `🌐 Web: ${WEB_URL}`;

function getYT() {
  const auth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI || "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/youtubeOAuthCallback"
  );
  auth.setCredentials({ refresh_token: process.env.YOUTUBE_REFRESH_TOKEN });
  return google.youtube({ version: "v3", auth });
}

async function ensurePlaylist(yt, title, description) {
  const pls = await yt.playlists.list({ part: "id,snippet", mine: true, maxResults: 25 });
  const existing = (pls.data?.items || []).find((p) => p.snippet?.title === title);
  if (existing) return existing.id;
  const created = await yt.playlists.insert({
    part: "snippet,status",
    requestBody: {
      snippet: { title, description },
      status: { privacyStatus: "public" },
    },
  });
  return created.data.id;
}

async function addToPlaylistSafe(yt, playlistId, videoId) {
  const items = await yt.playlistItems.list({ part: "contentDetails", playlistId, maxResults: 50 });
  if ((items.data?.items || []).some((it) => it.contentDetails?.videoId === videoId)) return false;
  await yt.playlistItems.insert({
    part: "snippet",
    requestBody: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } },
  });
  return true;
}

async function ensureTopComment(yt, videoId, channelId) {
  try {
    const existing = await yt.commentThreads.list({ part: "snippet", videoId, maxResults: 10 });
    const hasOwn = (existing.data?.items || []).some(
      (t) => t.snippet?.topLevelComment?.snippet?.authorChannelId?.value === channelId
    );
    if (hasOwn) return "already_present";
    await yt.commentThreads.insert({
      part: "snippet",
      requestBody: {
        snippet: {
          videoId,
          topLevelComment: { snippet: { textOriginal: TOP_COMMENT } },
        },
      },
    });
    return "posted";
  } catch (e) {
    return "warn:" + (e.response?.data?.error?.message || e.message);
  }
}

function generateEpisode1Thumbnail(outJpg) {
  const wideFrame = path.join(ROOT, "scripts/video-studio/flow_upload_pack/look_5_forest-sand/3_wide_two_hosts_look5.png");
  if (!fs.existsSync(wideFrame)) return false;
  const assPath = outJpg.replace(/\.jpg$/, ".ass");
  fs.writeFileSync(
    assPath,
    `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Badge,Arial,34,&H006BF0B4,&H00FFFFFF,&H0008120C,&H90000000,-1,0,0,0,100,100,2,0,1,4,3,7,48,48,32,1
Style: Headline,Arial,68,&H00FFFFFF,&H00FFFFFF,&H00050A07,&H90000000,-1,0,0,0,100,100,1,0,1,6,4,1,48,48,118,1
Style: Sub,Arial,44,&H003A93E5,&H00FFFFFF,&H00050A07,&H90000000,-1,0,0,0,100,100,1,0,1,4,3,1,48,48,48,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:05.00,Badge,,0,0,0,,THE DIASPORA NEARBY PODCAST  ·  EP. 1
Dialogue: 0,0:00:00.00,0:00:05.00,Headline,,0,0,0,,HEARING YOUR LANGUAGE\\NIN THE GROCERY STORE
Dialogue: 0,0:00:00.00,0:00:05.00,Sub,,0,0,0,,+ 500-PERSON WHATSAPP GROUP CHAOS
`,
    "utf8"
  );
  const assEsc = assPath.replace(/\\/g, "/").replace(":", "\\:");
  execFileSync(
    "ffmpeg",
    [
      "-y", "-i", wideFrame,
      "-vf", `scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720,eq=contrast=1.06:saturation=1.08,ass='${assEsc}'`,
      "-frames:v", "1", "-q:v", "2",
      outJpg,
    ],
    { stdio: "pipe" }
  );
  try { fs.unlinkSync(assPath); } catch (_e) {}
  return fs.existsSync(outJpg);
}

async function main() {
  const yt = getYT();
  const chRes = await yt.channels.list({ part: "id,snippet,brandingSettings", mine: true });
  const ch = chRes.data.items?.[0];
  if (!ch) throw new Error("No authenticated YouTube channel found.");
  console.log(`📺 Optimizing Channel: ${ch.snippet.title} (${ch.snippet.customUrl}, ${ch.id})`);

  // 1. Update Channel Description & Keywords (remove old crypto/loan copy!)
  const brandChannel = {
    ...(ch.brandingSettings?.channel || {}),
    description: CHANNEL_DESCRIPTION,
    keywords: `"Diaspora Nearby" "African Diaspora" "Kenyans in USA" "Nigerians in USA" "Tanzanians Abroad" "Living Abroad" "Expat Life" "Diaspora Podcast" "Find Your People"`,
    unsubscribedTrailer: "VSBw1L9JCdA",
  };
  await yt.channels.update({
    part: "brandingSettings",
    requestBody: {
      id: ch.id,
      brandingSettings: { channel: brandChannel },
    },
  });
  console.log("✅ Updated @DiasporaNearby channel bio, keywords, and trailer (zero crypto copy, direct Play Store + TestFlight links)!");

  // 2. Create Playlists
  const podcastPlId = await ensurePlaylist(
    yt,
    "The Diaspora Nearby Podcast",
    `Official episodes of The Diaspora Nearby Podcast hosted by founder Peter Swai & Amara.\n\n${STORE_CTA}`
  );
  const shortsPlId = await ensurePlaylist(
    yt,
    "Diaspora Life Abroad — Funny & Real Shorts",
    `Funny POVs, cultural roll-calls, and real-life diaspora tips abroad.\n\n${STORE_CTA}`
  );
  console.log(`✅ Playlists ready: Podcast=${podcastPlId} | Shorts=${shortsPlId}`);

  // 3. Upgrade existing public videos (Ep. 1 VSBw1L9JCdA + 1:30 PM Short XwrDfwi_y2M) with direct store CTAs, playlists & top comments
  const existingPublic = [
    {
      id: "VSBw1L9JCdA",
      isShort: false,
      title: "The Diaspora Nearby Podcast Ep. 1: Grocery Store Language Moments & 500-Person WhatsApp Chats",
      description:
        `Welcome to Episode 1 of The Diaspora Nearby Podcast! 🎙️🌍\n\n` +
        `Ever heard someone speaking your home language in a grocery store abroad and instantly froze? Or asked for a trusted mechanic in a 500-person diaspora WhatsApp group only to get 47 "Good Morning" flower stickers? 😂\n\n` +
        `Founder Peter Swai and co-host Amara break down the funniest real-life diaspora moments abroad — and how Diaspora Nearby connects you with other diaspora members nearby in your town or city, whether they live there or are passing by.\n\n` +
        `${STORE_CTA}\n\n` +
        `#DiasporaNearby #DiasporaNearbyPodcast #AfricanDiaspora #LivingAbroad #KenyansInUSA #NigeriansInUSA #TanzaniansAbroad #FindYourPeople`,
    },
    {
      id: "XwrDfwi_y2M",
      isShort: true,
      title: "My Tanzanian Neighbor Was 3 Blocks Away! #Shorts",
      description:
        `Imagine living in a new city for years and realizing someone from your exact hometown lives 3 blocks away! 🌍✨\n\n` +
        `${STORE_CTA}\n\n` +
        `#Shorts #DiasporaNearby #TanzaniansAbroad #AfricanDiaspora #KenyansInUSA #NigeriansInUSA #LivingAbroad #FindYourPeople`,
    },
  ];

  for (const v of existingPublic) {
    await yt.videos.update({
      part: "snippet,status",
      requestBody: {
        id: v.id,
        snippet: {
          title: v.title,
          description: v.description,
          categoryId: "22",
          tags: ["Diaspora Nearby", "African Diaspora", "Living Abroad", "Kenyans in USA", "Nigerians in USA", "Tanzanians Abroad", "Find Your People", ...(v.isShort ? ["Shorts"] : ["Diaspora Nearby Podcast"])],
        },
        status: { privacyStatus: "public", selfDeclaredMadeForKids: false },
      },
    });
    await addToPlaylistSafe(yt, v.isShort ? shortsPlId : podcastPlId, v.id);
    const cStatus = await ensureTopComment(yt, v.id, ch.id);
    console.log(`✅ Optimized ${v.id} (${v.isShort ? "Short" : "Podcast"}) -> playlist added, comment=${cStatus}`);
  }

  // 4. Generate & set high-CTR custom thumbnail on Episode 1
  const thumbJpg = path.join(ROOT, "scripts/video-studio/podcasts/ep1_thumb_1280x720.jpg");
  if (generateEpisode1Thumbnail(thumbJpg)) {
    try {
      await yt.thumbnails.set({ videoId: "VSBw1L9JCdA", media: { body: fs.createReadStream(thumbJpg) } });
      console.log("✅ Uploaded custom 1280x720 Peter + Amara thumbnail to Episode 1 (VSBw1L9JCdA)!");
    } catch (thumbErr) {
      console.warn("⚠️ Custom thumbnail API note (phone verification may be required on YouTube Studio):", thumbErr.response?.data?.error?.message || thumbErr.message);
    }
  }

  console.log("CHANNEL_OPT_DONE:" + JSON.stringify({ channelId: ch.id, podcastPlId, shortsPlId }));
}

main().catch((e) => {
  console.error("❌ Channel optimizer error:", e.response?.data || e.message);
  process.exit(1);
});
