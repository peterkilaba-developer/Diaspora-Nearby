/**
 * Diaspora Nearby — Self-Healing End-to-End Veo 3.1 Podcast Episode Orchestrator
 *
 * Implements a 4-stage self-healing pipeline for Look #5 multi-camera episodes (Ep. 3+):
 *   1. --validate <script.json>
 *        Pre-generation guardrail linter: zero forbidden prop tokens (glasses/headphones),
 *        exact Start Frame lock, dialogue word-count pacing, canonical copy QA.
 *   2. --audit-raw <script.json> --clips-dir <dir>
 *        Dense 6-frame (+ wide dual-host face-zoom) visual & speech QA across all raw clips,
 *        building 6-frame visual proof contact sheets and an exact `reshootScenes` heal list.
 *   3. --voice-lock-and-heal <script.json> --clips-dir <dir>
 *        Batch local Seed-VC (Peter + Amara, default 22 steps) + automatic self-healing retry
 *        loop (28 -> 32 steps) for any clip with slurred/mispronounced audio.
 *   4. --master-and-qa <script.json> --clips-dir <dir>
 *        Zero-drift sample-exact integer CFR 30/1 mastering, ffprobe PTS-gap & A/V parity gate,
 *        custom 1280x720 thumbnail, 3 exact scene-boundary 9:16 CFR Shorts, and complete
 *        chapter-by-chapter + Shorts post-master QA (stops cleanly before posting unless --bank).
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { auditSingleClip, auditCopyText, lintVeoPrompt } = require("./audit_media_qa.cjs");
const {
  DEFAULT_PETER_VOICE_REF,
  DEFAULT_AMARA_VOICE_REF,
  hasPeterVoiceProfile,
  hasAmaraVoiceProfile,
  convertBatchToPeterVoice,
  convertBatchToAmaraVoice,
  convertSpeechToPeterVoice,
} = require("./voice_clone.cjs");

const ROOT = path.resolve(__dirname, "../..");
const PODCAST_OUT_DIR = path.join(ROOT, "scripts/video-studio/podcasts");
const REELS_DIR = path.join(ROOT, "landing/video/reels");
const WORK_ROOT = path.join(ROOT, "scripts/video-studio/.podcast_work/veo3_live");
const WIN_FONT = "C\\:/Windows/Fonts/arial.ttf";

fs.mkdirSync(PODCAST_OUT_DIR, { recursive: true });
fs.mkdirSync(REELS_DIR, { recursive: true });
fs.mkdirSync(WORK_ROOT, { recursive: true });

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {
    mode: null,
    scriptPath: null,
    clipsDir: null,
    onlyScenes: null,
    forceVc: false,
    bank: false,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--validate") { out.mode = "validate"; out.scriptPath = args[++i]; }
    else if (a === "--audit-raw") { out.mode = "audit-raw"; out.scriptPath = args[++i]; }
    else if (a === "--voice-lock-and-heal") { out.mode = "voice-lock-and-heal"; out.scriptPath = args[++i]; }
    else if (a === "--master-and-qa") { out.mode = "master-and-qa"; out.scriptPath = args[++i]; }
    else if (a === "--clips-dir") { out.clipsDir = args[++i]; }
    else if (a === "--only-scenes") { out.onlyScenes = new Set(args[++i].split(",").map((s) => s.trim().toUpperCase())); }
    else if (a === "--force-vc") { out.forceVc = true; }
    else if (a === "--bank") { out.bank = true; }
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
  return null;
}

function fmtMMSS(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function sceneClipPath(clipsDir, scene) {
  const id = scene.id || `S${String(scene.sceneNum).padStart(2, "0")}`;
  const candidates = [
    path.join(clipsDir, `${id}.mp4`),
    path.join(clipsDir, `${id.toLowerCase()}.mp4`),
    path.join(clipsDir, `scene_${String(scene.sceneNum).padStart(2, "0")}.mp4`),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function buildContactSheets(scenes, clipPaths, outDir, prefix) {
  fs.mkdirSync(outDir, { recursive: true });
  const ts = [0.4, 1.8, 3.3, 4.8, 6.2, 7.6];
  const half = Math.ceil(scenes.length / 2);
  const groups = [
    { name: `${prefix}_S01_S${String(half).padStart(2, "0")}.png`, start: 0, end: half },
    { name: `${prefix}_S${String(half + 1).padStart(2, "0")}_S${String(scenes.length).padStart(2, "0")}.png`, start: half, end: scenes.length },
  ];
  const saved = [];
  const tmpDir = path.join(outDir, "_tmp_tiles");
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    for (const g of groups) {
      const rows = [];
      for (let i = g.start; i < g.end; i++) {
        const sc = scenes[i];
        const cp = clipPaths[i];
        if (!fs.existsSync(cp)) continue;
        const dur = getDuration(cp);
        const maxT = Math.max(0.4, dur - 0.15);
        const tiles = [];
        for (let tIdx = 0; tIdx < ts.length; tIdx++) {
          const t = Math.min(ts[tIdx], maxT);
          const tileOut = path.join(tmpDir, `${sc.id}_f${tIdx}.jpg`);
          execFileSync(
            "ffmpeg",
            [
              "-y", "-ss", t.toFixed(2), "-i", cp, "-frames:v", "1",
              "-vf", `scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,drawtext=fontfile='${WIN_FONT}':text='${sc.id} ${t.toFixed(1)}s':x=6:y=6:fontsize=17:fontcolor=yellow:box=1:boxcolor=black@0.7`,
              "-q:v", "4", tileOut,
            ],
            { stdio: "pipe" }
          );
          tiles.push(tileOut);
        }
        const rowOut = path.join(tmpDir, `row_${sc.id}.jpg`);
        execFileSync(
          "ffmpeg",
          ["-y", ...tiles.flatMap((x) => ["-i", x]), "-filter_complex", `hstack=inputs=${tiles.length}`, rowOut],
          { stdio: "pipe" }
        );
        rows.push(rowOut);
      }
      if (rows.length === 1) {
        const sheetPath = path.join(outDir, g.name);
        execFileSync("ffmpeg", ["-y", "-i", rows[0], sheetPath], { stdio: "pipe" });
        saved.push(sheetPath);
      } else if (rows.length > 1) {
        const sheetPath = path.join(outDir, g.name);
        execFileSync(
          "ffmpeg",
          ["-y", ...rows.flatMap((x) => ["-i", x]), "-filter_complex", `vstack=inputs=${rows.length}`, sheetPath],
          { stdio: "pipe" }
        );
        saved.push(sheetPath);
      }
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_e) {}
  }
  return saved;
}

async function runValidate(script) {
  console.log(`\n🛡️ [STAGE 1: PRE-GENERATION LINT & COPY QA] Episode ${script.episode}: ${script.title}`);
  const lintErrors = [];
  for (const sc of script.scenes) {
    const res = lintVeoPrompt(sc);
    if (!res.ok) {
      lintErrors.push(`${sc.id}: ${res.issues.join("; ")}`);
    }
  }
  const copyQa = await auditCopyText({
    title: script.title,
    subtitle: "Discover and Connect with people from your home country nearby and across the world",
    chapters: (script.chapters || []).map((c) => c.label),
    shortTitles: (script.shortSpecs || []).map((s) => `${s.title} | ${s.captionHook || ""}`),
    allDialogue: script.scenes.map((s) => `${s.id}(${s.speaker}): ${s.dialogue}`).join("\n"),
  });
  if (!copyQa.ok) {
    for (const iss of copyQa.issues) lintErrors.push(`COPY_QA: ${iss}`);
  }

  if (lintErrors.length) {
    console.error("❌ PRE-GENERATION VALIDATION FAILED:\n - " + lintErrors.join("\n - "));
    process.exit(2);
  }
  console.log(`✅ VALIDATION PASSED: ${script.scenes.length} scenes clean (0 forbidden prop words, exact Start Frames, 100% clean copy).`);
}

async function runAuditRaw(script, clipsDir, onlyScenes) {
  const qaDir = path.join(clipsDir, "qa");
  fs.mkdirSync(qaDir, { recursive: true });
  const allPaths = script.scenes.map((s) => sceneClipPath(clipsDir, s));
  const missing = script.scenes
    .filter((s, idx) => (!onlyScenes || onlyScenes.has(s.id.toUpperCase())) && !fs.existsSync(allPaths[idx]))
    .map((s) => s.id);
  if (missing.length) {
    console.error(`❌ Missing raw clips in ${clipsDir}: ${missing.join(", ")}`);
    process.exit(2);
  }

  console.log(`\n🔍 [STAGE 2: 6-FRAME + FACE-ZOOM RAW AUDIT] Auditing ${onlyScenes ? onlyScenes.size : script.scenes.length} clips...`);
  const results = [];
  const toAudit = script.scenes
    .map((sc, idx) => ({ sc, idx, path: allPaths[idx] }))
    .filter((item) => !onlyScenes || onlyScenes.has(item.sc.id.toUpperCase()));

  // Run in parallel batches of 3 to stay fast & well within Gemini rate limits
  for (let i = 0; i < toAudit.length; i += 3) {
    const batch = toAudit.slice(i, i + 3);
    const batchRes = await Promise.all(
      batch.map(async (item) => {
        const r = await auditSingleClip(item.path, item.sc.dialogue, {
          expectedHost: item.sc.host,
          expectedSpeaker: item.sc.speaker,
        });
        const icon = r.pass ? "✅ PASS" : `❌ FAIL [${r.recommendedAction}]`;
        console.log(`${icon} ${item.sc.id} (${item.sc.host}/${item.sc.speaker}) — ${r.summary}`);
        if (!r.pass) {
          console.log(`   Heard: "${r.heardTranscript}"`);
          console.log(`   Glasses=${r.glassesDetected} | HeadHP=${r.headphonesOnHeadDetected} | HostOK=${r.hostIdentityOk} | Visual=${JSON.stringify(r.visualIssues)} | Audio=${JSON.stringify(r.audioIssues)}`);
        }
        return { id: item.sc.id, sceneNum: item.sc.sceneNum, ...r };
      })
    );
    results.push(...batchRes);
  }

  // Merge with previous report if --only-scenes was used (incremental self-healing!)
  const reportPath = path.join(qaDir, "raw_audit_report.json");
  let merged = results;
  if (onlyScenes && fs.existsSync(reportPath)) {
    const prev = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    const byId = new Map((prev.results || []).map((r) => [r.id, r]));
    for (const r of results) byId.set(r.id, r);
    merged = script.scenes.map((s) => byId.get(s.id)).filter(Boolean);
  }

  const sheets = buildContactSheets(script.scenes, allPaths, qaDir, `ep${script.episode}_raw_6f`);
  const failed = merged.filter((r) => !r.pass);
  const report = {
    ok: failed.length === 0,
    total: merged.length,
    failedCount: failed.length,
    reshootScenes: failed.map((r) => ({
      id: r.id,
      sceneNum: r.sceneNum,
      recommendedAction: r.recommendedAction,
      glassesDetected: r.glassesDetected,
      headphonesOnHeadDetected: r.headphonesOnHeadDetected,
      hostIdentityOk: r.hostIdentityOk,
      visualIssues: r.visualIssues,
      audioIssues: r.audioIssues,
      summary: r.summary,
    })),
    contactSheets: sheets,
    results: merged,
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`\n📋 Contact sheets: ${sheets.join(", ")}`);
  console.log(`📋 Report saved: ${reportPath}`);
  if (!report.ok) {
    console.log("RESHOOT_SCENES:" + JSON.stringify(report.reshootScenes, null, 2));
    process.exit(2);
  }
  console.log(`✅ [STAGE 2 PASSED] All ${merged.length}/${merged.length} raw clips passed 6-frame visual & speech continuity!`);
}

async function runVoiceLockAndHeal(script, clipsDir, forceVc) {
  const epWork = path.join(WORK_ROOT, `ep_${script.episode}`);
  fs.mkdirSync(epWork, { recursive: true });
  if (!hasPeterVoiceProfile() || !hasAmaraVoiceProfile()) {
    throw new Error("Missing Peter or Amara local voice reference WAV in studio_assets/");
  }

  console.log(`\n🎙️ [STAGE 3: SEED-VC VOICE LOCK + AUTO-HEALING AUDIO QA] Episode ${script.episode}`);
  const peterBatch = [];
  const amaraBatch = [];
  const vcMap = new Map();

  for (const sc of script.scenes) {
    const rawPath = sceneClipPath(clipsDir, sc);
    if (!fs.existsSync(rawPath)) throw new Error(`Missing raw scene ${sc.id}: ${rawPath}`);
    const mode = sc.voiceConvert || sc.speaker;
    if (mode === "none") {
      vcMap.set(sc.id, rawPath);
      continue;
    }
    const outPath = path.join(epWork, `${mode}_s2s_${sc.id}.mp4`);
    vcMap.set(sc.id, outPath);
    const rawMtime = fs.statSync(rawPath).mtimeMs;
    const isFresh = !forceVc && fs.existsSync(outPath) && fs.statSync(outPath).size > 100000 && fs.statSync(outPath).mtimeMs >= rawMtime;
    if (isFresh) {
      console.log(`   ♻️ Reusing fresh voice-locked ${sc.id} -> ${path.basename(outPath)}`);
      continue;
    }
    const hasBrand = /\bdiaspora\s+nearby\b|diasporanearby\.com/i.test(sc.dialogue || "");
    const item = {
      id: sc.id,
      sceneNum: sc.sceneNum,
      inputMediaPath: rawPath,
      outPath,
      startSec: sc.voiceStartSec ?? null,
      endSec: sc.voiceEndSec ?? null,
      steps: hasBrand ? 22 : 14,
    };
    if (mode === "peter") peterBatch.push(item);
    else if (mode === "amara") amaraBatch.push(item);
  }

  const vcJobs = [];
  if (peterBatch.length) {
    console.log(`🎙️ [Parallel Worker 1] Seed-VC (14std/22brand steps) for ${peterBatch.length} Peter scenes: ${peterBatch.map((x) => `${x.id}(${x.steps})`).join(", ")}`);
    vcJobs.push(convertBatchToPeterVoice(peterBatch, DEFAULT_PETER_VOICE_REF, 14));
  }
  if (amaraBatch.length) {
    console.log(`🎙️ [Parallel Worker 2] Seed-VC (14std/22brand steps) for ${amaraBatch.length} Amara scenes: ${amaraBatch.map((x) => `${x.id}(${x.steps})`).join(", ")}`);
    vcJobs.push(convertBatchToAmaraVoice(amaraBatch, DEFAULT_AMARA_VOICE_REF, 14));
  }
  if (vcJobs.length) await Promise.all(vcJobs);

  // Audit EVERY voice-locked clip & auto-heal any audio/brand distortion by stepping up diffusion steps (28 -> 32)!
  const healLog = [];
  const unhealed = [];

  for (let i = 0; i < script.scenes.length; i += 3) {
    const batch = script.scenes.slice(i, i + 3);
    await Promise.all(
      batch.map(async (sc) => {
        const vcPath = vcMap.get(sc.id);
        let qa = await auditSingleClip(vcPath, sc.dialogue, {
          expectedHost: sc.host,
          expectedSpeaker: sc.speaker,
        });
        if (qa.pass) {
          console.log(`✅ [VC QA PASS] ${sc.id} (${sc.speaker}) — ${qa.summary}`);
          return;
        }
        if (qa.recommendedAction === "reshoot_video") {
          console.error(`❌ [VISUAL DEFECT IN ${sc.id}] Cannot voice-heal visual defect: ${qa.summary}`);
          unhealed.push({ id: sc.id, action: "reshoot_video", summary: qa.summary, visualIssues: qa.visualIssues });
          return;
        }
        // Self-healing Seed-VC retry ladder: 28 steps -> 32 steps
        const rawPath = sceneClipPath(clipsDir, sc);
        const refPath = (sc.voiceConvert || sc.speaker) === "amara" ? DEFAULT_AMARA_VOICE_REF : DEFAULT_PETER_VOICE_REF;
        let healed = false;
        for (const retrySteps of [28, 32]) {
          console.log(`🩹 [AUTO-HEALING ${sc.id}] Retrying Seed-VC at ${retrySteps} steps (prev issue: ${qa.summary})...`);
          if (sc.voiceStartSec != null || sc.voiceEndSec != null) {
            await convertBatchToPeterVoice(
              [{ inputMediaPath: rawPath, outPath: vcPath, startSec: sc.voiceStartSec, endSec: sc.voiceEndSec }],
              refPath,
              retrySteps
            );
          } else {
            await convertSpeechToPeterVoice(rawPath, vcPath, refPath, retrySteps);
          }
          qa = await auditSingleClip(vcPath, sc.dialogue, {
            expectedHost: sc.host,
            expectedSpeaker: sc.speaker,
          });
          if (qa.pass) {
            console.log(`✅ [SELF-HEALED ${sc.id} @ ${retrySteps} steps] ${qa.summary}`);
            healLog.push({ id: sc.id, healedAtSteps: retrySteps, summary: qa.summary });
            healed = true;
            break;
          }
        }
        if (!healed) {
          console.error(`❌ [UNHEALED ${sc.id}] Still failing after 32 steps -> needs video reshoot: ${qa.summary}`);
          unhealed.push({ id: sc.id, action: "reshoot_video", summary: qa.summary, audioIssues: qa.audioIssues });
        }
      })
    );
  }

  const vcReportPath = path.join(epWork, "voice_lock_report.json");
  fs.writeFileSync(vcReportPath, JSON.stringify({ ok: unhealed.length === 0, healLog, unhealed }, null, 2), "utf8");
  if (unhealed.length) {
    console.error("🚫 STAGE 3 BLOCKED — Unhealed scenes requiring reshoot:", JSON.stringify(unhealed, null, 2));
    process.exit(2);
  }
  console.log(`✅ [STAGE 3 PASSED] All ${script.scenes.length}/${script.scenes.length} voice-locked clips verified clean (auto-healed: ${healLog.length}).`);
}

function probeMasterSync(mp4Path) {
  const raw = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", mp4Path],
    { encoding: "utf8" }
  );
  const info = JSON.parse(raw);
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  const vDur = parseFloat(v.duration);
  const aDur = parseFloat(a.duration);
  const diffMs = Math.abs(vDur - aDur) * 1000;

  // Verify 0 video PTS gaps (every frame delta == 1/30s = 512 ticks at 15360 tbn)
  const vPtsRaw = execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "csv=p=0", mp4Path],
    { encoding: "utf8" }
  ).trim().split(/\r?\n/).map(Number);
  let vGaps = 0;
  for (let i = 1; i < vPtsRaw.length; i++) {
    if (Math.abs((vPtsRaw[i] - vPtsRaw[i - 1]) - 1 / 30) > 0.005) vGaps++;
  }

  return {
    vDur: Number(vDur.toFixed(6)),
    aDur: Number(aDur.toFixed(6)),
    diffMs: Number(diffMs.toFixed(2)),
    avgFrameRate: v.avg_frame_rate,
    rFrameRate: v.r_frame_rate,
    nbFrames: Number(v.nb_frames),
    videoPtsGaps: vGaps,
    ok: diffMs <= 15 && v.avg_frame_rate === "30/1" && vGaps === 0,
  };
}

async function runMasterAndQa(script, clipsDir, bankToPlan) {
  const epWork = path.join(WORK_ROOT, `ep_${script.episode}`);
  fs.mkdirSync(epWork, { recursive: true });
  console.log(`\n🎬 [STAGE 4: ZERO-DRIFT CFR 30/1 MASTERING + SHORTS + FINAL QA] Episode ${script.episode}`);

  const workingClips = script.scenes.map((sc) => {
    const mode = sc.voiceConvert || sc.speaker;
    if (mode === "none") return sceneClipPath(clipsDir, sc);
    const vcPath = path.join(epWork, `${mode}_s2s_${sc.id}.mp4`);
    if (!fs.existsSync(vcPath)) throw new Error(`Missing voice-locked clip ${vcPath} — run --voice-lock-and-heal first!`);
    return vcPath;
  });

  // 1. Normalize each clip to 1920x1080 CFR 30fps + clean -16 LUFS stereo audio with reset integer PTS
  const normFiles = [];
  let totalFrames = 0;
  for (let i = 0; i < workingClips.length; i++) {
    const src = workingClips[i];
    const out = path.join(epWork, `norm_${String(i + 1).padStart(2, "0")}.mp4`);
    const dur = getDuration(src);
    console.log(`   🎞️ [${i + 1}/${workingClips.length}] Normalizing ${script.scenes[i].id} (${dur.toFixed(2)}s)...`);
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
    normFiles.push({
      sceneNum: script.scenes[i].sceneNum,
      id: script.scenes[i].id,
      path: out,
      frames: nbFrames,
      dur: exactDur,
      start: totalFrames / 30,
      end: (totalFrames + nbFrames) / 30,
    });
    totalFrames += nbFrames;
  }

  const totalDur = totalFrames / 30;
  const totalSamples = totalFrames * 1600;

  // 2. Burn crisp borderless podcast lower-third ASS & sample-exact CFR filtergraph concat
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
Dialogue: 0,0:00:00.20,${endAss},Show,,0,0,0,,{\\fad(300,300)}THE DIASPORA NEARBY PODCAST  ·  EP. ${script.episode}
Dialogue: 0,0:00:00.20,${endAss},Url,,0,0,0,,{\\fad(300,300)}diasporanearby.com/invite
`,
    "utf8"
  );
  const assEsc = assPath.replace(/\\/g, "/").replace(":", "\\:");
  const finalMp4 = path.join(PODCAST_OUT_DIR, `veo3-podcast-ep${script.episode}-full.mp4`);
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
      "-metadata", `title=${script.title}`,
      "-metadata", "artist=Diaspora Nearby",
      "-metadata", "comment=https://diasporanearby.com",
      "-movflags", "+faststart",
      finalMp4,
    ],
    { stdio: "pipe" }
  );

  // 3. Deterministic Zero-Drift Sync Gate
  const sync = probeMasterSync(finalMp4);
  console.log(`📏 [SYNC GATE] vDur=${sync.vDur}s | aDur=${sync.aDur}s | diff=${sync.diffMs}ms | CFR=${sync.avgFrameRate} | frames=${sync.nbFrames} | vPtsGaps=${sync.videoPtsGaps}`);
  if (!sync.ok) {
    throw new Error("Master failed zero-drift CFR sync check: " + JSON.stringify(sync));
  }

  // 4. Generate 1280x720 custom thumbnail from clean S01 wide frame
  const thumbPath = path.join(PODCAST_OUT_DIR, `ep${script.episode}_thumb_1280x720.jpg`);
  execFileSync(
    "ffmpeg",
    ["-y", "-ss", "2.0", "-i", normFiles[0].path, "-frames:v", "1", "-vf", "scale=1280:720:flags=lanczos", "-q:v", "2", thumbPath],
    { stdio: "pipe" }
  );

  // 5. Cut 3 exact scene-boundary 9:16 CFR Podcast Shorts (ZERO mid-word cuts!)
  const shortOutputs = [];
  for (let idx = 0; idx < (script.shortSpecs || []).length; idx++) {
    const sp = script.shortSpecs[idx];
    const startNf = normFiles[sp.startScene - 1];
    const endNf = normFiles[sp.endScene - 1];
    const ss = startNf.start;
    const dur = endNf.end - startNf.start;
    const fn = `podcast-ep${script.episode}-clip-${idx + 1}-${sp.vibe}.mp4`;
    const outShort = path.join(REELS_DIR, fn);
    execFileSync(
      "ffmpeg",
      [
        "-y", "-ss", ss.toFixed(4), "-t", dur.toFixed(4), "-i", finalMp4,
        "-vf", "scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,fps=30,settb=1/30,setpts=N,format=yuv420p",
        "-af", "aresample=48000,asettb=1/48000,asetpts=N",
        "-fps_mode", "cfr", "-r", "30",
        "-c:v", "libx264", "-profile:v", "high", "-level", "4.1",
        "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
        "-metadata", `title=${sp.title}`,
        "-metadata", "artist=Diaspora Nearby",
        "-metadata", "comment=https://diasporanearby.com",
        "-movflags", "+faststart",
        outShort,
      ],
      { stdio: "pipe" }
    );
    shortOutputs.push({
      vibe: sp.vibe,
      title: sp.title,
      startSec: Number(ss.toFixed(2)),
      durationSec: Number(dur.toFixed(2)),
      url: `https://diasporanearby.com/video/reels/${fn}`,
      localPath: outShort,
    });
    console.log(`✂️ Cut 9:16 CFR Short ${idx + 1} (${sp.vibe}): ${fn} (${dur.toFixed(2)}s, S${sp.startScene}->S${sp.endScene})`);
  }

  // 6. Final Full-Coverage Post-Master QA (4 chapters covering 100% of audio + all 3 Shorts!)
  console.log(`\n🔍 [FINAL POST-MASTER QA] Auditing all 4 chapters (100% coverage) + ${shortOutputs.length} Shorts...`);
  const computedChapters = (script.chapters || []).map((ch) => ({
    time: fmtMMSS(normFiles[ch.sceneStart - 1].start),
    startSec: normFiles[ch.sceneStart - 1].start,
    label: ch.label,
  }));

  const chapterQaFiles = [];
  for (let c = 0; c < computedChapters.length; c++) {
    const startSec = computedChapters[c].startSec;
    const endSec = c + 1 < computedChapters.length ? computedChapters[c + 1].startSec : totalDur;
    const chMp4 = path.join(epWork, `qa_chapter_${c + 1}.mp4`);
    execFileSync(
      "ffmpeg",
      ["-y", "-ss", startSec.toFixed(3), "-t", (endSec - startSec).toFixed(3), "-i", finalMp4, "-c", "copy", chMp4],
      { stdio: "pipe" }
    );
    chapterQaFiles.push({ label: `Chapter ${c + 1}: ${computedChapters[c].label}`, path: chMp4 });
  }

  const finalQaResults = [];
  for (const ch of chapterQaFiles) {
    const r = await auditSingleClip(ch.path);
    finalQaResults.push({ kind: "chapter", label: ch.label, ...r });
    console.log(`${r.pass ? "✅ PASS" : "❌ FAIL"} [${ch.label}] ${r.summary}`);
  }
  for (const sh of shortOutputs) {
    const r = await auditSingleClip(sh.localPath);
    finalQaResults.push({ kind: "short", label: sh.title, ...r });
    console.log(`${r.pass ? "✅ PASS" : "❌ FAIL"} [Short: ${sh.vibe}] ${r.summary}`);
  }

  // Build final 24-scene mastered contact sheets from normFiles (post-master proof!)
  const finalSheets = buildContactSheets(script.scenes, normFiles.map((n) => n.path), path.join(epWork, "final_proof"), `ep${script.episode}_final_6f`);

  const allPassed = finalQaResults.every((r) => r.pass);
  const summaryReport = {
    ok: allPassed && sync.ok,
    episode: script.episode,
    title: script.title,
    finalMp4,
    thumbPath,
    durationSec: Number(totalDur.toFixed(2)),
    sync,
    chapters: computedChapters.map((c) => ({ time: c.time, label: c.label })),
    shortFiles: shortOutputs,
    finalContactSheets: finalSheets,
    qaSummary: {
      passed: finalQaResults.filter((r) => r.pass).length,
      total: finalQaResults.length,
      failed: finalQaResults.filter((r) => !r.pass),
    },
  };
  const masterReportPath = path.join(epWork, `ep${script.episode}_master_report.json`);
  fs.writeFileSync(masterReportPath, JSON.stringify(summaryReport, null, 2), "utf8");

  if (!summaryReport.ok) {
    console.error("🚫 FINAL POST-MASTER QA FAILED! See:", masterReportPath);
    process.exit(2);
  }

  if (bankToPlan) {
    const planPath = path.join(ROOT, "scripts/video-studio/season1_plan.json");
    const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
    const epObj = plan.episodes.find((e) => e.episode === script.episode);
    if (epObj) {
      epObj.status = "banked";
      epObj.mp4Path = finalMp4;
      epObj.thumbPath = thumbPath;
      epObj.durationSec = summaryReport.durationSec;
      epObj.chapters = summaryReport.chapters;
      epObj.shortFiles = shortOutputs.map((s) => ({ vibe: s.vibe, title: s.title, url: s.url, localPath: s.localPath }));
      fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf8");
      console.log(`💾 Banked Episode ${script.episode} into season1_plan.json!`);
    }
  }

  console.log("\nMASTER_REPORT:" + JSON.stringify(summaryReport, null, 2));
}

async function main() {
  const opts = parseArgs();
  if (!opts.mode || !opts.scriptPath) {
    console.error("Usage: node produce_veo3_episode.cjs --validate|--audit-raw|--voice-lock-and-heal|--master-and-qa <script.json> [--clips-dir <dir>] [--only-scenes S01,S05] [--bank]");
    process.exit(1);
  }
  const script = JSON.parse(fs.readFileSync(opts.scriptPath, "utf8"));
  if (opts.mode === "validate") return runValidate(script);
  if (!opts.clipsDir) throw new Error("--clips-dir is required for " + opts.mode);
  if (opts.mode === "audit-raw") return runAuditRaw(script, opts.clipsDir, opts.onlyScenes);
  if (opts.mode === "voice-lock-and-heal") return runVoiceLockAndHeal(script, opts.clipsDir, opts.forceVc);
  if (opts.mode === "master-and-qa") return runMasterAndQa(script, opts.clipsDir, opts.bank);
}

main().catch((e) => {
  console.error("❌ Orchestrator error:", e);
  process.exit(1);
});
