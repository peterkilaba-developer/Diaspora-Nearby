/**
 * Diaspora Nearby — Long-Form 16:9 YouTube Video Podcast Studio + Auto-3-Shorts Clipper
 * ("The Diaspora Nearby Podcast")
 *
 * Produces a 6-8 minute 1920x1080 30fps dual-host broadcast video podcast mixing
 * diaspora comedy/entertainment + practical curiosity-sparking insights, uploads it
 * directly to YouTube via official YouTube Data API v3 (isShort: false + chapter timestamps),
 * and automatically cuts 3 viral 9:16 vertical Shorts queued into the 3x/day scheduler!
 *
 * Usage:
 *   node scripts/video-studio/produce_youtube_podcast.cjs --episode 1 --upload --enqueue-clips
 *   node scripts/video-studio/produce_youtube_podcast.cjs --episode 2 --topic "Nigerian & Kenyan culture shocks in Houston" --upload
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { auditSingleClip, auditCopyText } = require("./audit_media_qa.cjs");
const {
  hasPeterVoiceProfile,
  hasAmaraVoiceProfile,
  convertBatchToPeterVoice,
  convertBatchToAmaraVoice,
} = require("./voice_clone.cjs");

const LOCAL_LIPSYNC_PYTHON = path.join(__dirname, "local_lip_sync", "venv", "Scripts", "python.exe");
const LOCAL_LIPSYNC_SCRIPT = path.join(__dirname, "local_lip_sync", "run_lipsync.py");
const PODCAST_FPS = 25;

function hasLocalLipSync() {
  return fs.existsSync(LOCAL_LIPSYNC_PYTHON) && fs.existsSync(LOCAL_LIPSYNC_SCRIPT);
}

/**
 * Quantizes any WAV to an exact integer multiple of 1/25s (0.04s = 1920 samples @ 48kHz)
 * so concatenating 24+ lip-synced video turns has LITERAL 0.000ms cumulative A/V drift!
 */
function quantizeWavToFps(wavPath, fps = PODCAST_FPS, extraPadSec = 0.24) {
  const rawDur = getDurationSec(wavPath);
  const targetFrames = Math.max(1, Math.ceil((rawDur + extraPadSec) * fps));
  const targetDur = targetFrames / fps;
  const tmpWav = wavPath + ".q.wav";
  execFileSync(
    "ffmpeg",
    [
      "-y", "-i", wavPath,
      "-af", `apad=whole_dur=${targetDur.toFixed(6)},atrim=0:${targetDur.toFixed(6)}`,
      "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
      tmpWav,
    ],
    { stdio: "pipe" }
  );
  fs.renameSync(tmpWav, wavPath);
  return targetDur;
}

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";

const PODCAST_OUT_DIR = path.join(ROOT, "scripts/video-studio/podcasts");
const REELS_DIR = path.join(ROOT, "landing/video/reels");
const WORK_ROOT = path.join(ROOT, "scripts/video-studio/.podcast_work");
fs.mkdirSync(PODCAST_OUT_DIR, { recursive: true });
fs.mkdirSync(REELS_DIR, { recursive: true });
fs.mkdirSync(WORK_ROOT, { recursive: true });

const HOSTS = {
  PETER: { name: "PETER SWAI", role: "FOUNDER · HOST", voice: "Puck", color: "&H006BF0B4" },
  AMARA: { name: "AMARA", role: "DIASPORA CO-HOST", voice: "Kore", color: "&H003A93E5" },
};

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { episode: 1, topic: null, upload: false, enqueueClips: false, deployClips: false, skipQa: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--episode" && args[i + 1]) out.episode = Number(args[++i]);
    else if (args[i] === "--topic" && args[i + 1]) out.topic = args[++i];
    else if (args[i] === "--upload") out.upload = true;
    else if (args[i] === "--enqueue-clips") out.enqueueClips = true;
    else if (args[i] === "--deploy-clips") out.deployClips = true;
    else if (args[i] === "--skip-qa") out.skipQa = true;
  }
  return out;
}

function getDurationSec(mediaPath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mediaPath],
    { encoding: "utf8" }
  ).trim();
  return parseFloat(out) || 3.0;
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

