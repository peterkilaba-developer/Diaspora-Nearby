/**
 * Diaspora Nearby — 100% Full-Motion Veo 3.1 + Peter Swai Real Local Voice Reel Remaker
 *
 * Replaces all earlier static-image & random-Peter Shorts with 100% pure full-motion 9:16 Veo 3.1
 * cinema scenes narrated in Peter Swai's REAL local Seed-VC voice + Lyria 3 Afrobeats + bold captions,
 * gated by mandatory speech & visual text QA (`audit_media_qa.cjs`).
 *
 * Usage:
 *   node scripts/video-studio/remake_full_motion_reels.cjs --voices-only
 *   node scripts/video-studio/remake_full_motion_reels.cjs --compose --clips-json clips.json [--enqueue]
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { auditSingleClip, auditCopyText } = require("./audit_media_qa.cjs");
const { convertBatchToPeterVoice } = require("./voice_clone.cjs");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";

const REELS_DIR = path.join(ROOT, "landing/video/reels");
const WORK_DIR = path.join(ROOT, "scripts/video-studio/.work/full_motion_remakes");
const MOTION_LIB_DIR = path.join(ROOT, "scripts/video-studio/motion_library");
fs.mkdirSync(REELS_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });
fs.mkdirSync(MOTION_LIB_DIR, { recursive: true });

const STORE_FOOTER =
  `\n\n🌍 Connect with other diaspora members nearby in your town or city — living here or passing by:\n` +
  `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
  `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
  `🍎 iPhone (TestFlight): https://testflight.apple.com/join/vB3XzPKg\n` +
  `👇 Comment your HOME FLAG + CITY below!\n` +
  `#Shorts #DiasporaNearby #AfricanDiaspora #LivingAbroad #KenyansInUSA #NigeriansInUSA #TanzaniansAbroad #FindYourPeople`;

const REMAKES = [
  {
    key: "remake1",
    filename: "remake-1-grocery-home-language.mp4",
    vibe: "funny",
    title: "POV: Hearing Your Home Language in the Grocery Store Abroad! #Shorts",
    topBadge: "HEARING YOUR LANGUAGE ABROAD",
    narration:
      "POV: You live thousands of miles from home and hear someone speaking your language two aisles over in the grocery store. You pretend to inspect a cereal box just to see where they are from! Open Diaspora Nearby to meet diaspora members nearby in your town or city — whether they live there or are passing by. Drop your flag and city below!",
    captions: [
      "Hear your home language abroad...",
      "Two aisles over in the grocery store",
      "Pretending to read a cereal box 😂",
      "People from home live right nearby!",
      "Open Diaspora Nearby today",
      "Living nearby or passing by",
      "Drop your FLAG + CITY below! 🌍",
    ],
    socialHook: "Ever freeze in the grocery store aisle when you hear your home language two rows away? 😂",
  },
  {
    key: "remake2",
    filename: "remake-2-whatsapp-group-chaos.mp4",
    vibe: "funny",
    title: "500-Person Diaspora WhatsApp Group vs Finding Real Neighbors! #Shorts",
    topBadge: "500-PERSON GROUP CHAT CHAOS",
    narration:
      "Ask for a trusted mechanic in a 500-person diaspora WhatsApp group, and suddenly you are buried under 47 Good Morning flower stickers! Meanwhile, someone from your exact hometown is right in your city. Skip the noise on Diaspora Nearby and connect with diaspora members nearby in your town or city, whether living there or passing by. Comment your flag and city below!",
    captions: [
      "Ask 1 question in a 500-person chat...",
      "47 Good Morning flower stickers 😂",
      "Meanwhile, someone from your hometown",
      "Lives literally TWO BLOCKS away!",
      "Skip the chaos on Diaspora Nearby",
      "Living nearby or passing by",
      "Comment your FLAG + CITY below! 🌍",
    ],
    socialHook: "47 Good Morning flower stickers when all you asked for was a trusted mechanic 😂",
  },
  {
    key: "remake3",
    filename: "remake-3-never-start-from-zero.mp4",
    vibe: "informative",
    title: "Moving to a New City Abroad? Never Start From Zero Again #Shorts",
    topBadge: "NEVER START FROM ZERO",
    narration:
      "Moving to a new city abroad should never mean starting from zero. Whether you just landed in Houston, Dallas, Atlanta, or London, connect with diaspora members nearby in your town or city — whether they live there or are just passing by. Find trusted doctors, authentic home food, and real friends on Diaspora Nearby. Drop your flag and city below!",
    captions: [
      "Moving to a new city abroad?",
      "Never start from zero again",
      "Houston · Dallas · Atlanta · London",
      "Dozens from home live right nearby",
      "Trusted doctors, home food & friends",
      "Living nearby or passing by",
      "Drop your FLAG + CITY below! 🌍",
    ],
    socialHook: "Moving to Houston, Dallas, Atlanta, or London shouldn't mean starting from zero 🌍",
  },
  {
    key: "remake4",
    filename: "remake-4-neighbor-3-blocks-away.mp4",
    vibe: "rollcall",
    title: "My Neighbor From Back Home Lived 3 Blocks Away! #Shorts",
    topBadge: "3 BLOCKS FROM HOME",
    narration:
      "Imagine living abroad for years and realizing someone from your exact hometown is right in your city! That is why I built Diaspora Nearby. Connect with diaspora members nearby in your town or city — whether they live there or are passing by — share warm local tips, and never pass people from home as strangers again. Comment your home flag and city below!",
    captions: [
      "Living abroad for years...",
      "Your hometown neighbor lives 3 blocks away!",
      "That is why I built Diaspora Nearby",
      "Meet compatriots right in your area",
      "Stop passing each other as strangers",
      "Living nearby or passing by",
      "Comment your FLAG + CITY below! 🌍",
    ],
    socialHook: "Imagine realizing someone from your exact hometown lives 3 blocks away! 🌍✨",
  },
];

function getDuration(p) {
  return parseFloat(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", p], {
      encoding: "utf8",
    }).trim()
  ) || 8.0;
}

function fmtAssTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

async function synthesizeBaseGeminiWav(text, outWav) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Speak clearly, warmly, and expressively at a crisp upbeat pace, enunciating every syllable cleanly:\n\n${text}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } },
        },
      }),
    }
  );
  const data = await res.json();
  const b64 = data.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!b64) throw new Error("Gemini base TTS failed: " + JSON.stringify(data).slice(0, 220));
  const pcm = outWav.replace(/\.wav$/, ".pcm");
  fs.writeFileSync(pcm, Buffer.from(b64, "base64"));
  execFileSync("ffmpeg", ["-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", pcm, outWav], { stdio: "pipe" });
  try { fs.unlinkSync(pcm); } catch (_e) {}
}

async function generateAndAuditVoices() {
  console.log("🔍 Auditing written scripts & captions for all 4 remakes...");
  for (const r of REMAKES) {
    const cqa = await auditCopyText({ title: r.title, topBadge: r.topBadge, narration: r.narration, captions: r.captions });
    if (!cqa.ok) throw new Error(`Copy QA failed on ${r.key}: ${JSON.stringify(cqa.issues)}`);
  }
  console.log("✅ All 4 scripts & captions passed Copy QA!\n");

  const batchItems = [];
  for (const r of REMAKES) {
    const finalWav = path.join(WORK_DIR, `${r.key}_peter_voice.wav`);
    if (fs.existsSync(finalWav) && fs.statSync(finalWav).size > 20000) {
      console.log(`♻️ Reusing existing Peter voice for ${r.key}`);
      continue;
    }
    const baseWav = path.join(WORK_DIR, `${r.key}_base.wav`);
    console.log(`🎙️ Generating base speech for ${r.key}...`);
    await synthesizeBaseGeminiWav(r.narration, baseWav);
    batchItems.push({ inputMediaPath: baseWav, outPath: finalWav, key: r.key });
  }

  if (batchItems.length > 0) {
    console.log(`\n🎙️ Batch-converting ${batchItems.length} narrations into Peter Swai's REAL local Seed-VC voice (single model load)...`);
    await convertBatchToPeterVoice(batchItems);
  }

  // Audit all 4 Peter voiceovers via strict audit_media_qa.cjs!
  let allPass = true;
  for (const r of REMAKES) {
    const wav = path.join(WORK_DIR, `${r.key}_peter_voice.wav`);
    const qa = await auditSingleClip(wav, r.narration);
    console.log(`${qa.pass ? "✅ PASS" : "❌ FAIL"} [VOICE ${r.key}] (${qa.durationSec}s) "${qa.heardTranscript}"`);
    if (!qa.pass) {
      console.log(`   Issues: ${JSON.stringify(qa.audioIssues)} | ${qa.summary}`);
      allPass = false;
    }
  }
  if (!allPass) {
    console.error("🚫 One or more voiceovers failed Speech QA!");
    process.exit(2);
  }
  console.log("\n🎉 ALL 4 PETER REAL-VOICE NARRATIONS PASSED SPEECH QA!");
}

async function composeAll(clipsMap, doEnqueue = false) {
  const musicMp3 = path.join(ROOT, "scripts/video-studio/.work/lyria_afro_bed.mp3");
  const scrimPng = path.join(ROOT, "scripts/video-studio/.work/scrim_gradient_1080x1920.png");
  if (!fs.existsSync(scrimPng)) {
    execFileSync(
      "ffmpeg",
      [
        "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1",
        "-vf", "format=rgba,geq=r=0:g=0:b=0:a='if(lt(Y,420),130*pow(1-Y/420,1.6),if(gt(Y,1260),170*pow((Y-1260)/660,1.4),0))'",
        "-frames:v", "1", scrimPng,
      ],
      { stdio: "pipe" }
    );
  }

  const mastered = [];
  for (const r of REMAKES) {
    const pair = clipsMap[r.key];
    if (!Array.isArray(pair) || pair.length < 2) throw new Error(`Missing 2 Veo 3.1 clip paths for ${r.key}`);
    const wavPath = path.join(WORK_DIR, `${r.key}_peter_voice.wav`);
    if (!fs.existsSync(wavPath)) throw new Error(`Missing Peter voice WAV for ${r.key} — run --voices-only first!`);

    // Seed permanent full-motion 9:16 Veo 3.1 library so future automated Reels NEVER use static images!
    for (let k = 0; k < pair.length; k++) {
      const libDst = path.join(MOTION_LIB_DIR, `${r.key}_scene_${k + 1}.mp4`);
      fs.copyFileSync(pair[k], libDst);
    }

    const speechDur = getDuration(wavPath);
    const fadeDur = 0.35;
    const totalDur = Math.max(15.5, speechDur + 0.8);
    // Split across 3 pure full-motion Veo cuts (Clip A -> Clip B -> Clip A alternate angle/second half) if >15.5s so zero freezing!
    const segClips = totalDur > 16.0 ? [pair[0], pair[1], pair[0]] : [pair[0], pair[1]];
    const segTarget = (totalDur + (segClips.length - 1) * fadeDur) / segClips.length;

    const normClips = [];
    for (let i = 0; i < segClips.length; i++) {
      const src = segClips[i];
      const normOut = path.join(WORK_DIR, `${r.key}_norm_${i + 1}.mp4`);
      const cd = getDuration(src);
      const pts = Math.min(1.25, Math.max(0.9, segTarget / cd));
      // Slight crop variation on 3rd cut so it feels like a fresh camera push-in
      const vf =
        i === 2
          ? `setpts=${pts.toFixed(4)}*PTS,scale=1160:2062:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,unsharp=5:5:0.4:5:5:0.0,fps=30,format=yuv420p`
          : `setpts=${pts.toFixed(4)}*PTS,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,unsharp=5:5:0.4:5:5:0.0,fps=30,format=yuv420p`;
      execFileSync(
        "ffmpeg",
        [
          "-y", "-stream_loop", "-1", "-i", src,
          "-vf", vf,
          "-t", segTarget.toFixed(3), "-an",
          "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
          normOut,
        ],
        { stdio: "pipe" }
      );
      normClips.push(normOut);
    }

    const assPath = path.join(WORK_DIR, `${r.key}.ass`);
    const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,Arial,44,&H006BF0B4,&H00FFFFFF,&H000A140F,&H80000000,-1,0,0,0,100,100,1.5,0,1,3,3,8,70,70,190,1
Style: Caption,Arial,62,&H00FFFFFF,&H00FFFFFF,&H00080C0A,&H70000000,-1,0,0,0,100,100,0,0,1,4,4,2,80,80,360,1
Style: Brand,Arial,34,&H00E5E7EB,&H00FFFFFF,&H00080C0A,&H60000000,-1,0,0,0,100,100,1,0,1,2,2,2,80,80,150,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.20,${fmtAssTime(totalDur - 0.1)},Hook,,0,0,0,,{\\fad(200,200)}${r.topBadge}
Dialogue: 0,0:00:00.20,${fmtAssTime(totalDur - 0.1)},Brand,,0,0,0,,{\\fad(200,200)}DIASPORA NEARBY  ·  diasporanearby.com/go
`;
    const slice = Math.min(speechDur, totalDur - 0.2) / r.captions.length;
    const events = r.captions.map((c, idx) => {
      const st = idx * slice;
      const en = idx === r.captions.length - 1 ? totalDur - 0.1 : (idx + 1) * slice - 0.04;
      return `Dialogue: 1,${fmtAssTime(st)},${fmtAssTime(en)},Caption,,0,0,0,,{\\fad(100,100)}${c}`;
    });
    fs.writeFileSync(assPath, header + events.join("\n") + "\n", "utf8");
    const assEsc = assPath.replace(/\\/g, "/").replace(":", "\\:");

    const ffInputs = [];
    normClips.forEach((p) => ffInputs.push("-i", p));
    const vIdx = normClips.length;
    const mIdx = normClips.length + 1;
    const sIdx = normClips.length + 2;
    ffInputs.push("-i", wavPath, "-i", musicMp3, "-loop", "1", "-i", scrimPng);

    const filterParts = [];
    let prev = "[0:v]";
    for (let i = 1; i < normClips.length; i++) {
      const off = (i * segTarget - i * fadeDur).toFixed(3);
      const lbl = i === normClips.length - 1 ? "[vchain]" : `[vx${i}]`;
      filterParts.push(`${prev}[${i}:v]xfade=transition=fade:duration=${fadeDur}:offset=${off}${lbl}`);
      prev = lbl;
    }
    const fadeOut = Math.max(1, totalDur - 1.0).toFixed(2);
    filterParts.push(`[vchain][${sIdx}:v]overlay=0:0:shortest=1,ass='${assEsc}',format=yuv420p[vout]`);
    filterParts.push(`[${vIdx}:a]apad=pad_dur=2,atrim=0:${totalDur.toFixed(3)},volume=1.18[voice]`);
    filterParts.push(`[${mIdx}:a]aloop=loop=-1:size=2e+09,atrim=0:${totalDur.toFixed(3)},volume=0.16,afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOut}:d=1.0[music]`);
    filterParts.push(`[voice][music]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`);

    const finalMp4 = path.join(REELS_DIR, r.filename);
    execFileSync(
      "ffmpeg",
      [
        "-y", ...ffInputs,
        "-filter_complex", filterParts.join(";"),
        "-map", "[vout]", "-map", "[aout]",
        "-t", totalDur.toFixed(3),
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart",
        finalMp4,
      ],
      { stdio: "pipe" }
    );

    // Mandatory Final Video + Visual Text QA Gate!
    const qa = await auditSingleClip(finalMp4, r.narration);
    console.log(`${qa.pass ? "✅ PASS" : "❌ FAIL"} [MASTERED ${r.filename}] (${totalDur.toFixed(1)}s) — ${qa.summary}`);
    if (!qa.pass) {
      throw new Error(`Final QA blocked ${r.filename}: ${JSON.stringify(qa.audioIssues)} ${JSON.stringify(qa.visualIssues)}`);
    }

    mastered.push({
      key: r.key,
      filename: r.filename,
      localPath: finalMp4,
      publicUrl: `https://diasporanearby.com/video/reels/${r.filename}`,
      vibe: r.vibe,
      title: r.title,
      caption: r.socialHook + STORE_FOOTER,
      durationSec: Number(totalDur.toFixed(1)),
    });
  }

  // Deploy landing hosting so all 4 full-motion remakes are live on diasporanearby.com/video/reels/
  console.log("\n🚀 Deploying 4 full-motion remakes to Firebase Hosting...");
  execFileSync("firebase", ["deploy", "--only", "hosting:landing", "--project", "diaspora-nearby-a3dac"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
  });

  if (doEnqueue) {
    for (const m of mastered) {
      const qRes = await fetch(ACTION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
        body: JSON.stringify({
          action: "enqueue_video",
          payload: {
            videoUrl: m.publicUrl,
            title: m.title,
            caption: m.caption,
            vibe: m.vibe,
            isShort: true,
            targets: ["facebook", "instagram", "youtube"],
            source: "veo3_full_motion_remake",
          },
        }),
      });
      console.log(`📥 Queued ${m.filename} (${m.vibe}): HTTP ${qRes.status}`);
    }
  }

  console.log("\nREMAKES_COMPLETE:" + JSON.stringify(mastered, null, 2));
}

(async () => {
  const args = process.argv.slice(2);
  if (args.includes("--voices-only")) {
    await generateAndAuditVoices();
  } else if (args.includes("--compose")) {
    const idx = args.indexOf("--clips-json");
    if (idx < 0 || !args[idx + 1]) throw new Error("Pass --clips-json path.json");
    const clipsMap = JSON.parse(fs.readFileSync(args[idx + 1], "utf8"));
    await composeAll(clipsMap, args.includes("--enqueue"));
  } else {
    console.log("Pass --voices-only or --compose --clips-json <file>");
  }
})().catch((e) => {
  console.error("❌ Remake error:", e.message);
  process.exit(1);
});
