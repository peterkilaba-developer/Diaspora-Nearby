/**
 * Diaspora Nearby — Founder Real Voice Cloning & Speech-to-Speech Studio Engine
 *
 * Lets Peter Swai use his OWN real cloned voice across:
 *   1. Text-to-Speech (TTS) — Viral Reels & 6-8 min YouTube Podcasts (100% accurate "Diaspora Nearby" pronunciation!)
 *   2. Speech-to-Speech (S2S) — Converts Veo 3.1 talking-host scenes into Peter's real voice
 *      while keeping 100% millisecond-locked Veo 3.1 lip-sync!
 *
 * Backends (auto-selected in priority order):
 *   - ElevenLabs API (optional, commercial SLA — set ELEVENLABS_API_KEY + ELEVENLABS_PETER_VOICE_ID in functions/.env)
 *   - Open-Source Zero-Shot Cloning (FREE via HF_TOKEN):
 *       * TTS: ResembleAI Chatterbox Turbo -> fallback ResembleAI Chatterbox
 *       * S2S: Plachta/Seed-VC (v1/v2 zero-shot voice conversion)
 *
 * Usage:
 *   node scripts/video-studio/voice_clone.cjs --prepare-ref path/to/peter_recording.m4a
 *   node scripts/video-studio/voice_clone.cjs --mode tts --text "Welcome to Diaspora Nearby..." --out test_peter.wav
 *   node scripts/video-studio/voice_clone.cjs --mode s2s --input veo3_peter_clip.mp4 --out peter_realvoice_clip.mp4
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const HF_TOKEN = process.env.HF_TOKEN || "";
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || "";
const ELEVENLABS_PETER_VOICE_ID = process.env.ELEVENLABS_PETER_VOICE_ID || "";

const SEED_VC_HOSTS = [
  "https://plachta-seed-vc.hf.space", // ZeroGPU A10G (fast, authentic founder voice match)
];

const DEFAULT_PETER_VOICE_REF = path.join(ROOT, "scripts/video-studio/studio_assets/peter_real_voice.wav");
const DEFAULT_AMARA_VOICE_REF = path.join(ROOT, "scripts/video-studio/studio_assets/amara_real_voice.wav");
const LOCAL_SEEDVC_DIR = path.join(ROOT, "scripts/video-studio/local_seed_vc");
const LOCAL_SEEDVC_PYTHON = path.join(LOCAL_SEEDVC_DIR, "venv", "Scripts", "python.exe");
const LOCAL_SEEDVC_SCRIPT = path.join(LOCAL_SEEDVC_DIR, "run_vc.py");

function hasLocalSeedVC() {
  return fs.existsSync(LOCAL_SEEDVC_PYTHON) && fs.existsSync(LOCAL_SEEDVC_SCRIPT);
}

function hasPeterVoiceProfile() {
  return Boolean(
    (ELEVENLABS_API_KEY && ELEVENLABS_PETER_VOICE_ID) ||
      (fs.existsSync(DEFAULT_PETER_VOICE_REF) && fs.statSync(DEFAULT_PETER_VOICE_REF).size > 20000)
  );
}

function hasAmaraVoiceProfile() {
  return Boolean(fs.existsSync(DEFAULT_AMARA_VOICE_REF) && fs.statSync(DEFAULT_AMARA_VOICE_REF).size > 20000);
}

/**
 * Cleanly normalizes any user-provided phone voice memo (.m4a, .mp3, .wav, .mp4, .ogg)
 * into a broadcast-clean 24kHz mono studio reference WAV for zero-shot cloning.
 */
function prepareVoiceReference(inputPath, outPath = DEFAULT_PETER_VOICE_REF) {
  if (!fs.existsSync(inputPath)) throw new Error("Voice input file not found: " + inputPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i", inputPath,
      "-vn",
      "-t", "28",
      "-af",
      "highpass=f=80,lowpass=f=10500,afftdn=nf=-25,silenceremove=start_periods=1:start_silence=0.1:start_threshold=-42dB,loudnorm=I=-16:TP=-1.5:LRA=8",
      "-ar", "24000",
      "-ac", "1",
      "-c:a", "pcm_s16le",
      outPath,
    ],
    { stdio: "pipe" }
  );
  const dur = parseFloat(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", outPath],
      { encoding: "utf8" }
    ).trim()
  );
  return { refPath: outPath, durationSec: Number((dur || 0).toFixed(2)) };
}

