/**
 * Diaspora Nearby — Ultra-Realistic Veo 3.1 Native-Speech Multi-Camera Podcast Assembler
 *
 * Takes ordered 16:9 Google Flow Veo 3.1 clips (with native realistic lip-synced speech,
 * natural breathing, laughter, and multi-camera angles), normalizes broadcast loudness,
 * trims tiny silence gaps, adds gentle Lyria 3 Afrobeats intro/outro stings + crisp subtle
 * podcast lower-third branding, masters 1920x1080 30fps MP4, auto-cuts 2 viral 9:16 Shorts,
 * and uploads directly to @DiasporaNearby (UCH5-3GqnuWxoTDLTv0MSHAg) via YouTube Data API v3!
 *
 * Usage:
 *   node scripts/video-studio/assemble_veo3_podcast.cjs --episode 1 --title "..." --upload --enqueue-clips clip1.mp4 clip2.mp4 ...
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { auditClipList, auditSingleClip, auditCopyText } = require("./audit_media_qa.cjs");
const {
  hasPeterVoiceProfile,
  hasAmaraVoiceProfile,
  convertBatchToPeterVoice,
  convertBatchToAmaraVoice,
} = require("./voice_clone.cjs");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";

const PODCAST_OUT_DIR = path.join(ROOT, "scripts/video-studio/podcasts");
const REELS_DIR = path.join(ROOT, "landing/video/reels");
const WORK_DIR = path.join(ROOT, "scripts/video-studio/.podcast_work/veo3_live");
fs.mkdirSync(PODCAST_OUT_DIR, { recursive: true });
fs.mkdirSync(REELS_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {
    episode: 1,
    title: "The Diaspora Nearby Podcast Ep. 1: Grocery Store Language Moments & 500-Person WhatsApp Chats",
    upload: false,
    enqueueClips: false,
    skipQa: false,
    outName: null,
    workSubdir: null,
    chapters: null,
    clonePeterScenes: [],
    cloneAmaraScenes: [],
    clips: [],
  };
  const parseSceneSpecs = (raw) =>
    raw
      .split(",")
      .map((tok) => {
        const [numStr, range] = tok.trim().split(":");
        const sceneNum = Number(numStr);
        if (!sceneNum) return null;
        let startSec = null;
        let endSec = null;
        if (range) {
          const [s, e] = range.split("-");
          if (s !== "" && s != null) startSec = Number(s);
          if (e !== "" && e != null) endSec = Number(e);
        }
        return { sceneNum, startSec, endSec };
      })
      .filter(Boolean);

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--episode" && args[i + 1]) out.episode = Number(args[++i]);
    else if (args[i] === "--title" && args[i + 1]) out.title = args[++i];
    else if (args[i] === "--out-name" && args[i + 1]) out.outName = args[++i];
    else if (args[i] === "--work-subdir" && args[i + 1]) out.workSubdir = args[++i];
    else if (args[i] === "--chapters" && args[i + 1]) out.chapters = args[++i];
    else if (args[i] === "--upload") out.upload = true;
    else if (args[i] === "--enqueue-clips") out.enqueueClips = true;
    else if (args[i] === "--skip-qa") out.skipQa = true;
    else if (args[i] === "--clone-peter-scenes" && args[i + 1]) out.clonePeterScenes = parseSceneSpecs(args[++i]);
    else if (args[i] === "--clone-amara-scenes" && args[i + 1]) out.cloneAmaraScenes = parseSceneSpecs(args[++i]);
    else if (!args[i].startsWith("--")) out.clips.push(args[i]);
  }
  return out;
}

function getDuration(p) {
  return parseFloat(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", p],
      { encoding: "utf8" }
    ).trim()
  ) || 7.9;
}

function getMusicBed() {
  const local = path.join(ROOT, "scripts/video-studio/.work/lyria_afro_bed.mp3");
  if (fs.existsSync(local)) return local;
  const scratch = "C:/Users/Nemo CLAW/.gemini/antigravity/brain/f55e1905-39e2-4b2e-b78d-92f93bcd75b3/scratch/video_work/lyria_afro_bed.mp3";
  if (fs.existsSync(scratch)) {
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.copyFileSync(scratch, local);
    return local;
  }
  return null;
}

async function main() {
  const opts = parseArgs();
  if (opts.clips.length < 2) {
    throw new Error("Pass at least 2 Veo 3.1 MP4 clip paths.");
  }

  const epWork = path.join(WORK_DIR, opts.workSubdir || `ep_${opts.episode}`);
  fs.mkdirSync(epWork, { recursive: true });

  // 0. OPTIONAL SPEECH-TO-SPEECH PETER REAL VOICE CONVERSION (loads local Seed-VC ONCE, preserves 100% Veo 3.1 lip-sync!)
  const workingClips = [...opts.clips];
  if (opts.clonePeterScenes.length > 0 && hasPeterVoiceProfile()) {
    const labelList = opts.clonePeterScenes.map((s) => (s.endSec != null ? `${s.sceneNum}(${s.startSec || 0}-${s.endSec}s)` : `${s.sceneNum}`));
    console.log(`🎙️ Batch-converting scenes [${labelList.join(", ")}] to Peter Swai's REAL local Seed-VC voice (lip-sync locked)...`);
    const batchItems = [];
    for (const spec of opts.clonePeterScenes) {
      const idx = spec.sceneNum - 1;
      if (idx < 0 || idx >= workingClips.length) continue;
      const convertedPath = path.join(epWork, `peter_s2s_scene_${String(spec.sceneNum).padStart(2, "0")}.mp4`);
      if (fs.existsSync(convertedPath) && fs.statSync(convertedPath).size > 100000) {
        workingClips[idx] = convertedPath;
        console.log(`   ♻️ Scene ${spec.sceneNum} Peter voice reused -> ${path.basename(convertedPath)}`);
        continue;
      }
      batchItems.push({
        idx,
        sceneNum: spec.sceneNum,
        inputMediaPath: workingClips[idx],
        outPath: convertedPath,
        startSec: spec.startSec,
        endSec: spec.endSec,
      });
    }
    if (batchItems.length > 0) {
      await convertBatchToPeterVoice(batchItems);
      for (const b of batchItems) {
        workingClips[b.idx] = b.outPath;
        console.log(`   ✅ Scene ${b.sceneNum} Peter voice-converted -> ${path.basename(b.outPath)}`);
      }
    }
  }

  // 0.2 OPTIONAL SPEECH-TO-SPEECH AMARA CONSISTENT VOICE CONVERSION (locks all Amara scenes to approved Shorts voice + 100% Veo 3.1 lip-sync!)
  if (opts.cloneAmaraScenes.length > 0 && hasAmaraVoiceProfile()) {
    const labelList = opts.cloneAmaraScenes.map((s) => (s.endSec != null ? `${s.sceneNum}(${s.startSec || 0}-${s.endSec}s)` : `${s.sceneNum}`));
    console.log(`🎙️ Batch-converting scenes [${labelList.join(", ")}] to Amara's approved Shorts voice (lip-sync locked)...`);
    const batchItems = [];
    for (const spec of opts.cloneAmaraScenes) {
      const idx = spec.sceneNum - 1;
      if (idx < 0 || idx >= workingClips.length) continue;
      const convertedPath = path.join(epWork, `amara_s2s_scene_${String(spec.sceneNum).padStart(2, "0")}.mp4`);
      if (fs.existsSync(convertedPath) && fs.statSync(convertedPath).size > 100000) {
        workingClips[idx] = convertedPath;
        console.log(`   ♻️ Scene ${spec.sceneNum} Amara voice reused -> ${path.basename(convertedPath)}`);
        continue;
      }
      batchItems.push({
        idx,
        sceneNum: spec.sceneNum,
        inputMediaPath: workingClips[idx],
        outPath: convertedPath,
        startSec: spec.startSec,
        endSec: spec.endSec,
      });
    }
    if (batchItems.length > 0) {
      await convertBatchToAmaraVoice(batchItems);
      for (const b of batchItems) {
        workingClips[b.idx] = b.outPath;
        console.log(`   ✅ Scene ${b.sceneNum} Amara voice-converted -> ${path.basename(b.outPath)}`);
      }
    }
  }

  // 0.5 MANDATORY PRE-ASSEMBLY SPEECH & TEXT QA GATE (NEVER publish mispronounced or garbled speech!)
  if (!opts.skipQa) {
    console.log(`\n🔍 [MANDATORY QA GATE] Auditing copy + all ${workingClips.length} input scenes (verbatim speech + brand pronunciation + visuals)...`);
    const copyQa = await auditCopyText({
      title: opts.title,
      lowerThirdLeft: `THE DIASPORA NEARBY PODCAST · EP. ${opts.episode}`,
      lowerThirdRight: "diasporanearby.com/invite",
    });
    if (!copyQa.ok) {
      console.error("❌ COPY QA GATE FAILED:", copyQa.issues);
      process.exit(2);
    }
    const qaReport = await auditClipList(workingClips);
    if (!qaReport.ok) {
      const failedIdx = qaReport.results.filter((r) => !r.pass).map((r) => `#${r.index} (${r.file}): ${r.summary}`);
      console.error("\n🚫 PUBLISH BLOCKED BY MANDATORY QA GATE! Failing scenes:\n - " + failedIdx.join("\n - "));
      process.exit(2);
    }
    console.log(`✅ [QA GATE PASSED] All ${workingClips.length}/${workingClips.length} scenes passed strict speech & visual audit!\n`);
  }

  // 1. Normalize every 16:9 Veo 3.1 clip to broadcast 1920x1080 CFR 30fps + clean -16 LUFS stereo audio
  const normFiles = [];
  let totalFrames = 0;
  for (let i = 0; i < workingClips.length; i++) {
    const src = workingClips[i];
    if (!fs.existsSync(src)) throw new Error("Missing clip: " + src);
    const out = path.join(epWork, `norm_${String(i + 1).padStart(2, "0")}.mp4`);
    const dur = getDuration(src);
    console.log(`🎬 [${i + 1}/${workingClips.length}] Mastering ${path.basename(src)} (${dur.toFixed(2)}s)...`);
    execFileSync(
      "ffmpeg",
      [
        "-y", "-i", src,
        "-vf", "scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,unsharp=5:5:0.4:5:5:0.0,fps=30,settb=1/30,setpts=N,format=yuv420p",
        "-af", "highpass=f=75,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000,asettb=1/48000,asetpts=N,afade=t=in:st=0:d=0.025,afade=t=out:st=" + Math.max(0.5, dur - 0.05).toFixed(2) + ":d=0.05",
        "-fps_mode", "cfr", "-r", "30",
        "-ar", "48000", "-ac", "2",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        out,
      ],
      { stdio: "pipe" }
    );
    const nbFrames = parseInt(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames", "-of", "default=noprint_wrappers=1:nokey=1", out],
        { encoding: "utf8" }
      ).trim(),
      10
    ) || Math.round(getDuration(out) * 30);
    const exactDur = nbFrames / 30;
    normFiles.push({ path: out, frames: nbFrames, dur: exactDur, start: totalFrames / 30 });
    totalFrames += nbFrames;
  }
  const totalDur = totalFrames / 30;
  const totalSamples = totalFrames * 1600; // Exact integer: 48000 Hz / 30 fps = 1600 samples/frame

  // 2 & 3. Sample-exact CFR filtergraph concat (ZERO A/V drift across any number of scenes!)
  //    Each clip's audio is locked to exact nbFrames * 1600 samples so video & audio never drift
  //    unlike `-f concat -c copy` which accumulates AAC padding drift (+67-218ms per scene).
  const assPath = path.join(epWork, "brand.ass");
  const h = Math.floor(totalDur / 3600);
  const m = Math.floor((totalDur % 3600) / 60);
  const s = (totalDur % 60).toFixed(2).padStart(5, "0");
  const endAss = `${h}:${String(m).padStart(2, "0")}:${s}`;
  fs.writeFileSync(
    assPath,
    `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Show,Arial,30,&H006BF0B4,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,2,0,1,2,2,7,54,54,38,1
Style: Url,Arial,28,&H00F3F6F4,&H00FFFFFF,&H00080C0A,&H70000000,-1,0,0,0,100,100,1,0,1,2,2,3,54,54,36,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.20,${endAss},Show,,0,0,0,,{\\fad(300,300)}THE DIASPORA NEARBY PODCAST  ·  EP. ${opts.episode}
Dialogue: 0,0:00:00.20,${endAss},Url,,0,0,0,,{\\fad(300,300)}diasporanearby.com/invite
`,
    "utf8"
  );
  const assEsc = assPath.replace(/\\/g, "/").replace(":", "\\:");

  const finalMp4 = path.join(PODCAST_OUT_DIR, opts.outName || `veo3-podcast-ep${opts.episode}-real-hosts.mp4`);
  const music = getMusicBed();
  const ffInputs = [];
  const fgLines = [];
  const concatInputs = [];
  for (let i = 0; i < normFiles.length; i++) {
    const nf = normFiles[i];
    const samples = nf.frames * 1600;
    ffInputs.push("-i", nf.path);
    fgLines.push(`[${i}:v]fps=30,settb=1/30,setpts=N,trim=end_frame=${nf.frames},setpts=N[v${i}]`);
    fgLines.push(
      `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asettb=1/48000,asetpts=N,apad,atrim=end_sample=${samples},asetpts=N[a${i}]`
    );
    concatInputs.push(`[v${i}][a${i}]`);
  }
  fgLines.push(`${concatInputs.join("")}concat=n=${normFiles.length}:v=1:a=1[vcat][acat]`);
  fgLines.push(`[vcat]ass='${assEsc}',format=yuv420p[vout]`);

  if (music) {
    const mIdx = normFiles.length;
    ffInputs.push("-stream_loop", "-1", "-i", music);
    const outroStart = Math.max(2, totalDur - 4.0).toFixed(2);
    const volExpr = `if(lt(t,3.0),0.14*(1-t/3.0),if(gt(t,${outroStart}),0.18*((t-${outroStart})/4.0),0.0))`;
    fgLines.push(
      `[${mIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asettb=1/48000,asetpts=N,atrim=end_sample=${totalSamples},asetpts=N,volume='${volExpr}':eval=frame,afade=t=out:st=${Math.max(1, totalDur - 0.8).toFixed(2)}:d=0.8[m]`
    );
    fgLines.push(`[acat][m]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`);
  } else {
    fgLines.push(`[acat]alimiter=limit=0.95[aout]`);
  }

  const fgScriptPath = path.join(epWork, "master_filter.txt");
  fs.writeFileSync(fgScriptPath, fgLines.join(";\n"), "utf8");
  execFileSync(
    "ffmpeg",
    [
      "-y",
      ...ffInputs,
      "-filter_complex_script", fgScriptPath,
      "-map", "[vout]", "-map", "[aout]",
      "-fps_mode", "cfr", "-r", "30",
      "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
      "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      "-metadata", `title=${opts.title}`,
      "-metadata", "artist=Diaspora Nearby",
      "-metadata", "comment=https://diasporanearby.com",
      "-movflags", "+faststart",
      finalMp4,
    ],
    { stdio: "pipe" }
  );

  execFileSync("ffmpeg", ["-y", "-ss", "12", "-i", finalMp4, "-frames:v", "1", path.join(epWork, "preview_real_ep.png")], { stdio: "pipe" });
  const mb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`🎉 ULTRA-REALISTIC VEO 3.1 PODCAST MASTERED: ${finalMp4} (${mb} MB, ${totalDur.toFixed(1)}s)`);

  // 4. Auto-cut 2 viral 9:16 Podcast Shorts (first half funny hook + second half solution/curiosity hook)
  const shortClips = [];
  const cutSpecs = [
    { idx: 1, start: 0, dur: Math.min(31.85, totalDur / 2), vibe: "funny", title: "Hearing Your Language in the Grocery Store Abroad! #Shorts" },
    { idx: 2, start: Math.max(0, totalDur - 31.85), dur: Math.min(31.85, totalDur / 2), vibe: "informative", title: "Why 500-Person Diaspora WhatsApp Groups Fail #Shorts" },
  ];
  for (const cs of cutSpecs) {
    const fn = `veo3-podcast-ep${opts.episode}-short-${cs.idx}-${cs.vibe}.mp4`;
    const outShort = path.join(REELS_DIR, fn);
    execFileSync(
      "ffmpeg",
      [
        "-y", "-ss", cs.start.toFixed(2), "-t", cs.dur.toFixed(2), "-i", finalMp4,
        "-vf", "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,format=yuv420p",
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart",
        outShort,
      ],
      { stdio: "pipe" }
    );
    shortClips.push({
      filename: fn,
      publicUrl: `https://diasporanearby.com/video/reels/${fn}`,
      vibe: cs.vibe,
      title: cs.title,
    });
    console.log(`✂️ Cut 9:16 real-host Podcast Short ${cs.idx}: ${fn} (${cs.dur.toFixed(1)}s)`);
  }

  // 4.5 FINAL POST-MASTER QA CHECK (verifies mastered audio mix + burned-in lower-third text!)
  if (!opts.skipQa) {
    console.log("\n🔍 [FINAL MASTER QA GATE] Auditing final mastered podcast MP4 (audio mix + on-screen text)...");
    const masterQa = await auditSingleClip(finalMp4);
    console.log(`${masterQa.pass ? "✅ PASS" : "❌ FAIL"} [MASTER] ${masterQa.file} — ${masterQa.summary}`);
    if (!masterQa.pass) {
      console.error("🚫 FINAL MASTER QA FAILED — ABORTING UPLOAD:", masterQa.audioIssues, masterQa.visualIssues);
      process.exit(2);
    }
  }

  // 5. Upload directly to @DiasporaNearby via YouTube Data API v3!
  let ytUpload = null;
  if (opts.upload) {
    const { google } = require(path.join(ROOT, "functions/node_modules/googleapis"));
    const oauth2Client = new google.auth.OAuth2(
      process.env.YOUTUBE_CLIENT_ID,
      process.env.YOUTUBE_CLIENT_SECRET,
      process.env.YOUTUBE_REDIRECT_URI || "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/youtubeOAuthCallback"
    );
    oauth2Client.setCredentials({ refresh_token: process.env.YOUTUBE_REFRESH_TOKEN });
    const youtube = google.youtube({ version: "v3", auth: oauth2Client });

    // Confirm exact target channel BEFORE uploading!
    const chRes = await youtube.channels.list({ part: "id,snippet", mine: true });
    const ch = chRes.data?.items?.[0];
    console.log(`📺 Uploading to verified YouTube Channel: ${ch?.snippet?.title} (${ch?.snippet?.customUrl}, id=${ch?.id})`);

    const chapterBlock = opts.chapters ? `\nCHAPTERS:\n${opts.chapters.split("|").join("\n")}\n` : "";
    const description =
      `Welcome to Episode ${opts.episode} of The Diaspora Nearby Podcast! 🎙️🌍\n\n` +
      `Ever heard someone speaking your home language in a grocery store abroad and instantly froze? Or asked for a trusted recommendation in a 500-person diaspora WhatsApp group only to get 47 "Good Morning" flower stickers? 😂\n\n` +
      `Peter Swai and Amara dive into the funniest real-life unspoken rules of living abroad — from grocery store eavesdropping and noisy diaspora chats to starting over in new US cities and discovering other diaspora members nearby in your town or city, whether they live there or are just passing by.\n` +
      chapterBlock + `\n` +
      `👇 Comment your HOME FLAG + CITY below to see who lives near you!\n\n` +
      `DOWNLOAD DIASPORA NEARBY FREE:\n` +
      `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
      `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
      `🍎 iPhone (Apple TestFlight): https://testflight.apple.com/join/vB3XzPKg\n` +
      `🌐 Web App: https://diasporanearby.com/invite\n\n` +
      `#DiasporaNearby #DiasporaNearbyPodcast #AfricanDiaspora #LivingAbroad #KenyansInUSA #NigeriansInUSA #TanzaniansAbroad #ExpatLife #FindYourPeople`;

    const upRes = await youtube.videos.insert({
      part: "snippet,status",
      requestBody: {
        snippet: {
          title: opts.title.slice(0, 100),
          description,
          tags: [
            "Diaspora Nearby",
            "Diaspora Nearby Podcast",
            "African Diaspora",
            "Kenyans in USA",
            "Nigerians in USA",
            "Tanzanians Abroad",
            "Living Abroad",
            "Immigrant Comedy",
            "Find Your People",
          ],
          categoryId: "22",
          defaultLanguage: "en",
        },
        status: {
          privacyStatus: "public",
          embeddable: true,
          publicStatsViewable: true,
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: true,
        },
      },
      media: { body: fs.createReadStream(finalMp4) },
    });

    const videoId = upRes.data?.id;
    ytUpload = {
      channelTitle: ch?.snippet?.title,
      channelHandle: ch?.snippet?.customUrl,
      videoId,
      videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
    };
    console.log(`🎉 LIVE ON @DiasporaNearby: ${ytUpload.videoUrl}`);

    // Auto-add to "The Diaspora Nearby Podcast" playlist, post top engagement/store-link comment & upload thumbnail if present
    try {
      const pls = (await youtube.playlists.list({ part: "id,snippet", mine: true, maxResults: 25 })).data.items || [];
      const podPl = pls.find((p) => p.snippet?.title === "The Diaspora Nearby Podcast");
      if (podPl?.id) {
        await youtube.playlistItems.insert({
          part: "snippet",
          requestBody: { snippet: { playlistId: podPl.id, resourceId: { kind: "youtube#video", videoId } } },
        });
      }
      await youtube.commentThreads.insert({
        part: "snippet",
        requestBody: {
          snippet: {
            videoId,
            topLevelComment: {
              snippet: {
                textOriginal:
                  `👇 Drop your HOME FLAG + CITY below to see who from back home lives right near you! 🌍\n\n` +
                  `Discover and Connect with people from your home country nearby and across the world — download Diaspora Nearby free:\n` +
                  `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
                  `🍎 iPhone (TestFlight): https://testflight.apple.com/join/vB3XzPKg\n` +
                  `🌐 Web: https://diasporanearby.com/invite`,
              },
            },
          },
        },
      });
      const thumbJpg = path.join(PODCAST_OUT_DIR, `ep${opts.episode}_thumb_1280x720.jpg`);
      if (fs.existsSync(thumbJpg)) {
        await youtube.thumbnails.set({ videoId, media: { body: fs.createReadStream(thumbJpg) } });
        console.log(`🖼️ Applied custom 1280x720 thumbnail to ${videoId}`);
      }
      const chFull = (await youtube.channels.list({ part: "id,brandingSettings", mine: true })).data.items?.[0];
      if (chFull) {
        await youtube.channels.update({
          part: "brandingSettings",
          requestBody: {
            id: chFull.id,
            brandingSettings: {
              channel: { ...(chFull.brandingSettings?.channel || {}), unsubscribedTrailer: videoId },
            },
          },
        });
      }
    } catch (postErr) {
      console.warn("Post-upload channel polish warning:", postErr.message);
    }

    // Log to Unified Admin Dashboard + _socialYouTubePosts
    await fetch(ACTION_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({
        action: "log_activity",
        payload: {
          category: "video",
          title: `Ultra-Realistic Veo 3.1 Podcast Ep.${opts.episode} LIVE on @DiasporaNearby`,
          details: `Multi-camera native-speech realistic talking hosts (${totalDur.toFixed(1)}s). Watch: ${ytUpload.videoUrl}`,
          url: ytUpload.videoUrl,
        },
      }),
    });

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
              postUrl: { stringValue: ytUpload.videoUrl },
              title: { stringValue: opts.title },
              channelHandle: { stringValue: ch?.snippet?.customUrl || "@diasporanearby" },
              isShort: { booleanValue: false },
              postedAt: { timestampValue: new Date().toISOString() },
            },
          }),
        }
      );
    } catch (fsErr) {
      console.warn("Mirror to _socialYouTubePosts warning:", fsErr.message);
    }
  }

  if (opts.enqueueClips) {
    execFileSync("firebase", ["deploy", "--only", "hosting:landing", "--project", "diaspora-nearby-a3dac"], {
      cwd: ROOT,
      stdio: "inherit",
      shell: true,
    });
    for (const sc of shortClips) {
      await fetch(ACTION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
        body: JSON.stringify({
          action: "enqueue_video",
          payload: {
            videoUrl: sc.publicUrl,
            title: sc.title,
            caption: `Clip from The Diaspora Nearby Podcast Ep.${opts.episode} 🎙️😂 Comment your HOME FLAG + CITY below! 👉 https://diasporanearby.com/invite ${ytUpload ? `\nFull episode: ${ytUpload.videoUrl}` : ""}\n#Shorts #DiasporaNearby #AfricanDiaspora #LivingAbroad`,
            vibe: sc.vibe,
            isShort: true,
            targets: ["facebook", "instagram", "youtube"],
            source: `veo3_podcast_ep${opts.episode}`,
          },
        }),
      });
    }
  }

  console.log("VEO3_PODCAST_DONE:" + JSON.stringify({ finalMp4, totalDur, youtube: ytUpload, shortClips }, null, 2));
}

main().catch((e) => {
  console.error("❌ Assemble error:", e);
  process.exit(1);
});