function fmtChapterTime(sec) {
  const whole = Math.max(0, Math.floor(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function cleanAss(str) {
  return String(str || "")
    .replace(/\r?\n/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\\/g, "")
    .trim();
}

function wrapSubtitle(text, maxChars = 62) {
  const words = cleanAss(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  // Keep readable 2-line chunks
  return lines.slice(0, 2).join("\\N");
}

async function generatePodcastScript(episodeNum, customTopic) {
  const defaultTopics = [
    "The Unspoken Rules of Living Abroad: From 500-Person Diaspora WhatsApp Chats to Hearing Your Language in the Grocery Store (Houston, Dallas, Atlanta, DMV & Beyond)",
    "Moving to a New US City From Kenya, Nigeria, or Tanzania: Funny Culture Shocks, Finding Authentic Home Food, and How to Never Start From Zero",
    "Why Making Real Friends Abroad After 25 Feels Impossible — And How People Are Discovering Neighbors From Home 5 Minutes Away",
  ];
  const chosenTopic = customTopic || defaultTopics[(episodeNum - 1) % defaultTopics.length];

  const prompt = `
You are the Executive Producer of "The Diaspora Nearby Podcast" — a hilarious, warm, deeply relatable, curiosity-sparking 6-to-8 minute video podcast for African and global diaspora communities living in the US, UK, Canada, and Europe (especially Kenyan, Nigerian, Tanzanian, Ghanaian, Ethiopian, and East/West African communities in Houston, Dallas, Atlanta, DMV, Seattle, London, Toronto).

HOSTS:
- PETER: Warm, witty founder who moved from Tanzania to the US in 1998 and lived across San Francisco, Santa Monica, DC, Phoenix, and Iowa — starting from zero in every city before building Diaspora Nearby.
- AMARA: Sharp, funny, high-energy diaspora co-host who brings comedy, real everyday diaspora stories, laughs about African parents abroad, noisy 500-person WhatsApp groups, grocery store eavesdropping, and asks genuinely curious questions listeners are wondering.

EPISODE #${episodeNum} TOPIC:
"${chosenTopic}"

STRICT RULES:
1. Blend 50% FUNNY / RELATABLE ENTERTAINMENT + 50% INFORMATIVE PRACTICAL VALUE that naturally sparks curiosity to try Diaspora Nearby (https://diasporanearby.com/invite) — NEVER sound like a stiff commercial!
2. ZERO mention of cryptocurrency, tokens, $DIASPORA, blockchain, Base, loans, invite codes, or home street addresses. Focus 100% on the human experience of connecting with other diaspora members nearby in your town or city — whether they live there or are just passing by.
3. Structure into EXACTLY 4 CHAPTERS, with 5 to 6 crisp, punchy alternating dialogue turns per chapter (22 to 24 total turns, ~950-1,150 total words so spoken audio lands right around 6 to 7.5 minutes!).
4. Mark 3 of the funniest / highest-retention dialogue pairs (each spanning 2 consecutive turns, ~20-30s total) as "viralClip" moments so our pipeline automatically cuts 3 viral 9:16 Shorts!

Return ONLY valid JSON:
{
  "episodeTitle": "<Catchy YouTube podcast title under 82 chars (NO #Shorts)>",
  "slug": "<short-kebab-case-slug>",
  "youtubeSummary": "<Engaging 2-paragraph YouTube description inviting listeners to comment their home flag + city and check out https://diasporanearby.com/invite>",
  "tags": ["Diaspora Nearby Podcast", "African Diaspora", "Living Abroad", "Kenyans in USA", "Nigerians in USA", "Tanzanians Abroad", "Expat Life", "Immigrant Comedy", "Making Friends Abroad", "Houston Diaspora"],
  "chapters": [
    {
      "chapterTitle": "<Short punchy chapter title>",
      "visualPrompt": "<16:9 widescreen cinematic studio photography of a warm charismatic East African Black male host and a joyful African female co-host talking with studio microphones in a cozy Afro-modern wood-and-emerald studio, warm golden practical lighting, plants and bokeh background, clean unbranded walls and no screens>",
      "turns": [
        { "speaker": "PETER", "line": "<Natural spoken dialogue, 35-55 words>" },
        { "speaker": "AMARA", "line": "<Funny/insightful reply, 35-55 words>" }
      ]
    }
  ],
  "viralClips": [
    {
      "chapterIndex": 0,
      "startTurnIndex": 1,
      "endTurnIndex": 2,
      "vibe": "funny",
      "shortTitle": "<Catchy vertical Short title under 62 chars with #Shorts>",
      "topBadge": "<ALL CAPS 3-6 WORD HOOK>",
      "socialCaption": "<Short engaging caption with https://diasporanearby.com/invite and hashtags>"
    },
    {
      "chapterIndex": 1,
      "startTurnIndex": 1,
      "endTurnIndex": 2,
      "vibe": "informative",
      "shortTitle": "<Catchy vertical Short title under 62 chars with #Shorts>",
      "topBadge": "<ALL CAPS 3-6 WORD HOOK>",
      "socialCaption": "<Short engaging caption with https://diasporanearby.com/invite and hashtags>"
    },
    {
      "chapterIndex": 3,
      "startTurnIndex": 1,
      "endTurnIndex": 2,
      "vibe": "rollcall",
      "shortTitle": "<Catchy vertical Short title under 62 chars with #Shorts>",
      "topBadge": "<ALL CAPS 3-6 WORD HOOK>",
      "socialCaption": "<Short engaging caption with https://diasporanearby.com/invite and hashtags>"
    }
  ]
}
`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.88 },
      }),
    }
  );
  const data = await res.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error("Podcast script failed: " + JSON.stringify(data).slice(0, 300));
  return JSON.parse(raw);
}