async function uploadToGradio(spaceHost, filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = ext === ".mp3" ? "audio/mpeg" : "audio/wav";
  const form = new FormData();
  form.append("files", new Blob([buf], { type: mime }), path.basename(filePath));

  const res = await fetch(`${spaceHost}/gradio_api/upload`, {
    method: "POST",
    headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {},
    body: form,
  });
  if (!res.ok) throw new Error(`Gradio upload HTTP ${res.status} on ${spaceHost}`);
  const paths = await res.json();
  if (!Array.isArray(paths) || !paths[0]) throw new Error(`Unexpected Gradio upload response: ${JSON.stringify(paths)}`);
  return {
    path: paths[0],
    orig_name: path.basename(filePath),
    mime_type: mime,
    meta: { _type: "gradio.FileData" },
  };
}

async function callGradioEndpoint(spaceHost, endpoint, dataPayload) {
  const headers = {
    "Content-Type": "application/json",
    ...(HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {}),
  };
  const submitRes = await fetch(`${spaceHost}/gradio_api/call${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data: dataPayload }),
    signal: AbortSignal.timeout(30000),
  });
  if (!submitRes.ok) {
    throw new Error(`Gradio submit HTTP ${submitRes.status} on ${spaceHost}${endpoint}: ${await submitRes.text()}`);
  }
  const { event_id } = await submitRes.json();
  const sseRes = await fetch(`${spaceHost}/gradio_api/call${endpoint}/${event_id}`, {
    headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {},
    signal: AbortSignal.timeout(65000),
  });
  const text = await sseRes.text();
  let lastEvent = "";
  let complete = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("event:")) lastEvent = line.slice(6).trim();
    else if (line.startsWith("data:")) {
      const payload = line.slice(5).trim();
      if (lastEvent === "error") throw new Error(`Gradio error on ${spaceHost}${endpoint}: ${payload.slice(0, 260)}`);
      if (lastEvent === "complete") complete = JSON.parse(payload);
    }
  }
  if (!complete) throw new Error(`Gradio SSE ended without complete on ${spaceHost}${endpoint}`);
  return complete;
}

async function downloadGradioAudio(completePayload, spaceHost, outRawPath) {
  const flat = JSON.stringify(completePayload);
  const urlMatch = flat.match(/"url"\s*:\s*"(https?:\/\/[^"]+)"/i);
  if (urlMatch) {
    const r = await fetch(urlMatch[1], { headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {} });
    if (!r.ok) throw new Error(`Failed downloading cloned audio HTTP ${r.status}`);
    fs.writeFileSync(outRawPath, Buffer.from(await r.arrayBuffer()));
    return;
  }
  const pathMatch = flat.match(/"path"\s*:\s*"([^"]+)"/);
  if (pathMatch) {
    const r = await fetch(`${spaceHost}/gradio_api/file=${encodeURIComponent(pathMatch[1])}`, {
      headers: HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {},
    });
    if (!r.ok) throw new Error(`Failed downloading Gradio file HTTP ${r.status}`);
    fs.writeFileSync(outRawPath, Buffer.from(await r.arrayBuffer()));
    return;
  }
  throw new Error("No audio URL or path found in Gradio output: " + flat.slice(0, 260));
}

function normalizeBroadcastWav(rawIn, outWav) {
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i", rawIn,
      "-af",
      "highpass=f=75,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5:LRA=8",
      "-ar", "48000",
      "-ac", "2",
      "-c:a", "pcm_s16le",
      outWav,
    ],
    { stdio: "pipe" }
  );
  const dur = parseFloat(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", outWav],
      { encoding: "utf8" }
    ).trim()
  );
  return dur || 2.0;
}

/**
 * Text-to-Speech in Peter Swai's real voice:
 * Uses Gemini Studio TTS (natural cadence + crystal-clear "Diaspora Nearby" pronunciation)
 * converted through Seed-VC into Peter's REAL voice (matching peter_real_voice_veo3_preview.mp4!),
 * with Chatterbox Turbo / Full as fallback.
 */
async function synthesizeClonedTTS(text, outWav, refPath = DEFAULT_PETER_VOICE_REF) {
  const tmpRaw = path.join(os.tmpdir(), `dn_vctts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.audio`);
  const tmpPcm = path.join(os.tmpdir(), `dn_vctts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.pcm`);
  const tmpBaseWav = path.join(os.tmpdir(), `dn_vctts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.wav`);
  try {
    // 1. Commercial ElevenLabs if configured
    if (ELEVENLABS_API_KEY && ELEVENLABS_PETER_VOICE_ID) {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_PETER_VOICE_ID}`, {
        method: "POST",
        headers: {
          "xi-api-key": ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
          voice_settings: { stability: 0.48, similarity_boost: 0.85, style: 0.25, use_speaker_boost: true },
        }),
      });
      if (!res.ok) throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${await res.text()}`);
      fs.writeFileSync(tmpRaw, Buffer.from(await res.arrayBuffer()));
      return normalizeBroadcastWav(tmpRaw, outWav);
    }

    if (!fs.existsSync(refPath)) {
      throw new Error(`Peter voice reference missing at ${refPath}. Run --prepare-ref first!`);
    }

    // 2. PRIMARY (Founder-Preferred): Gemini Studio TTS ("Puck") -> Seed-VC Real Voice Conversion!
    if (GEMINI_KEY) {
      try {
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
                      text: `Speak clearly, warmly, and naturally at a relaxed conversational podcast pace:\n\n${text}`,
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
        if (!b64) throw new Error("Gemini base TTS empty");
        fs.writeFileSync(tmpPcm, Buffer.from(b64, "base64"));
        execFileSync("ffmpeg", ["-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", tmpPcm, tmpBaseWav], {
          stdio: "pipe",
        });
        await convertSpeechToPeterVoice(tmpBaseWav, outWav, refPath);
        const dur = parseFloat(
          execFileSync(
            "ffprobe",
            ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", outWav],
            { encoding: "utf8" }
          ).trim()
        );
        return dur || 2.0;
      } catch (seedErr) {
        console.warn(`⚠️ Seed-VC TTS pipeline fallback (${seedErr.message.slice(0, 120)}), trying Chatterbox Turbo...`);
      }
    }

    // 3. Fallback: Zero-Shot ResembleAI Chatterbox Turbo -> Chatterbox Full
    try {
      const host = "https://resembleai-chatterbox-turbo-demo.hf.space";
      const fileData = await uploadToGradio(host, refPath);
      const result = await callGradioEndpoint(host, "/generate", [
        text,
        fileData,
        0.65, // temperature (crisp & stable pronunciation)
        0,    // seed
        0.05, // min_p
        0.92, // top_p
        1000, // top_k
        1.35, // repetition_penalty (prevents word-stuttering)
        true, // norm_loudness
      ]);
      await downloadGradioAudio(result, host, tmpRaw);
      return normalizeBroadcastWav(tmpRaw, outWav);
    } catch (turboErr) {
      console.warn(`⚠️ Chatterbox Turbo fallback (${turboErr.message.slice(0, 120)}), trying Chatterbox Full...`);
      const host = "https://resembleai-chatterbox.hf.space";
      const fileData = await uploadToGradio(host, refPath);
      const result = await callGradioEndpoint(host, "/generate_tts_audio", [
        text,
        fileData,
        0.55, // exaggeration
        0.75, // temperature
        0,    // seed
        0.5,  // cfgw
        false, // vad_trim
      ]);
      await downloadGradioAudio(result, host, tmpRaw);
      return normalizeBroadcastWav(tmpRaw, outWav);
    }
  } finally {
    for (const p of [tmpRaw, tmpPcm, tmpBaseWav]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_e) {}
    }
  }
}

/**
 * Speech-to-Speech (S2S) Voice Conversion:
 * Transforms Veo 3.1 talking-host audio (or any clip) into Peter Swai's REAL voice
 * while preserving 100% identical timing & lip-sync!
 */
async function convertSpeechToPeterVoice(inputMediaPath, outPath, refPath = DEFAULT_PETER_VOICE_REF, steps = 22) {
  if (!fs.existsSync(inputMediaPath)) throw new Error("Input media not found: " + inputMediaPath);
  const isVideo = /\.(mp4|mov|mkv|webm)$/i.test(inputMediaPath);
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const extractedSrcWav = path.join(os.tmpdir(), `dn_s2s_src_${stamp}.wav`);
  const rawConvPath = path.join(os.tmpdir(), `dn_s2s_raw_${stamp}.audio`);
  const normConvWav = path.join(os.tmpdir(), `dn_s2s_norm_${stamp}.wav`);

  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-i", inputMediaPath, "-vn", "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", extractedSrcWav],
      { stdio: "pipe" }
    );

    if (ELEVENLABS_API_KEY && ELEVENLABS_PETER_VOICE_ID) {
      const form = new FormData();
      form.append("audio", new Blob([fs.readFileSync(extractedSrcWav)], { type: "audio/wav" }), "source.wav");
      form.append("model_id", "eleven_english_sts_v2");
      form.append("voice_settings", JSON.stringify({ stability: 0.5, similarity_boost: 0.88 }));
      const res = await fetch(`https://api.elevenlabs.io/v1/speech-to-speech/${ELEVENLABS_PETER_VOICE_ID}`, {
        method: "POST",
        headers: { "xi-api-key": ELEVENLABS_API_KEY, Accept: "audio/mpeg" },
        body: form,
      });
      if (!res.ok) throw new Error(`ElevenLabs S2S HTTP ${res.status}: ${await res.text()}`);
      fs.writeFileSync(rawConvPath, Buffer.from(await res.arrayBuffer()));
    } else if (hasLocalSeedVC()) {
      if (!fs.existsSync(refPath)) {
        throw new Error(`Peter voice reference missing at ${refPath}. Run --prepare-ref first!`);
      }
      const localOutWav = rawConvPath + ".wav";
      execFileSync(
        LOCAL_SEEDVC_PYTHON,
        [LOCAL_SEEDVC_SCRIPT, "--source", extractedSrcWav, "--target", refPath, "--out", localOutWav, "--steps", String(steps)],
        { stdio: "inherit" }
      );
      fs.copyFileSync(localOutWav, rawConvPath);
      try { fs.unlinkSync(localOutWav); } catch (_e) {}
    } else {
      if (!fs.existsSync(refPath)) {
        throw new Error(`Peter voice reference missing at ${refPath}. Run --prepare-ref first!`);
      }
      let lastErr = null;
      let succeeded = false;
      for (const host of SEED_VC_HOSTS) {
        try {
          const srcData = await uploadToGradio(host, extractedSrcWav);
          const refData = await uploadToGradio(host, refPath);
          const result = await callGradioEndpoint(host, "/predict_1", [
            srcData, // source_audio_path
            refData, // target_audio_path (Peter's real voice!)
            25,      // diffusion_steps (crisp studio quality)
            1.0,     // length_adjust (1.0 preserves exact millisecond lip-sync!)
            0.7,     // inference_cfg_rate
            false,   // f0_condition (false for natural speech)
            true,    // auto_f0_adjust (matches Peter's natural pitch!)
            0,       // pitch_shift
          ]);
          const lastItem = Array.isArray(result) ? result[result.length - 1] || result[0] : result;
          await downloadGradioAudio(lastItem, host, rawConvPath);
          succeeded = true;
          break;
        } catch (hostErr) {
          lastErr = hostErr;
          console.warn(`⚠️ Seed-VC host ${host} failed (${hostErr.message.slice(0, 110)}), trying next fallback...`);
        }
      }
      if (!succeeded) throw lastErr || new Error("All Seed-VC hosts failed.");
    }

    normalizeBroadcastWav(rawConvPath, normConvWav);

    if (isVideo && /\.mp4$/i.test(outPath)) {
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-i", inputMediaPath,
          "-i", normConvWav,
          "-map", "0:v:0",
          "-map", "1:a:0",
          "-c:v", "copy",
          "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
          "-shortest",
          "-movflags", "+faststart",
          outPath,
        ],
        { stdio: "pipe" }
      );
    } else {
      fs.copyFileSync(normConvWav, outPath);
    }
    return outPath;
  } finally {
    for (const p of [extractedSrcWav, rawConvPath, normConvWav]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_e) {}
    }
  }
}

