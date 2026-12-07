/**
 * Diaspora Nearby — Automated Funny / Informative / Roll-Call Full-Motion Viral Reel Factory
 *
 * Usage:
 *   node scripts/video-studio/auto_produce_viral_reel.cjs --vibe funny --enqueue
 *   node scripts/video-studio/auto_produce_viral_reel.cjs --vibe informative --publish-now
 *   node scripts/video-studio/auto_produce_viral_reel.cjs --vibe rollcall --enqueue
 *
 * Pipeline:
 *  1. Gemini 2.5 Flash writes a fresh, funny/relatable OR curiosity-sparking informative 18-24s viral script
 *     with 4 custom vertical visual prompts (strictly single-wedge nearby discovery, zero crypto/loan jargon).
 *  2. Gemini 3.1 Flash Image renders 4 crisp photorealistic 9:16 keyframes.
 *  3. Open-source Wan 2.2 (via HF_TOKEN on Hugging Face ZeroGPU) animates keyframes into true full-motion video
 *     (smooth cinematic Ken Burns fallback if daily ZeroGPU quota is exhausted).
 *  4. Gemini 2.5 Studio TTS (Puck / Aoede / Kore) + Google Lyria 3 Afrobeats soundtrack + feathered gradient scrim
 *     + bold Reels-safe ASS captions -> 1080x1920 30fps H.264 MP4 saved to landing/video/reels/.
 *  5. Optionally deploys hosting:landing and enqueues into Firestore _viralVideoQueue (or publishes immediately).
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { auditSingleClip, auditCopyText } = require("./audit_media_qa.cjs");
const { hasPeterVoiceProfile, synthesizeClonedTTS } = require("./voice_clone.cjs");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const HF_TOKEN = process.env.HF_TOKEN || "";
const ADMIN_KEY = process.env.GTM_ADMIN_KEY || "DN-GTM-EA987128855199F253F94086";
const ACTION_ENDPOINT = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net/gtmDashboardAction";

const REELS_DIR = path.join(ROOT, "landing/video/reels");
const CACHE_DIR = path.join(ROOT, "scripts/video-studio/.work");
fs.mkdirSync(REELS_DIR, { recursive: true });
fs.mkdirSync(CACHE_DIR, { recursive: true });

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {
    vibe: "funny",
    enqueue: false,
    publishNow: false,
    deploy: false,
    skipQa: false,
    usePeterVoice: false,
    topic: null,
    wanShots: 4,
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--vibe" && args[i + 1]) out.vibe = args[++i];
    else if (args[i] === "--topic" && args[i + 1]) out.topic = args[++i];
    else if (args[i] === "--wan-shots" && args[i + 1]) out.wanShots = Number(args[++i]);
    else if (args[i] === "--enqueue") out.enqueue = true;
    else if (args[i] === "--publish-now") out.publishNow = true;
    else if (args[i] === "--deploy") out.deploy = true;
    else if (args[i] === "--skip-qa") out.skipQa = true;
    else if (args[i] === "--use-peter-voice") out.usePeterVoice = true;
  }
  return out;
}

const VIBE_CONFIGS = {
  funny: {
    voice: "Puck",
    voiceStyle: "Speak with hilarious, expressive, punchy viral TikTok comedy storyteller energy",
    promptGuide:
      "COMEDY / RELATABLE ENTERTAINMENT VIBE: Make viewers laugh out loud and forward this to their friends! " +
      "Examples: hearing someone whisper your home language in Target/Costco and pretending not to eavesdrop; " +
      "the chaos of a 500-person diaspora WhatsApp group where you ask for a dentist and get 47 'Good Morning' flower stickers; " +
      "driving 45 minutes for authentic home food only to find out your neighbor from the same hometown lives 4 minutes away. " +
      "Slip in Diaspora Nearby naturally as the punchline/curiosity hook without sounding like an ad!",
  },
  informative: {
    voice: "Kore",
    voiceStyle: "Speak with crisp, warm, curiosity-sparking informative creator energy",
    promptGuide:
      "INFORMATIVE / CURIOSITY-BUILDING VIBE: Teach something genuinely useful for people living abroad that sparks curiosity to check out Diaspora Nearby! " +
      "Examples: 3 things nobody tells you when moving to Houston, Dallas, Atlanta, DMV, or Seattle from Kenya/Nigeria/Tanzania; " +
      "how to find trusted doctors, mechanics, hair braiders, and roommates from your culture without posting your address publicly; " +
      "how easy it is to connect with other diaspora members nearby in your town or city — whether they live there or are just passing by. End with an intriguing CTA.",
  },
  rollcall: {
    voice: "Aoede",
    voiceStyle: "Speak with warm, upbeat, community-building storyteller energy",
    promptGuide:
      "CULTURAL ROLL-CALL / HOTSPOT PRIDE VIBE: Celebrate Kenyan, Nigerian, Tanzanian, Ghanaian, Ethiopian & global diaspora communities across hotspot cities (Houston, Dallas, Atlanta, DMV, Seattle, London, Toronto). " +
      "Make viewers proudly drop their flag + city in the comments and wonder who from their hometown lives 5 minutes away on Diaspora Nearby.",
  },
};

function getDurationSec(mediaPath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mediaPath],
    { encoding: "utf8" }
  ).trim();
  return parseFloat(out) || 4.0;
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

async function generateViralConcept(vibe, customTopic) {
  const cfg = VIBE_CONFIGS[vibe] || VIBE_CONFIGS.funny;
  const prompt = `
You are a viral short-form video creator for Diaspora Nearby (https://diasporanearby.com/invite).
Core human promise (ZERO crypto, ZERO tokens, ZERO loans, ZERO invite codes):
"Discover and connect with other diaspora members nearby in your town or city — whether they live there or are just passing by."

${cfg.promptGuide}
${customTopic ? `Specific angle: ${customTopic}` : ""}

Return ONLY strict JSON:
{
  "slug": "<short-kebab-case-slug-under-30-chars>",
  "title": "<Catchy viral title under 65 chars ending with #Shorts>",
  "topBadge": "<SHORT ALL-CAPS 3-6 WORD HOOK BANNER>",
  "narration": "<48-65 spoken words total — 18 to 23 seconds spoken, punchy, natural, high-retention, ending with 'Comment your flag and city below!'>",
  "captions": [
    "<Line 1: 4-7 words>",
    "<Line 2: 4-7 words>",
    "<Line 3: 4-7 words>",
    "<Line 4: 4-7 words>",
    "<Line 5: 4-7 words>",
    "<Line 6: 4-7 words>",
    "<Line 7: Comment your FLAG + CITY below!>"
  ],
  "socialCaption": "<Engaging 3-4 line caption for FB/IG/TikTok/YouTube ending with Android Play Store (https://play.google.com/store/apps/details?id=com.diasporanearby.diasporanearby), iPhone TestFlight (https://testflight.apple.com/join/vB3XzPKg), Web (https://diasporanearby.com/invite), and 8 relevant hashtags>",
  "scenes": [
    {
      "imagePrompt": "<Photorealistic vertical 9:16 cinematic photo prompt, vibrant warm natural lighting, diverse African/global diaspora characters, zero text in image>",
      "motionPrompt": "<Natural realistic camera & subject motion prompt for Wan 2.2 I2V>"
    },
    { "imagePrompt": "...", "motionPrompt": "..." },
    { "imagePrompt": "...", "motionPrompt": "..." },
    { "imagePrompt": "...", "motionPrompt": "..." }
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
        generationConfig: { responseMimeType: "application/json", temperature: 0.9 },
      }),
    }
  );
  const data = await res.json();
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw new Error("Gemini concept failed: " + JSON.stringify(data).slice(0, 260));
  return JSON.parse(raw);
}

async function generateImage916(prompt, outPng) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Vertical 9:16 photorealistic cinema still, no text, no watermark: ${prompt}` }] }],
        generationConfig: { responseModalities: ["IMAGE"] },
      }),
    }
  );
  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p.inlineData?.data);
  if (!imgPart) throw new Error("Image gen failed: " + JSON.stringify(data).slice(0, 260));
  fs.writeFileSync(outPng, Buffer.from(imgPart.inlineData.data, "base64"));
}

async function animateWithWan22(inPng, motionPrompt, outMp4) {
  const smallPng = inPng.replace(/\.png$/, "_480.png");
  execFileSync(
    "ffmpeg",
    ["-y", "-i", inPng, "-vf", "scale=480:832:force_original_aspect_ratio=increase,crop=480:832", smallPng],
    { stdio: "pipe" }
  );
  const b64 = "data:image/png;base64," + fs.readFileSync(smallPng).toString("base64");
  const neg = "blurry, low quality, distorted face, extra limbs, watermark, text, static image";
  const host = "https://prithivmlmods-wan2-2-fast.hf.space";
  const headers = { "Content-Type": "application/json", ...(HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {}) };

  const submitRes = await fetch(`${host}/gradio_api/call/generate_video`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data: [b64, motionPrompt, 3.5, neg, 3.5, 1.0, 1.0, Math.floor(Math.random() * 9999), true] }),
  });
  if (!submitRes.ok) throw new Error(`Wan 2.2 submit HTTP ${submitRes.status}`);
  const { event_id } = await submitRes.json();
  const sseRes = await fetch(`${host}/gradio_api/call/generate_video/${event_id}`, {
    headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {},
  });
  const text = await sseRes.text();
  let lastEvent = "";
  let complete = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("event:")) lastEvent = line.slice(6).trim();
    else if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (lastEvent === "error") throw new Error("Wan 2.2 Gradio error: " + payload.slice(0, 220));
      if (lastEvent === "complete") complete = JSON.parse(payload);
    }
  }
  if (!complete) throw new Error("Wan 2.2 SSE ended without complete");

  const flat = JSON.stringify(complete);
  const b64Match = flat.match(/data:video\/mp4;base64,([A-Za-z0-9+/=]+)/);
  if (b64Match) {
    fs.writeFileSync(outMp4, Buffer.from(b64Match[1], "base64"));
    return true;
  }
  const urlMatch = flat.match(/"url"\s*:\s*"([^"]+\.mp4[^"]*)"/i);
  if (urlMatch) {
    const r = await fetch(urlMatch[1], { headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {} });
    fs.writeFileSync(outMp4, Buffer.from(await r.arrayBuffer()));
    return true;
  }
  return false;
}

async function generateVoice(text, voiceName, voiceStyle, outWav) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${voiceStyle}:\n\n${text}` }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
    }
  );
  const data = await res.json();
  const audioPart = data.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!audioPart?.data) throw new Error("TTS failed: " + JSON.stringify(data).slice(0, 240));
  const pcm = outWav.replace(/\.wav$/, ".pcm");
  fs.writeFileSync(pcm, Buffer.from(audioPart.data, "base64"));
  execFileSync(
    "ffmpeg",
    [
      "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", pcm,
      "-af", "silenceremove=start_periods=1:start_silence=0.06:start_threshold=-45dB,loudnorm=I=-15:TP=-1.5:LRA=9",
      "-ar", "48000", "-ac", "2", outWav,
    ],
    { stdio: "pipe" }
  );
  fs.unlinkSync(pcm);
  return getDurationSec(outWav);
}

async function ensureAfrobeatsBed(outMp3) {
  if (fs.existsSync(outMp3) && fs.statSync(outMp3).size > 50000) return outMp3;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/lyria-3-clip-preview:generateContent?key=${GEMINI_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: "Warm upbeat instrumental Afrobeats lo-fi groove with soft marimba, gentle shakers, and joyful bassline, no vocals, ideal background music for a diaspora lifestyle reel.",
              },
            ],
          },
        ],
        generationConfig: { responseModalities: ["AUDIO"] },
      }),
    }
  );
  const data = await res.json();
  const audioPart = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (audioPart?.inlineData?.data) {
    fs.writeFileSync(outMp3, Buffer.from(audioPart.inlineData.data, "base64"));
    return outMp3;
  }
  // Fallback: copy existing bed from brain scratch if available
  const scratchBed =
    "C:/Users/Nemo CLAW/.gemini/antigravity/brain/f55e1905-39e2-4b2e-b78d-92f93bcd75b3/scratch/video_work/lyria_afro_bed.mp3";
  if (fs.existsSync(scratchBed)) {
    fs.copyFileSync(scratchBed, outMp3);
    return outMp3;
  }
  throw new Error("Could not acquire Afrobeats music bed.");
}

async function main() {
  const opts = parseArgs();
  const cfg = VIBE_CONFIGS[opts.vibe] || VIBE_CONFIGS.funny;
  const stamp = new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 12);

  console.log(`🎬 Generating [${opts.vibe}] viral concept via Gemini 2.5 Flash...`);
  let concept = await generateViralConcept(opts.vibe, opts.topic);
  if (!opts.skipQa) {
    let copyQa = await auditCopyText({
      title: concept.title,
      topBadge: concept.topBadge,
      narration: concept.narration,
      captions: concept.captions,
      socialCaption: concept.socialCaption,
    });
    if (!copyQa.ok) {
      console.warn("⚠️ Initial viral concept failed Copy QA:", copyQa.issues, "— regenerating once...");
      concept = await generateViralConcept(opts.vibe, opts.topic);
      copyQa = await auditCopyText({
        title: concept.title,
        topBadge: concept.topBadge,
        narration: concept.narration,
        captions: concept.captions,
        socialCaption: concept.socialCaption,
      });
      if (!copyQa.ok) {
        console.error("🚫 Viral concept failed Copy QA twice:", copyQa.issues);
        process.exit(2);
      }
    }
    console.log("✅ Script & on-screen caption copy passed QA.");
  }

  const safeSlug = String(concept.slug || opts.vibe).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 28);
  const runDir = path.join(CACHE_DIR, `${stamp}-${safeSlug}`);
  fs.mkdirSync(runDir, { recursive: true });

  const musicMp3 = await ensureAfrobeatsBed(path.join(CACHE_DIR, "lyria_afro_bed.mp3"));
  const scrimPng = path.join(CACHE_DIR, "scrim_gradient_1080x1920.png");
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

  const wavPath = path.join(runDir, "voice.wav");
  const shouldClonePeter =
    (opts.usePeterVoice || opts.vibe === "funny" || opts.vibe === "informative") && hasPeterVoiceProfile();
  let speechDur = 0;
  for (let voiceTry = 1; voiceTry <= 2; voiceTry++) {
    const spokenText =
      voiceTry === 1
        ? concept.narration
        : String(concept.narration).replace(/diasporanearby\.com/gi, "Diaspora Nearby dot com").replace(/Diaspora Nearby/gi, "Diaspora, Nearby");
    if (shouldClonePeter) {
      try {
        console.log(`🎙️ Synthesizing Peter Swai's REAL cloned voice (attempt ${voiceTry})...`);
        speechDur = await synthesizeClonedTTS(spokenText, wavPath);
      } catch (vcErr) {
        console.warn("⚠️ Peter voice clone fallback to Gemini TTS:", vcErr.message.slice(0, 120));
        speechDur = await generateVoice(spokenText, cfg.voice, cfg.voiceStyle, wavPath);
      }
    } else {
      speechDur = await generateVoice(spokenText, cfg.voice, cfg.voiceStyle, wavPath);
    }
    if (opts.skipQa) break;
    const audioQa = await auditSingleClip(wavPath, concept.narration);
    if (audioQa.pass) {
      console.log(`✅ Voiceover passed Speech QA: "${audioQa.heardTranscript}"`);
      break;
    }
    console.warn(`⚠️ Voiceover failed Speech QA (attempt ${voiceTry}/2): ${audioQa.summary}`);
    if (voiceTry === 2) {
      console.error("🚫 Voiceover failed Speech QA after 2 attempts — aborting before render!");
      process.exit(2);
    }
  }
  console.log(`🎙️ Voiceover (${shouldClonePeter ? "Peter Real Clone" : cfg.voice}): ${speechDur.toFixed(2)}s`);

  const scenes = (concept.scenes || []).slice(0, 4);
  const fadeDur = 0.35;
  const totalDur = Math.max(15.0, speechDur + 0.9);
  const segTarget = (totalDur + (scenes.length - 1) * fadeDur) / scenes.length;
  const framesPerSeg = Math.ceil(segTarget * 30);

  const normClips = [];
  let wanSuccessCount = 0;

  for (let i = 0; i < scenes.length; i++) {
    const imgPath = path.join(runDir, `scene_${i + 1}.png`);
    const rawMp4 = path.join(runDir, `wan_${i + 1}.mp4`);
    const normOut = path.join(runDir, `norm_${i + 1}.mp4`);

    console.log(`🖼️ [${i + 1}/${scenes.length}] Rendering 9:16 keyframe...`);
    await generateImage916(scenes[i].imagePrompt, imgPath);

    let usedWan = false;
    if (i < opts.wanShots) {
      try {
        console.log(`🎥 [${i + 1}/${scenes.length}] Animating with Wan 2.2...`);
        usedWan = await animateWithWan22(imgPath, scenes[i].motionPrompt, rawMp4);
        if (usedWan) wanSuccessCount++;
      } catch (e) {
        console.warn(`⚠️ Wan 2.2 fallback on shot ${i + 1}:`, e.message.slice(0, 140));
      }
    }

    if (usedWan && fs.existsSync(rawMp4) && fs.statSync(rawMp4).size > 40000) {
      const cd = getDurationSec(rawMp4);
      const pts = Math.min(1.5, Math.max(0.85, segTarget / cd));
      execFileSync(
        "ffmpeg",
        [
          "-y", "-stream_loop", "-1", "-i", rawMp4,
          "-vf", `setpts=${pts.toFixed(4)}*PTS,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,unsharp=5:5:0.5:5:5:0.0,fps=30,format=yuv420p`,
          "-t", segTarget.toFixed(3), "-an",
          "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", normOut,
        ],
        { stdio: "pipe" }
      );
    } else {
      // ZERO STATIC IMAGES POLICY: fall back to our permanent 9:16 Veo 3.1 full-motion library first!
      const motionLibDir = path.join(ROOT, "scripts/video-studio/motion_library");
      const libClips = fs.existsSync(motionLibDir)
        ? fs.readdirSync(motionLibDir).filter((f) => f.endsWith(".mp4")).map((f) => path.join(motionLibDir, f))
        : [];
      if (libClips.length > 0) {
        const pickedMotion = libClips[(i + Math.floor(Date.now() / 1000)) % libClips.length];
        const cd = getDurationSec(pickedMotion);
        const pts = Math.min(1.4, Math.max(0.85, segTarget / cd));
        console.log(`🎬 [${i + 1}/${scenes.length}] Using real Veo 3.1 full-motion library clip (${path.basename(pickedMotion)}) — zero static images!`);
        execFileSync(
          "ffmpeg",
          [
            "-y", "-stream_loop", "-1", "-i", pickedMotion,
            "-vf", `setpts=${pts.toFixed(4)}*PTS,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,unsharp=5:5:0.4:5:5:0.0,fps=30,format=yuv420p`,
            "-t", segTarget.toFixed(3), "-an",
            "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", normOut,
          ],
          { stdio: "pipe" }
        );
      } else {
        const motion =
          i % 2 === 0
            ? `scale=1280:2276:force_original_aspect_ratio=increase,crop=1280:2276,zoompan=z='min(zoom+0.0012,1.16)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${framesPerSeg}:s=1080x1920:fps=30,format=yuv420p`
            : `scale=1280:2276:force_original_aspect_ratio=increase,crop=1280:2276,zoompan=z='if(lte(zoom,1.0),1.15,max(1.0,zoom-0.0010))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${framesPerSeg}:s=1080x1920:fps=30,format=yuv420p`;
        execFileSync(
          "ffmpeg",
          ["-y", "-loop", "1", "-i", imgPath, "-vf", motion, "-t", segTarget.toFixed(3), "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", normOut],
          { stdio: "pipe" }
        );
      }
    }
    normClips.push(normOut);
  }

  const assPath = path.join(runDir, "captions.ass");
  const topBadge = String(concept.topBadge || "FIND YOUR PEOPLE NEARBY").replace(/[{}]/g, "").toUpperCase();
  const captions = Array.isArray(concept.captions) && concept.captions.length ? concept.captions : [concept.title];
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
Style: Brand,Arial,36,&H00E5E7EB,&H00FFFFFF,&H00080C0A,&H60000000,-1,0,0,0,100,100,1,0,1,2,2,2,80,80,150,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.20,${fmtAssTime(totalDur - 0.1)},Hook,,0,0,0,,{\\fad(200,200)}${topBadge}
Dialogue: 0,0:00:00.20,${fmtAssTime(totalDur - 0.1)},Brand,,0,0,0,,{\\fad(200,200)}DIASPORA NEARBY  ·  diasporanearby.com
`;
  const slice = Math.min(speechDur, totalDur - 0.2) / captions.length;
  const events = captions.map((c, idx) => {
    const st = idx * slice;
    const en = idx === captions.length - 1 ? totalDur - 0.1 : (idx + 1) * slice - 0.04;
    return `Dialogue: 1,${fmtAssTime(st)},${fmtAssTime(en)},Caption,,0,0,0,,{\\fad(100,100)}${String(c).replace(/[{}]/g, "")}`;
  });
  fs.writeFileSync(assPath, header + events.join("\n") + "\n", "utf8");
  const assEscaped = assPath.replace(/\\/g, "/").replace(":", "\\:");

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
  filterParts.push(`[vchain][${sIdx}:v]overlay=0:0:shortest=1,ass='${assEscaped}',format=yuv420p[vout]`);
  filterParts.push(`[${vIdx}:a]apad=pad_dur=2,atrim=0:${totalDur.toFixed(3)},volume=1.15[voice]`);
  filterParts.push(`[${mIdx}:a]aloop=loop=-1:size=2e+09,atrim=0:${totalDur.toFixed(3)},volume=0.18,afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOut}:d=1.0[music]`);
  filterParts.push(`[voice][music]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`);

  const filename = `auto-${opts.vibe}-${stamp}-${safeSlug}.mp4`;
  const finalMp4 = path.join(REELS_DIR, filename);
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

  const publicUrl = `https://diasporanearby.com/video/reels/${filename}`;
  const meta = {
    filename,
    localPath: finalMp4,
    publicUrl,
    vibe: opts.vibe,
    title: concept.title,
    caption: concept.socialCaption,
    durationSec: Number(totalDur.toFixed(2)),
    wanMotionShots: wanSuccessCount,
  };
  fs.writeFileSync(path.join(runDir, "meta.json"), JSON.stringify(meta, null, 2));
  console.log(`\n🎉 MASTERED [${opts.vibe}] REEL: ${finalMp4} (${totalDur.toFixed(1)}s, Wan2.2 shots: ${wanSuccessCount}/${scenes.length})`);

  // MANDATORY PRE-PUBLISH FINAL REEL QA GATE (audio + 3 video frames for caption/text typos!)
  if (!opts.skipQa) {
    console.log("🔍 [MANDATORY QA GATE] Auditing final mastered Reel (speech + burned-in captions + frames)...");
    const finalQa = await auditSingleClip(finalMp4, concept.narration);
    console.log(`${finalQa.pass ? "✅ PASS" : "❌ FAIL"} [REEL QA] ${finalQa.summary}`);
    if (!finalQa.pass) {
      console.error("🚫 PUBLISH BLOCKED BY FINAL REEL QA GATE:", finalQa.audioIssues, finalQa.visualIssues);
      process.exit(2);
    }
  }

  if (opts.deploy || opts.enqueue || opts.publishNow) {
    console.log("🚀 Deploying landing hosting so MP4 is publicly reachable...");
    execFileSync("firebase", ["deploy", "--only", "hosting:landing", "--project", "diaspora-nearby-a3dac"], {
      cwd: ROOT,
      stdio: "inherit",
      shell: true,
    });
  }

  if (opts.enqueue) {
    const res = await fetch(ACTION_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({
        action: "enqueue_video",
        payload: {
          videoUrl: publicUrl,
          title: concept.title,
          caption: concept.socialCaption,
          vibe: opts.vibe,
          isShort: true,
          targets: ["facebook", "instagram", "youtube"],
          source: "auto_produce_viral_reel",
        },
      }),
    });
    console.log("📥 Enqueued into 3x/day Cloud Queue:", res.status, await res.text());
  }

  if (opts.publishNow) {
    const res = await fetch(ACTION_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Key": ADMIN_KEY },
      body: JSON.stringify({
        action: "publish_viral_video",
        payload: {
          videoUrl: publicUrl,
          title: concept.title,
          caption: concept.socialCaption,
          isShort: true,
          targets: ["facebook", "instagram", "youtube"],
        },
      }),
    });
    console.log("📡 Published live:", res.status, await res.text());
  }

  console.log("JSON_OUTPUT:" + JSON.stringify(meta));
}

main().catch((err) => {
  console.error("❌ Auto viral reel error:", err);
  process.exit(1);
});