async function generateImage169(prompt, outPng) {
  if (fs.existsSync(outPng) && fs.statSync(outPng).size > 30000) return;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Widescreen 16:9 4K cinematic photography, warm golden and emerald ambient studio lighting, authentic East and West African diaspora hosts, clean background free of letters or captions or screens: ${prompt}`,
              },
            ],
          },
        ],
        generationConfig: { responseModalities: ["IMAGE"] },
      }),
    }
  );
  const data = await res.json();
  const imgPart = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
  if (!imgPart) throw new Error("16:9 image gen failed: " + JSON.stringify(data).slice(0, 240));
  fs.writeFileSync(outPng, Buffer.from(imgPart.inlineData.data, "base64"));
}

async function synthesizeTurnBase(speaker, text, outWav, skipQa = false) {
  if (fs.existsSync(outWav) && fs.statSync(outWav).size > 10000) {
    return getDurationSec(outWav);
  }
  const host = HOSTS[speaker] || HOSTS.PETER;
  const style =
    speaker === "AMARA"
      ? "Speak with a warm, natural, clear East African English accent (Kenyan/Tanzanian diaspora conversational cadence — NOT American), comfortable mid-range female pitch, lively, humorous, and relatable like a podcast co-host:"
      : "Speak like a warm, witty, relatable podcast host telling real stories to a friend in a cozy studio:";
  const mentionsBrand = /diaspora|nearby|\.com/i.test(text);

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const spokenLine =
        attempt === 1
          ? text.replace(/diasporanearby\.com/gi, "Diaspora Nearby dot com")
          : text.replace(/diasporanearby\.com/gi, "Diaspora, Nearby, dot com").replace(/Diaspora Nearby/gi, "Diaspora, Nearby");

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${GEMINI_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${style}\n\n${spokenLine}` }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: host.voice } } },
            },
          }),
        }
      );
      const data = await res.json();
      const audioPart = data.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!audioPart?.data) {
        throw new Error(JSON.stringify(data).slice(0, 220));
      }
      const pcm = outWav.replace(/\.wav$/, ".pcm");
      fs.writeFileSync(pcm, Buffer.from(audioPart.data, "base64"));
      execFileSync(
        "ffmpeg",
        [
          "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", pcm,
          "-af", "silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,apad=pad_dur=0.28,loudnorm=I=-16:TP=-1.5:LRA=8",
          "-ar", "48000", "-ac", "2", outWav,
        ],
        { stdio: "pipe" }
      );
      fs.unlinkSync(pcm);
      const dur = getDurationSec(outWav);

      // Audit Amara brand turns immediately (Peter turns are audited right after batch Seed-VC conversion!)
      if (!skipQa && mentionsBrand && (speaker !== "PETER" || !hasPeterVoiceProfile())) {
        const qa = await auditSingleClip(outWav, text);
        if (!qa.pass) {
          console.warn(`⚠️ Brand pronunciation QA failed on turn (${speaker}, attempt ${attempt}/3): ${qa.summary}`);
          try { fs.unlinkSync(outWav); } catch (_e) {}
          if (attempt === 3) throw new Error(`Turn failed brand pronunciation QA after 3 attempts: ${qa.summary}`);
          continue;
        }
      }
      return dur;
    } catch (err) {
      if (attempt === 3) throw new Error(`TTS failed for ${speaker}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

function getMusicBedPath() {
  const local = path.join(ROOT, "scripts/video-studio/.work/lyria_afro_bed.mp3");
  if (fs.existsSync(local)) return local;
  const scratchBed =
    "C:/Users/Nemo CLAW/.gemini/antigravity/brain/f55e1905-39e2-4b2e-b78d-92f93bcd75b3/scratch/video_work/lyria_afro_bed.mp3";
  if (fs.existsSync(scratchBed)) {
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.copyFileSync(scratchBed, local);
    return local;
  }
  throw new Error("Music bed not found.");
}

async function main() {
  const opts = parseArgs();
  const epDir = path.join(WORK_ROOT, `ep_${opts.episode}`);
  fs.mkdirSync(epDir, { recursive: true });

  const scriptPath = path.join(epDir, "script.json");
  let script;
  if (fs.existsSync(scriptPath) && !opts.topic) {
    script = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
    console.log(`♻️ Loaded cached script for Episode ${opts.episode}: ${script.episodeTitle}`);
  } else {
    console.log(`📝 Generating 6-8 min Dual-Host Podcast script for Episode #${opts.episode}...`);
    script = await generatePodcastScript(opts.episode, opts.topic);
    fs.writeFileSync(scriptPath, JSON.stringify(script, null, 2));
    console.log(`✅ Script ready: "${script.episodeTitle}" (${script.chapters.length} chapters)`);
  }

  const musicBed = getMusicBedPath();
  const chapters = script.chapters || [];

  // 0.5 MANDATORY SCRIPT & METADATA COPY QA GATE
  if (!opts.skipQa) {
    console.log("🔍 [MANDATORY QA GATE] Auditing podcast script, chapter titles, and Shorts copy...");
    const copyQa = await auditCopyText({
      episodeTitle: script.episodeTitle,
      youtubeSummary: script.youtubeSummary,
      chapterTitles: chapters.map((c) => c.chapterTitle),
      dialogueLines: chapters.flatMap((c) => (c.turns || []).map((t) => `${t.speaker}: ${t.line}`)),
      viralClipMeta: (script.viralClips || []).map((v) => `${v.topBadge} | ${v.shortTitle} | ${v.socialCaption}`),
    });
    if (!copyQa.ok) {
      console.error("🚫 PODCAST COPY QA GATE FAILED:", copyQa.issues);
      process.exit(2);
    }
    console.log("✅ Podcast script & metadata copy passed QA.");
  }

  // 1. Check for real moving Veo 3.1 multi-camera studio host assets (skip static chapter images when real studio cameras exist!)
  const studioAssetsDir = path.join(ROOT, "scripts/video-studio/studio_assets");
  const camPeterRaw = path.join(studioAssetsDir, "host_peter_base.mp4");
  const camAmaraCalm = path.join(studioAssetsDir, "host_amara_calm_base.mp4");
  const camAmaraRaw = fs.existsSync(camAmaraCalm) ? camAmaraCalm : path.join(studioAssetsDir, "host_amara_base.mp4");
  const camWideRaw = path.join(studioAssetsDir, "studio_wide_base.mp4");
  const hasRealCameras = fs.existsSync(camPeterRaw) && fs.existsSync(camAmaraRaw) && fs.existsSync(camWideRaw);

  const chapterImages = [];
  if (!hasRealCameras) {
    for (let c = 0; c < chapters.length; c++) {
      const imgPath = path.join(epDir, `chapter_${c + 1}_16x9.png`);
      console.log(`🎨 [Chapter ${c + 1}/${chapters.length}] Generating 16:9 studio visual...`);
      await generateImage169(chapters[c].visualPrompt, imgPath);
      chapterImages.push(imgPath);
    }
  }

  // 2. Synthesize every dialogue turn — batch-converting ALL Peter & Amara turns to their REAL studio voices!
  const rawTurns = [];
  let turnGlobalIdx = 0;
  for (let c = 0; c < chapters.length; c++) {
    const turns = chapters[c].turns || [];
    for (let t = 0; t < turns.length; t++) {
      turnGlobalIdx++;
      const turn = turns[t];
      const speaker = String(turn.speaker || "PETER").toUpperCase().includes("AMARA") ? "AMARA" : "PETER";
      const finalWav = path.join(epDir, `turn_${String(turnGlobalIdx).padStart(2, "0")}_${speaker}.wav`);
      const baseWav = path.join(epDir, `turn_${String(turnGlobalIdx).padStart(2, "0")}_${speaker}_base.wav`);
      const needsVoiceClone =
        (speaker === "PETER" && hasPeterVoiceProfile()) || (speaker === "AMARA" && hasAmaraVoiceProfile());
      const targetGen = needsVoiceClone ? baseWav : finalWav;
      if (!(fs.existsSync(finalWav) && fs.statSync(finalWav).size > 10000)) {
        if (!(fs.existsSync(targetGen) && fs.statSync(targetGen).size > 10000)) {
          process.stdout.write(`🎙️ Synthesizing base turn ${turnGlobalIdx} (${speaker})... `);
          const d = await synthesizeTurnBase(speaker, turn.line, targetGen, opts.skipQa);
          console.log(`${d.toFixed(2)}s`);
        }
      }
      rawTurns.push({
        globalIdx: turnGlobalIdx,
        chapterIndex: c,
        turnIndex: t,
        chapterTitle: chapters[c].chapterTitle,
        speaker,
        line: turn.line,
        baseWav,
        wav: finalWav,
      });
    }
  }

  // Single-load batch Seed-VC conversion for ALL Peter Swai lines!
  if (hasPeterVoiceProfile()) {
    const peterPending = rawTurns
      .filter((rt) => rt.speaker === "PETER" && !(fs.existsSync(rt.wav) && fs.statSync(rt.wav).size > 10000))
      .map((rt) => ({ inputMediaPath: rt.baseWav, outPath: rt.wav, globalIdx: rt.globalIdx, line: rt.line }));
    if (peterPending.length > 0) {
      console.log(`\n🎙️ Batch-converting ${peterPending.length} Peter Swai podcast turns to REAL local Seed-VC voice (single model load)...`);
      await convertBatchToPeterVoice(peterPending);
      for (const p of peterPending) {
        quantizeWavToFps(p.outPath, PODCAST_FPS, 0.24);
        if (!opts.skipQa && /diaspora|nearby|\.com/i.test(p.line)) {
          const qa = await auditSingleClip(p.outPath, p.line);
          console.log(`${qa.pass ? "✅ PASS" : "⚠️ WARN"} [PETER TURN #${p.globalIdx} QA] ${qa.summary}`);
        }
      }
    }
  }

  // Single-load batch Seed-VC conversion for ALL Amara lines (matches Episode 1 Veo 3.1 real Amara voice!)
  if (hasAmaraVoiceProfile()) {
    const amaraPending = rawTurns
      .filter((rt) => rt.speaker === "AMARA" && !(fs.existsSync(rt.wav) && fs.statSync(rt.wav).size > 10000))
      .map((rt) => ({ inputMediaPath: rt.baseWav, outPath: rt.wav, globalIdx: rt.globalIdx, line: rt.line }));
    if (amaraPending.length > 0) {
      console.log(`\n🎙️ Batch-converting ${amaraPending.length} Amara podcast turns to REAL Episode 1 Amara voice (single model load)...`);
      await convertBatchToAmaraVoice(amaraPending);
      for (const a of amaraPending) {
        quantizeWavToFps(a.outPath, PODCAST_FPS, 0.24);
        if (!opts.skipQa && /diaspora|nearby|\.com/i.test(a.line)) {
          const qa = await auditSingleClip(a.outPath, a.line);
          console.log(`${qa.pass ? "✅ PASS" : "⚠️ WARN"} [AMARA TURN #${a.globalIdx} QA] ${qa.summary}`);
        }
      }
    }
  }

  // Ensure EVERY turn WAV (including previously cached turns) is exact 25fps frame-quantized -> 0.000ms cumulative drift!
  for (const rt of rawTurns) {
    const d = getDurationSec(rt.wav);
    const rem = Math.abs(d * PODCAST_FPS - Math.round(d * PODCAST_FPS));
    if (rem > 0.002) {
      quantizeWavToFps(rt.wav, PODCAST_FPS, 0.0);
    }
  }

  const timeline = [];
  const concatList = [];
  let cursor = 2.0; // 2.0s Afrobeats intro swell!

  const introSil = path.join(epDir, "intro_sil.wav");
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "2.0", introSil], { stdio: "pipe" });
  concatList.push(`file '${introSil.replace(/\\/g, "/")}'`);

  const chapterStarts = [];
  let lastCh = -1;
  for (const rt of rawTurns) {
    if (rt.chapterIndex !== lastCh) {
      chapterStarts.push({ index: rt.chapterIndex, title: rt.chapterTitle, startSec: cursor });
      lastCh = rt.chapterIndex;
    }
    const dur = getDurationSec(rt.wav);
    timeline.push({ ...rt, startSec: cursor, endSec: cursor + dur, dur });
    concatList.push(`file '${rt.wav.replace(/\\/g, "/")}'`);
    cursor += dur;
  }

  // 2.52s outro swell (exact 63 frames @ 25fps -> 0.000ms drift!)
  const outroDurSec = 63 / PODCAST_FPS;
  const outroSil = path.join(epDir, "outro_sil.wav");
  execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", outroDurSec.toFixed(6), outroSil], { stdio: "pipe" });
  concatList.push(`file '${outroSil.replace(/\\/g, "/")}'`);
  const totalDur = cursor + outroDurSec;
  console.log(`⏱️ Total Podcast Episode Runtime: ${(totalDur / 60).toFixed(2)} minutes (${totalDur.toFixed(2)}s @ ${PODCAST_FPS}fps)`);

  // 3. Concat raw voices & mix with gentle Lyria 3 Afrobeats intro/outro & ultra-subtle studio bed
  const concatFile = path.join(epDir, "audio_concat.txt");
  fs.writeFileSync(concatFile, concatList.join("\n") + "\n", "utf8");
  const fullVoiceWav = path.join(epDir, "full_voice.wav");
  execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", concatFile, "-c:a", "pcm_s16le", fullVoiceWav], {
    stdio: "pipe",
  });

  const masterAudio = path.join(epDir, "master_podcast.m4a");
  const fadeOutStart = Math.max(2, totalDur - 3.0).toFixed(2);
  // Dynamic music volume: 0.32 during 0-2.2s intro, 0.05 subtle warm bed during talk, 0.30 during final 2.5s outro
  const musicVolExpr = `if(lt(t,2.2),0.32,if(gt(t,${(totalDur - 2.6).toFixed(2)}),0.30,0.045))`;
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i", fullVoiceWav,
      "-stream_loop", "-1", "-i", musicBed,
      "-filter_complex",
      `[0:a]atrim=0:${totalDur.toFixed(3)},volume=1.1[v];` +
      `[1:a]atrim=0:${totalDur.toFixed(3)},volume='${musicVolExpr}':eval=frame,afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOutStart}:d=2.8[m];` +
      `[v][m]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`,
      "-map", "[aout]",
      "-t", totalDur.toFixed(3),
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
      masterAudio,
    ],
    { stdio: "pipe" }
  );

  // 4. Build per-turn multi-camera REAL MOVING studio video segments with ZERO-LATENCY DirectML lip-sync!
  function ensurePingPongLoop(srcMp4, outMp4) {
    if (fs.existsSync(outMp4) && fs.statSync(outMp4).size > 200000) return outMp4;
    execFileSync(
      "ffmpeg",
      [
        "-y", "-i", srcMp4,
        "-filter_complex",
        `[0:v]scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,unsharp=5:5:0.35:5:5:0.0,fps=${PODCAST_FPS},format=yuv420p,split=2[f][b];[b]reverse[r];[f][r]concat=n=2:v=1:a=0[v]`,
        "-map", "[v]", "-an",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
        outMp4,
      ],
      { stdio: "pipe" }
    );
    return outMp4;
  }

  const camWide = hasRealCameras ? ensurePingPongLoop(camWideRaw, path.join(epDir, "cam_wide_25_pingpong.mp4")) : null;

  const videoConcatLines = [];
  if (hasRealCameras) {
    // 2.00s intro wide shot (exact 50 frames @ 25fps, musical intro swell — no speaking!)
    const introVid = path.join(epDir, "seg_00_intro_wide.mp4");
    execFileSync(
      "ffmpeg",
      [
        "-y", "-stream_loop", "-1", "-i", camWide,
        "-vf", `scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,fps=${PODCAST_FPS},format=yuv420p`,
        "-frames:v", String(Math.round(2.0 * PODCAST_FPS)), "-an",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", introVid,
      ],
      { stdio: "pipe" }
    );
    videoConcatLines.push(`file '${introVid.replace(/\\/g, "/")}'`);

    if (hasLocalLipSync()) {
      console.log(`🎥 Running ZERO-LATENCY DirectML lip-sync (wav2lip_gan_96 @ ${PODCAST_FPS}fps) on all ${timeline.length} studio dialogue turns...`);
      const lipJobs = [];
      for (let idx = 0; idx < timeline.length; idx++) {
        const item = timeline[idx];
        const segMp4 = path.join(epDir, `seg_${String(idx + 1).padStart(2, "0")}_${item.speaker}_lipsync.mp4`);
        const srcCamRaw = item.speaker === "AMARA" ? camAmaraRaw : camPeterRaw;
        if (!(fs.existsSync(segMp4) && fs.statSync(segMp4).size > 100000)) {
          lipJobs.push({
            video: srcCamRaw,
            audio: item.wav,
            out: segMp4,
            fps: PODCAST_FPS,
            weight: 1.0,
            offsetMs: 0.0,
            startFrame: (idx * 37) % 80,
            outSize: "1920x1080",
            verifySync: idx < 2,
          });
        }
        videoConcatLines.push(`file '${segMp4.replace(/\\/g, "/")}'`);
      }

      if (lipJobs.length > 0) {
        const lipBatchJson = path.join(epDir, "lipsync_batch.json");
        fs.writeFileSync(lipBatchJson, JSON.stringify(lipJobs, null, 2), "utf8");
        execFileSync(
          LOCAL_LIPSYNC_PYTHON,
          [LOCAL_LIPSYNC_SCRIPT, "--batch-json", lipBatchJson, "--model", "wav2lip_gan_96", "--weight", "1.0", "--fps", String(PODCAST_FPS), "--out-size", "1920x1080"],
          { stdio: "inherit" }
        );
      }
    } else {
      console.log("⚠️ Local lip-sync engine missing — falling back to moving ping-pong cameras.");
      const camPeter = ensurePingPongLoop(camPeterRaw, path.join(epDir, "cam_peter_25_pingpong.mp4"));
      const camAmara = ensurePingPongLoop(camAmaraRaw, path.join(epDir, "cam_amara_25_pingpong.mp4"));
      for (let idx = 0; idx < timeline.length; idx++) {
        const item = timeline[idx];
        const srcCam = item.speaker === "AMARA" ? camAmara : camPeter;
        const segMp4 = path.join(epDir, `seg_${String(idx + 1).padStart(2, "0")}_${item.speaker}.mp4`);
        const offsetSec = ((idx * 1.7) % 3.5).toFixed(2);
        execFileSync(
          "ffmpeg",
          [
            "-y", "-stream_loop", "-1", "-ss", offsetSec, "-i", srcCam,
            "-vf", `scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,fps=${PODCAST_FPS},format=yuv420p`,
            "-frames:v", String(Math.round(item.dur * PODCAST_FPS)), "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", segMp4,
          ],
          { stdio: "pipe" }
        );
        videoConcatLines.push(`file '${segMp4.replace(/\\/g, "/")}'`);
      }
    }

    // 2.52s outro wide shot (exact 63 frames @ 25fps, musical outro swell — no speaking!)
    const outroVid = path.join(epDir, "seg_99_outro_wide.mp4");
    execFileSync(
      "ffmpeg",
      [
        "-y", "-stream_loop", "-1", "-i", camWide,
        "-vf", `scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,fps=${PODCAST_FPS},format=yuv420p`,
        "-frames:v", String(Math.round(outroDurSec * PODCAST_FPS)), "-an",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", outroVid,
      ],
      { stdio: "pipe" }
    );
    videoConcatLines.push(`file '${outroVid.replace(/\\/g, "/")}'`);
  } else {
    for (let c = 0; c < chapters.length; c++) {
      const chStart = c === 0 ? 0 : chapterStarts[c].startSec;
      const chEnd = c === chapters.length - 1 ? totalDur : chapterStarts[c + 1].startSec;
      const chDur = Math.max(2, chEnd - chStart);
      const segMp4 = path.join(epDir, `ch_${c + 1}_bg.mp4`);
      execFileSync(
        "ffmpeg",
        [
          "-y", "-loop", "1", "-framerate", "30", "-i", chapterImages[c],
          "-vf",
          `scale=2048:1152:force_original_aspect_ratio=increase,crop=2048:1152,` +
          `crop=1920:1080:'(in_w-1920)/2+28*sin(t*0.18)':'(in_h-1080)/2+14*cos(t*0.15)',format=yuv420p`,
          "-t", chDur.toFixed(3),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          segMp4,
        ],
        { stdio: "pipe" }
      );
      videoConcatLines.push(`file '${segMp4.replace(/\\/g, "/")}'`);
    }
  }

  const videoConcatFile = path.join(epDir, "video_concat.txt");
  fs.writeFileSync(videoConcatFile, videoConcatLines.join("\n") + "\n", "utf8");
  const bgConcatMp4 = path.join(epDir, "bg_16x9.mp4");
  // Note: strip audio on bgConcatMp4 cleanly via -an so only masterAudio is mapped!
  execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", videoConcatFile, "-an", "-c:v", "copy", bgConcatMp4], {
    stdio: "pipe",
  });

  // 5. Generate feathered 1920x1080 cinema studio scrim PNG (borderless opacity gradient)
  const scrim169 = path.join(epDir, "scrim_1920x1080.png");
  execFileSync(
    "ffmpeg",
    [
      "-y", "-f", "lavfi", "-i", "color=c=black:s=1920x1080:d=1",
      "-vf", "format=rgba,geq=r=0:g=0:b=0:a='if(lt(Y,210),145*pow(1-Y/210,1.5),if(gt(Y,680),195*pow((Y-680)/400,1.35),0))'",
      "-frames:v", "1", scrim169,
    ],
    { stdio: "pipe" }
  );

  // 6. Write crisp 1920x1080 Podcast Studio ASS overlay (brand badge, chapter bar, active speaker indicator, chunked captions)
  const ass169 = path.join(epDir, "podcast_16x9.ass");
  const assHeader = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ShowTitle,Arial,34,&H006BF0B4,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,2,0,1,2,2,7,64,64,42,1