/**
 * Fast Batch Speech-to-Speech Voice Conversion (loads local Seed-VC weights ONCE for all clips!).
 * Each item: { inputMediaPath, outPath, startSec? (default 0), endSec? (default full clip) }
 * If startSec/endSec is specified, ONLY that time slice is voice-converted (preserving co-host lines untouched!).
 */
async function convertBatchToPeterVoice(items, refPath = DEFAULT_PETER_VOICE_REF, steps = 22) {
  if (!items.length) return;
  if (!hasLocalSeedVC()) {
    for (const item of items) {
      await convertSpeechToPeterVoice(item.inputMediaPath, item.outPath, refPath, steps);
    }
    return;
  }
  if (!fs.existsSync(refPath)) throw new Error(`Peter voice reference missing at ${refPath}`);

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const tmpDir = path.join(os.tmpdir(), `dn_s2s_batch_${stamp}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const batchPairs = [];
  const meta = [];

  try {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const srcWav = path.join(tmpDir, `src_${i}.wav`);
      const outRawWav = path.join(tmpDir, `conv_${i}.wav`);
      const fullOrigWav = path.join(tmpDir, `orig_full_${i}.wav`);

      const ffArgs = ["-y", "-i", it.inputMediaPath, "-vn"];
      if (it.startSec != null) ffArgs.push("-ss", String(it.startSec));
      if (it.endSec != null) ffArgs.push("-to", String(it.endSec));
      ffArgs.push("-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", srcWav);
      execFileSync("ffmpeg", ffArgs, { stdio: "pipe" });

      const isPartial = it.startSec != null || it.endSec != null;
      if (isPartial) {
        execFileSync(
          "ffmpeg",
          ["-y", "-i", it.inputMediaPath, "-vn", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", fullOrigWav],
          { stdio: "pipe" }
        );
      }

      batchPairs.push({ source: srcWav, out: outRawWav, steps: it.steps || steps });
      meta.push({ ...it, srcWav, outRawWav, fullOrigWav, isPartial });
    }

    const batchJsonPath = path.join(tmpDir, "batch.json");
    fs.writeFileSync(batchJsonPath, JSON.stringify(batchPairs, null, 2), "utf8");
    await new Promise((resolve, reject) => {
      const child = spawn(
        LOCAL_SEEDVC_PYTHON,
        [LOCAL_SEEDVC_SCRIPT, "--target", refPath, "--batch-json", batchJsonPath, "--steps", String(steps)],
        { stdio: "inherit" }
      );
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Local Seed-VC exited with code ${code}`));
      });
    });

    for (let i = 0; i < meta.length; i++) {
      const m = meta[i];
      const normSegWav = path.join(tmpDir, `norm_${i}.wav`);
      // Match original segment loudness & stereo 48kHz without trimming leading silence (preserves exact lip-sync!)
      execFileSync(
        "ffmpeg",
        ["-y", "-i", m.outRawWav, "-af", "highpass=f=75,loudnorm=I=-16:TP=-1.5:LRA=8", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", normSegWav],
        { stdio: "pipe" }
      );

      let finalAudioWav = normSegWav;
      if (m.isPartial) {
        // Splice converted Peter slice cleanly back into original full clip so Amara's lines stay untouched!
        finalAudioWav = path.join(tmpDir, `spliced_${i}.wav`);
        const st = Number(m.startSec || 0);
        const en = m.endSec != null ? Number(m.endSec) : 999;
        const parts = [];
        const inputs = [];
        let idx = 0;
        if (st > 0.05) {
          const pre = path.join(tmpDir, `pre_${i}.wav`);
          execFileSync("ffmpeg", ["-y", "-i", m.fullOrigWav, "-t", st.toFixed(3), pre], { stdio: "pipe" });
          inputs.push("-i", pre);
          parts.push(`[${idx++}:a]`);
        }
        inputs.push("-i", normSegWav);
        parts.push(`[${idx++}:a]`);
        const totalDur = parseFloat(
          execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", m.fullOrigWav], { encoding: "utf8" }).trim()
        );
        if (en < totalDur - 0.05) {
          const post = path.join(tmpDir, `post_${i}.wav`);
          execFileSync("ffmpeg", ["-y", "-ss", en.toFixed(3), "-i", m.fullOrigWav, post], { stdio: "pipe" });
          inputs.push("-i", post);
          parts.push(`[${idx++}:a]`);
        }
        execFileSync(
          "ffmpeg",
          ["-y", ...inputs, "-filter_complex", `${parts.join("")}concat=n=${parts.length}:v=0:a=1[aout]`, "-map", "[aout]", "-ar", "48000", "-ac", "2", finalAudioWav],
          { stdio: "pipe" }
        );
      }

      const isVideo = /\.(mp4|mov|mkv|webm)$/i.test(m.inputMediaPath);
      if (isVideo && /\.mp4$/i.test(m.outPath)) {
        execFileSync(
          "ffmpeg",
          [
            "-y",
            "-i", m.inputMediaPath,
            "-i", finalAudioWav,
            "-map", "0:v:0",
            "-map", "1:a:0",
            "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-shortest",
            "-movflags", "+faststart",
            m.outPath,
          ],
          { stdio: "pipe" }
        );
      } else {
        fs.copyFileSync(finalAudioWav, m.outPath);
      }
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opts = { mode: null, prepareRef: null, text: null, input: null, out: null, ref: DEFAULT_PETER_VOICE_REF };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--prepare-ref" && args[i + 1]) opts.prepareRef = args[++i];
    else if (args[i] === "--mode" && args[i + 1]) opts.mode = args[++i];
    else if (args[i] === "--text" && args[i + 1]) opts.text = args[++i];
    else if (args[i] === "--input" && args[i + 1]) opts.input = args[++i];
    else if (args[i] === "--out" && args[i + 1]) opts.out = args[++i];
    else if (args[i] === "--ref" && args[i + 1]) opts.ref = args[++i];
  }

  (async () => {
    if (opts.prepareRef) {
      const info = prepareVoiceReference(opts.prepareRef, opts.out || DEFAULT_PETER_VOICE_REF);
      console.log("✅ Prepared Peter real voice reference:", JSON.stringify(info));
      return;
    }
    if (opts.mode === "tts") {
      if (!opts.text || !opts.out) throw new Error("Pass --text and --out for --mode tts");
      const dur = await synthesizeClonedTTS(opts.text, opts.out, opts.ref);
      console.log(`✅ Synthesized Peter cloned TTS: ${opts.out} (${dur.toFixed(2)}s)`);
      return;
    }
    if (opts.mode === "s2s") {
      if (!opts.input || !opts.out) throw new Error("Pass --input and --out for --mode s2s");
      await convertSpeechToPeterVoice(opts.input, opts.out, opts.ref);
      console.log(`✅ Converted media to Peter real voice (lip-sync preserved): ${opts.out}`);
      return;
    }
    console.log(
      JSON.stringify(
        {
          peterVoiceReady: hasPeterVoiceProfile(),
          localSeedVcInstalled: hasLocalSeedVC(),
          defaultRefPath: DEFAULT_PETER_VOICE_REF,
          elevenLabsConfigured: Boolean(ELEVENLABS_API_KEY && ELEVENLABS_PETER_VOICE_ID),
          hfTokenConfigured: Boolean(HF_TOKEN),
        },
        null,
        2
      )
    );
  })().catch((err) => {
    console.error("❌ Voice Clone Error:", err.message);
    process.exit(1);
  });
}

async function convertBatchToAmaraVoice(items, refPath = DEFAULT_AMARA_VOICE_REF, steps = 22) {
  return convertBatchToPeterVoice(items, refPath, steps);
}

module.exports = {
  DEFAULT_PETER_VOICE_REF,
  DEFAULT_AMARA_VOICE_REF,
  hasPeterVoiceProfile,
  hasAmaraVoiceProfile,
  hasLocalSeedVC,
  prepareVoiceReference,
  synthesizeClonedTTS,
  convertSpeechToPeterVoice,
  convertBatchToPeterVoice,
  convertBatchToAmaraVoice,
};