Style: Chapter,Arial,30,&H00E5E7EB,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,0.5,0,1,2,2,9,64,64,44,1
Style: SpeakerPeter,Arial,34,&H006BF0B4,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,1.5,0,1,2,2,2,90,90,235,1
Style: SpeakerAmara,Arial,34,&H003A93E5,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,1.5,0,1,2,2,2,90,90,235,1
Style: Sub,Arial,44,&H00FFFFFF,&H00FFFFFF,&H00080C0A,&H70000000,-1,0,0,0,100,100,0,0,1,3,3,2,140,140,118,1
Style: Footer,Arial,26,&H00CBD5E1,&H00FFFFFF,&H00080C0A,&H60000000,-1,0,0,0,100,100,1,0,1,2,1,2,80,80,32,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${fmtAssTime(totalDur)},ShowTitle,,0,0,0,,THE DIASPORA NEARBY PODCAST  ·  EP. ${opts.episode}
Dialogue: 0,0:00:00.00,${fmtAssTime(totalDur)},Footer,,0,0,0,,FIND PEOPLE FROM YOUR HOME COUNTRY NEARBY  ·  diasporanearby.com/invite
`;

  const assEvents = [];
  for (let c = 0; c < chapterStarts.length; c++) {
    const st = c === 0 ? 0 : chapterStarts[c].startSec;
    const en = c === chapterStarts.length - 1 ? totalDur : chapterStarts[c + 1].startSec;
    assEvents.push(
      `Dialogue: 0,${fmtAssTime(st)},${fmtAssTime(en)},Chapter,,0,0,0,,${cleanAss(`CH ${c + 1}: ${chapterStarts[c].title}`)}`
    );
  }

  for (const item of timeline) {
    const spStyle = item.speaker === "AMARA" ? "SpeakerAmara" : "SpeakerPeter";
    const spLabel = item.speaker === "AMARA" ? "AMARA  ·  CO-HOST" : "PETER SWAI  ·  HOST";
    assEvents.push(`Dialogue: 1,${fmtAssTime(item.startSec)},${fmtAssTime(item.endSec)},${spStyle},,0,0,0,,${spLabel}`);

    // Split long dialogue turn into crisp 3-5 second subtitle windows
    const words = cleanAss(item.line).split(/\s+/).filter(Boolean);
    const chunkCount = Math.max(1, Math.ceil(words.length / 14));
    const wordsPerChunk = Math.ceil(words.length / chunkCount);
    const chunkDur = item.dur / chunkCount;
    for (let k = 0; k < chunkCount; k++) {
      const sliceText = words.slice(k * wordsPerChunk, (k + 1) * wordsPerChunk).join(" ");
      if (!sliceText) continue;
      const st = item.startSec + k * chunkDur;
      const en = k === chunkCount - 1 ? item.endSec - 0.05 : item.startSec + (k + 1) * chunkDur - 0.04;
      assEvents.push(`Dialogue: 2,${fmtAssTime(st)},${fmtAssTime(en)},Sub,,0,0,0,,${wrapSubtitle(sliceText, 56)}`);
    }
  }
  fs.writeFileSync(ass169, assHeader + assEvents.join("\n") + "\n", "utf8");
  const assEsc169 = ass169.replace(/\\/g, "/").replace(":", "\\:");

  // 7. Composite final 1920x1080 30fps Podcast MP4 with live reactive showwaves waveform!
  const safeSlug = String(script.slug || `ep-${opts.episode}`).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 32);
  const finalPodcastMp4 = path.join(PODCAST_OUT_DIR, `podcast-ep${opts.episode}-${safeSlug}.mp4`);
  console.log(`🎬 Compositing 1920x1080 broadcast video podcast with live studio waveform...`);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i", bgConcatMp4,
      "-i", masterAudio,
      "-loop", "1", "-i", scrim169,
      "-filter_complex",
      `[0:v][2:v]overlay=0:0:shortest=1[vbg];` +
      `[1:a]showwaves=s=1200x76:mode=cline:rate=${PODCAST_FPS}:colors=0x6BF0B4|0xE5933A:scale=sqrt,format=rgba,colorchannelmixer=aa=0.85[wave];` +
      `[vbg][wave]overlay=(W-w)/2:H-315:shortest=1,ass='${assEsc169}',format=yuv420p[vout]`,
      "-map", "[vout]", "-map", "1:a",
      "-t", totalDur.toFixed(3),
      "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
      "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart",
      finalPodcastMp4,
    ],
    { stdio: "pipe" }
  );

  // Extract verification frame of Episode 1
  execFileSync("ffmpeg", ["-y", "-ss", "18", "-i", finalPodcastMp4, "-frames:v", "1", path.join(epDir, "podcast_preview.png")], {
    stdio: "pipe",
  });
  const podMb = (fs.statSync(finalPodcastMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`🎉 LONG-FORM 16:9 YOUTUBE PODCAST MASTERED: ${finalPodcastMp4} (${podMb} MB, ${(totalDur / 60).toFixed(2)} min)`);

  // 8. AUTO-CUT 3 VIRAL 9:16 VERTICAL SHORTS FROM THE BEST EPISODE MOMENTS!
  const viralClips = (script.viralClips || []).slice(0, 3);
  const generatedClips = [];

  const scrim916 = path.join(epDir, "scrim_1080x1920.png");
  execFileSync(
    "ffmpeg",
    [
      "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1",
      "-vf", "format=rgba,geq=r=0:g=0:b=0:a='if(lt(Y,420),145*pow(1-Y/420,1.5),if(gt(Y,1200),185*pow((Y-1200)/720,1.35),0))'",
      "-frames:v", "1", scrim916,
    ],
    { stdio: "pipe" }
  );

  for (let i = 0; i < viralClips.length; i++) {
    const vc = viralClips[i];
    const chTurns = timeline.filter((x) => x.chapterIndex === Number(vc.chapterIndex || 0));
    if (!chTurns.length) continue;
    const sIdx = Math.min(chTurns.length - 1, Math.max(0, Number(vc.startTurnIndex || 0)));
    const eIdx = Math.min(chTurns.length - 1, Math.max(sIdx, Number(vc.endTurnIndex || sIdx + 1)));
    const sliceTurns = chTurns.slice(sIdx, eIdx + 1);
    const clipStart = sliceTurns[0].startSec;
    const rawClipDur = sliceTurns[sliceTurns.length - 1].endSec - clipStart;
    const clipDur = Math.min(48, Math.max(12, rawClipDur));

    const clipAss = path.join(epDir, `clip_${i + 1}.ass`);
    const badge = cleanAss(vc.topBadge || "DIASPORA NEARBY PODCAST").toUpperCase();
    let clipAssBody = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Show,Arial,34,&H00E5E7EB,&H00FFFFFF,&H00080C0A,&H70000000,-1,0,0,0,100,100,1.5,0,1,2,2,8,60,60,135,1
Style: Hook,Arial,44,&H006BF0B4,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,1.2,0,1,3,3,8,60,60,195,1
Style: Speaker,Arial,36,&H003A93E5,&H00FFFFFF,&H0008120C,&H80000000,-1,0,0,0,100,100,1.5,0,1,2,2,2,70,70,505,1
Style: Caption,Arial,58,&H00FFFFFF,&H00FFFFFF,&H00080C0A,&H70000000,-1,0,0,0,100,100,0,0,1,4,4,2,75,75,310,1
Style: Brand,Arial,34,&H00E5E7EB,&H00FFFFFF,&H00080C0A,&H60000000,-1,0,0,0,100,100,1,0,1,2,2,2,70,70,145,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,${fmtAssTime(clipDur)},Show,,0,0,0,,THE DIASPORA NEARBY PODCAST · EP ${opts.episode}
Dialogue: 0,0:00:00.00,${fmtAssTime(clipDur)},Hook,,0,0,0,,${badge}
Dialogue: 0,0:00:00.00,${fmtAssTime(clipDur)},Brand,,0,0,0,,DIASPORA NEARBY  ·  diasporanearby.com/invite
`;

    for (const t of sliceTurns) {
      const relStart = Math.max(0, t.startSec - clipStart);
      const relEnd = Math.min(clipDur, t.endSec - clipStart);
      if (relEnd <= relStart) continue;
      const spLabel = t.speaker === "AMARA" ? "AMARA" : "PETER SWAI";
      clipAssBody += `Dialogue: 1,${fmtAssTime(relStart)},${fmtAssTime(relEnd)},Speaker,,0,0,0,,${spLabel}\n`;
      const words = cleanAss(t.line).split(/\s+/).filter(Boolean);
      const nChunks = Math.max(1, Math.ceil(words.length / 8));
      const wpc = Math.ceil(words.length / nChunks);
      const cd = (relEnd - relStart) / nChunks;
      for (let k = 0; k < nChunks; k++) {
        const sub = words.slice(k * wpc, (k + 1) * wpc).join(" ");
        if (!sub) continue;
        clipAssBody += `Dialogue: 2,${fmtAssTime(relStart + k * cd)},${fmtAssTime(Math.min(clipDur, relStart + (k + 1) * cd - 0.03))},Caption,,0,0,0,,${wrapSubtitle(sub, 28)}\n`;
      }
    }
    fs.writeFileSync(clipAss, clipAssBody, "utf8");
    const clipAssEsc = clipAss.replace(/\\/g, "/").replace(":", "\\:");

    const clipFilename = `podcast-ep${opts.episode}-clip-${i + 1}-${vc.vibe || "funny"}.mp4`;
    const clipMp4 = path.join(REELS_DIR, clipFilename);
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-ss", clipStart.toFixed(3), "-t", clipDur.toFixed(3), "-i", bgConcatMp4,
        "-ss", clipStart.toFixed(3), "-t", clipDur.toFixed(3), "-i", masterAudio,
        "-loop", "1", "-i", scrim916,
        "-filter_complex",
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920[vbg];` +
        `[vbg][2:v]overlay=0:0:shortest=1[vsc];` +
        `[1:a]showwaves=s=880x96:mode=cline:rate=${PODCAST_FPS}:colors=0x6BF0B4|0xE5933A:scale=sqrt,format=rgba,colorchannelmixer=aa=0.9[w];` +
        `[vsc][w]overlay=(W-w)/2:H-630:shortest=1,ass='${clipAssEsc}',format=yuv420p[vout]`,
        "-map", "[vout]", "-map", "1:a",
        "-t", clipDur.toFixed(3),
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart",
        clipMp4,
      ],
      { stdio: "pipe" }
    );

    const clipUrl = `https://diasporanearby.com/video/reels/${clipFilename}`;
    generatedClips.push({
      filename: clipFilename,
      localPath: clipMp4,
      publicUrl: clipUrl,
      vibe: vc.vibe || "funny",
      title: vc.shortTitle || `Diaspora Nearby Podcast Clip #${i + 1} #Shorts`,
      caption: vc.socialCaption || `Clip from Episode ${opts.episode} of The Diaspora Nearby Podcast! Comment your flag + city below! 👉 https://diasporanearby.com/invite #Shorts #DiasporaNearby`,
      durationSec: Number(clipDur.toFixed(1)),
    });
    console.log(`✂️ Auto-cut Podcast Short ${i + 1}/3: ${clipFilename} (${clipDur.toFixed(1)}s, vibe=${vc.vibe})`);
  }

  // 8.5 MANDATORY FINAL VIDEO + SHORTS QA GATE BEFORE ANY UPLOAD/ENQUEUE!
  if (!opts.skipQa) {
    console.log("\n🔍 [MANDATORY FINAL QA GATE] Auditing mastered 16:9 podcast + auto-cut Shorts (audio + visual text)...");
    const podQa = await auditSingleClip(finalPodcastMp4);
    console.log(`${podQa.pass ? "✅ PASS" : "❌ FAIL"} [PODCAST MASTER] ${podQa.summary}`);
    if (!podQa.pass) {
      console.error("🚫 PODCAST PUBLISH BLOCKED BY FINAL QA GATE:", podQa.audioIssues, podQa.visualIssues);
      process.exit(2);
    }
    for (const clip of generatedClips) {
      const cQa = await auditSingleClip(clip.localPath);
      console.log(`${cQa.pass ? "✅ PASS" : "❌ FAIL"} [SHORT ${clip.filename}] ${cQa.summary}`);
      if (!cQa.pass) {
        console.error(`🚫 SHORT ${clip.filename} BLOCKED BY FINAL QA GATE:`, cQa.audioIssues, cQa.visualIssues);
        process.exit(2);
      }
    }
  }

  // 9. Upload Full 16:9 Podcast Episode directly to YouTube via Official Data API v3!
  const chapterTimestamps = chapterStarts.map((ch) => `${fmtChapterTime(ch.startSec)} ${ch.title}`).join("\n");
  const fullYouTubeDesc =
    `${script.youtubeSummary}\n\n` +
    `CHAPTERS:\n${chapterTimestamps}\n\n` +
    `🌍 Connect with other diaspora members nearby in your town or city — whether they live there or are passing by:\n` +
    `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
    `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
    `🍎 iPhone (Apple TestFlight): https://testflight.apple.com/join/vB3XzPKg\n` +
    `🌐 Web App: https://diasporanearby.com/invite\n\n` +
    `👇 Comment your HOME FLAG + CITY below to see who lives near you!\n\n` +
    `#DiasporaNearbyPodcast #DiasporaNearby #AfricanDiaspora #LivingAbroad #KenyansInUSA #NigeriansInUSA #TanzaniansAbroad`;

  let ytUpload = null;
  if (opts.upload) {
    console.log("📺 Uploading full 16:9 Long-Form Video Podcast directly to YouTube via Data API v3...");
    const { google } = require(path.join(ROOT, "functions/node_modules/googleapis"));
    const oauth2Client = new google.auth.OAuth2(
      process.env.YOUTUBE_CLIENT_ID,
      process.env.YOUTUBE_CLIENT_SECRET,
      process.env.YOUTUBE_REDIRECT_URI || "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/youtubeOAuthCallback"
    );
    oauth2Client.setCredentials({ refresh_token: process.env.YOUTUBE_REFRESH_TOKEN });
    const youtube = google.youtube({ version: "v3", auth: oauth2Client });

    const upRes = await youtube.videos.insert({
      part: "snippet,status",
      requestBody: {
        snippet: {
          title: String(script.episodeTitle).slice(0, 100),
          description: fullYouTubeDesc.slice(0, 5000),
          tags: (script.tags || []).slice(0, 25),
          categoryId: "22",
          defaultLanguage: "en",
        },
        status: {
          privacyStatus: "public",
          selfDeclaredMadeForKids: false,
        },
      },
      media: { body: fs.createReadStream(finalPodcastMp4) },
    });

    const videoId = upRes.data?.id;
    ytUpload = {
      videoId,
      videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title: script.episodeTitle,
    };
    console.log(`🎉 YOUTUBE LONG-FORM PODCAST LIVE: ${ytUpload.videoUrl}`);

    // Auto-add to "The Diaspora Nearby Podcast" playlist, post top Play Store + TestFlight + /go comment & apply custom thumbnail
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
                  `Download Diaspora Nearby free — connect with diaspora members nearby in your town or city:\n` +
                  `⚡ 1-Tap Smart Download: https://diasporanearby.com/go?src=yt\n` +
                  `🤖 Android (Google Play): https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby\n` +
                  `🍎 iPhone (TestFlight): https://testflight.apple.com/join/vB3XzPKg`,
              },
            },
          },
        },
      });
      const thumbJpg = path.join(PODCAST_OUT_DIR, `ep${opts.episode}_thumb_1280x720.jpg`);
      if (fs.existsSync(thumbJpg)) {
        await youtube.thumbnails.set({ videoId, media: { body: fs.createReadStream(thumbJpg) } });
      }
    } catch (postErr) {
      console.warn("Post-upload podcast polish warning:", postErr.message);
    }

    // Log directly into _socialYouTubePosts (via Firestore REST using firebase-tools) + GTM Monitor activity!
    await fetch(ACTION_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({
        action: "log_activity",
        payload: {
          category: "video",
          title: `YouTube Long-Form Podcast Ep.${opts.episode} LIVE: ${script.episodeTitle}`,
          details: `16:9 1080p Dual-Host Studio Podcast (${(totalDur / 60).toFixed(1)} min) + ${generatedClips.length} viral Shorts auto-cut. Watch: ${ytUpload.videoUrl}`,
          url: ytUpload.videoUrl,
        },
      }),
    });

    // Also record in _socialYouTubePosts so it shows in the Podcasts panel of /gtm-admin
    try {
      const cfgPath = path.join(process.env.USERPROFILE, ".config", "configstore", "firebase-tools.json");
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
              title: { stringValue: script.episodeTitle },
              isShort: { booleanValue: false },
              postedAt: { timestampValue: new Date().toISOString() },
            },
          }),
        }
      );
    } catch (fsErr) {
      console.warn("Could not mirror podcast to _socialYouTubePosts:", fsErr.message);
    }
  }

  // 10. Deploy auto-cut 9:16 Podcast Shorts to Hosting & enqueue into 3x/day Cloud Queue!
  if ((opts.deployClips || opts.enqueueClips) && generatedClips.length > 0) {
    console.log("🚀 Deploying auto-cut Podcast Shorts to Firebase Hosting...");
    execFileSync("firebase", ["deploy", "--only", "hosting:landing", "--project", "diaspora-nearby-a3dac"], {
      cwd: ROOT,
      stdio: "inherit",
      shell: true,
    });
  }

  if (opts.enqueueClips && generatedClips.length > 0) {
    for (const clip of generatedClips) {
      const qRes = await fetch(ACTION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
        body: JSON.stringify({
          action: "enqueue_video",
          payload: {
            videoUrl: clip.publicUrl,
            title: clip.title,
            caption: clip.caption + (ytUpload ? `\n\n🎙️ Watch the full podcast episode: ${ytUpload.videoUrl}` : ""),
            vibe: clip.vibe,
            isShort: true,
            targets: ["facebook", "instagram", "youtube"],
            source: `podcast_ep${opts.episode}`,
          },
        }),
      });
      console.log(`📥 Queued Podcast Short (${clip.vibe}): HTTP ${qRes.status}`);
    }
  }

  const summary = {
    episode: opts.episode,
    title: script.episodeTitle,
    durationMin: Number((totalDur / 60).toFixed(2)),
    podcastPath: finalPodcastMp4,
    youtube: ytUpload,
    clips: generatedClips,
  };
  fs.writeFileSync(path.join(epDir, "summary.json"), JSON.stringify(summary, null, 2));
  console.log("\nPODCAST_SUMMARY:" + JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error("❌ Podcast Studio error:", err);
  process.exit(1);
});
