/**
 * Diaspora Nearby — Automated Speech, Pronunciation & 6-Frame Visual Continuity QA Auditor
 * (Mandatory Pre-Assembly & Pre-Publish Self-Healing Gate)
 *
 * Uses Gemini 2.5 Flash multimodal audio + dense 6-frame temporal inspection (+ high-res face-zoom
 * crops on wide two-shots) + deterministic copy checks to verify EVERY clip, podcast, reel, title,
 * and caption BEFORE mastering or publishing:
 *  1. Extracts 96 kbps / 24 kHz audio track and transcribes spoken dialogue verbatim.
 *  2. Flags ANY mispronunciation of brand terms ("Diaspora Nearby", "diasporanearby.com"),
 *     garbled/slurred words, AI gibberish, cut-off sentences, or forbidden terms.
 *  3. For individual 8s scenes (<=12s), builds a crisp 3x2 labeled 6-frame temporal strip
 *     (0.4s, 1.8s, 3.3s, 4.8s, 6.2s, 7.6s) — PLUS a high-res dual-host face-zoom strip on wide
 *     two-shots — catching floating/appearing glasses, headphones on heads, host/wardrobe morphing,
 *     and wrong-host/wrong-voice swaps.
 *  4. Returns structured `recommendedAction`: "pass" | "reshoot_video" | "reconvert_voice" so the
 *     self-healing orchestrator can automatically fix defects before mastering.
 *
 * Usage:
 *   node scripts/video-studio/audit_media_qa.cjs clip1.mp4 [clip2.mp4 ...]
 *   node scripts/video-studio/audit_media_qa.cjs --manifest manifest.json
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const WIN_FONT = "C\\:/Windows/Fonts/arial.ttf";

const FORBIDDEN_PATTERNS = [
  { regex: /\b(crypto|cryptocurrency|blockchain|tokenomics|base\s+chain|airdrop|\$diaspora)\b/i, label: "Forbidden crypto/token mention" },
  { regex: /\b(payday\s+loan|crypto\s+loan|borrow\s+money|microloan)\b/i, label: "Forbidden loan mention" },
  { regex: /\bdiasporam\b|\bdiapora\b|\bdiasproa\b|\bdiaspora\s+near\s*by\s*com\b|\bdiapora\s*nearby\b/i, label: "Misspelled brand name" },
  { regex: /\bexact\s+(?:street\s+)?address(?:es)?\s+(?:is|are)?\s*never\s+shared\b|\banwani\s+yako\s+kamili\s+haionyeshwi\b/i, label: "Preemptive street-address disclaimer (forbidden per AGENTS.md Rule #3)" },
  { regex: /\b(?:studio\s+visuals|voice|video|content)\s+(?:&\s+\w+\s+)?(?:is\s+|are\s+)?(?:enhanced|generated|made|created)\s+(?:with|by)\s+AI\b|\bAI\s+production\s+tools\b/i, label: "Written AI disclaimer in caption/copy (forbidden per AGENTS.md Rule #6 — use platform native AI toggles ONLY)" },
];

const FORBIDDEN_VEO_PROMPT_PROP_REGEX = /\b(glasses|eyeglasses|spectacles|eyewear|sunglasses|headphones|headset|earphones|earbuds)\b/i;

function getLastSpeechSec(mediaPath, dur) {
  try {
    const res = spawnSync(
      "ffmpeg",
      ["-i", mediaPath, "-af", "silencedetect=noise=-32dB:d=0.25", "-f", "null", "-"],
      { encoding: "utf8" }
    );
    const stderr = String(res.stderr || "");
    const starts = [...stderr.matchAll(/silence_start:\s*([0-9.]+)/g)].map((m) => parseFloat(m[1]));
    const ends = [...stderr.matchAll(/silence_end:\s*([0-9.]+)/g)].map((m) => parseFloat(m[1]));
    if (starts.length > ends.length) {
      return Number(Math.max(0, starts[starts.length - 1]).toFixed(2));
    }
    return Number(dur.toFixed(2));
  } catch (_e) {
    return Number(dur.toFixed(2));
  }
}

function getDurationSec(mediaPath) {
  try {
    const out = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mediaPath],
      { encoding: "utf8" }
    ).trim();
    return parseFloat(out) || 6.0;
  } catch (_e) {
    return 6.0;
  }
}

/**
 * Deterministic pre-generation linter for Veo 3.1 Look #5 prompts & spoken dialogue.
 */
function lintVeoPrompt(scene = {}) {
  const issues = [];
  const promptText = String(scene.prompt || "");
  const dialogue = String(scene.dialogue || "");

  const propMatch = promptText.match(FORBIDDEN_VEO_PROMPT_PROP_REGEX);
  if (propMatch) {
    issues.push(`Forbidden prop token "${propMatch[0]}" in Veo prompt (never mention glasses/headphones even negated — use positive-only visual descriptions)`);
  }
  for (const { regex, label } of FORBIDDEN_PATTERNS) {
    const m = `${promptText}\n${dialogue}`.match(regex);
    if (m) issues.push(`${label}: matched "${m[0]}"`);
  }
  const words = dialogue.trim().split(/\s+/).filter(Boolean);
  if (words.length > 0 && (words.length < 10 || words.length > 26)) {
    issues.push(`Dialogue pacing risk (${words.length} words for 8s clip; aim for 14-24 words so sentences finish cleanly before 7.8s)`);
  }
  const host = String(scene.host || "").toLowerCase();
  const frame = String(scene.startFrame || "");
  if (host === "peter" && /\bco-?host\b/i.test(promptText)) {
    issues.push(`Solo peter closeup prompt mentions "co-host" (can cause a stray second person's hand to enter frame edge — keep solo closeup prompts strictly single-person)`);
  }
  if (host === "amara" && /\bco-?host\b/i.test(promptText)) {
    issues.push(`Solo amara closeup prompt mentions "co-host" (can cause a stray second person's hand to enter frame edge — keep solo closeup prompts strictly single-person)`);
  }
  if (host === "peter" && frame && !/1_peter_closeup_look5/i.test(frame)) {
    issues.push(`Start Frame mismatch: host=peter must use 1_peter_closeup_look5.png (got "${frame}")`);
  }
  if (host === "amara" && frame && !/2_amara_closeup_look5/i.test(frame)) {
    issues.push(`Start Frame mismatch: host=amara must use 2_amara_closeup_look5.png (got "${frame}")`);
  }
  if (host === "wide" && frame && !/3_wide_two_hosts_look5/i.test(frame)) {
    issues.push(`Start Frame mismatch: host=wide must use 3_wide_two_hosts_look5.png (got "${frame}")`);
  }
  return { ok: issues.length === 0, issues };
}

/**
 * Audits all written text metadata (titles, scripts, ASS captions, descriptions)
 * for spelling accuracy, brand consistency, and zero forbidden terms.
 */
async function auditCopyText(fieldsObj = {}) {
  const issues = [];
  const entries = Object.entries(fieldsObj).filter(([, v]) => v != null && String(v).trim().length > 0);
  const combinedText = entries
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" | ") : String(v)}`)
    .join("\n");

  for (const { regex, label } of FORBIDDEN_PATTERNS) {
    const m = combinedText.match(regex);
    if (m) issues.push(`${label}: matched "${m[0]}"`);
  }

  const badUrl = combinedText.match(/diaspora[a-z0-9-]*\.com/gi) || [];
  for (const u of badUrl) {
    if (u.toLowerCase() !== "diasporanearby.com") {
      issues.push(`Misspelled domain "${u}" (must be "diasporanearby.com")`);
    }
  }

  if (GEMINI_KEY && combinedText.length > 0) {
    try {
      const prompt = `
You are a strict copy editor for "Diaspora Nearby" (website: "diasporanearby.com" / "diasporanearby.com/invite").
Audit ONLY the text inside <TEXT_TO_AUDIT> strictly for:
1. Genuine spelling typos or garbled/nonsense words (IGNORE normal Title Case capitalization in video titles/ALL-CAPS banners, conversational slang, emojis, and hashtags!).
2. Brand spelling ("Diaspora Nearby" and "diasporanearby.com" must be exact).
3. Forbidden topics actually appearing inside <TEXT_TO_AUDIT>: crypto, tokens, $DIASPORA, blockchain, Base, loans, or any preemptive disclaimer mentioning "street address" / "exact street address is never shared".

CRITICAL: If there are NO real issues inside <TEXT_TO_AUDIT>, return {"pass": true, "issues": []}. NEVER add "No issues found" or mention words from this prompt that do not appear in <TEXT_TO_AUDIT>!

<TEXT_TO_AUDIT>
${combinedText.slice(0, 16000)}
</TEXT_TO_AUDIT>

Return ONLY strict JSON:
{
  "pass": true | false,
  "issues": ["<Specific real typo or policy error found inside TEXT_TO_AUDIT, empty array [] if clean>"]
}
`;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.0, thinkingConfig: { thinkingBudget: 0 } },
          }),
        }
      );
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!parsed.pass && Array.isArray(parsed.issues)) {
          const realIssues = parsed.issues.filter((s) => !/no issues found|not in the text|mentioned in the prompt/i.test(String(s)));
          issues.push(...realIssues);
        }
      }
    } catch (e) {
      console.warn("⚠️ Copy QA LLM check warning:", e.message);
    }
  }

  return { ok: issues.length === 0, issues };
}

/**
 * Builds a dense 6-frame labeled 3x2 grid (1920x720) for an 8s scene, plus an optional
 * dual-host high-res face-zoom grid for wide two-shots so even small glasses appearing
 * mid-shot are unmistakable.
 */
function buildDenseVisualGrids(mediaPath, dur, tmpBase, expectedHost) {
  const created = [];
  const rawTiles = [];
  const rawZoomTiles = [];
  const maxT = Math.max(0.5, dur - 0.18);
  const sampleTimes = [0.35, 1.8, 3.3, 4.8, 6.25, Math.min(7.6, maxT)].map((t) =>
    Number(Math.min(t, maxT).toFixed(2))
  );

  try {
    for (let i = 0; i < sampleTimes.length; i++) {
      const t = sampleTimes[i];
      const tile = `${tmpBase}_t${i}.jpg`;
      execFileSync(
        "ffmpeg",
        [
          "-y", "-ss", String(t), "-i", mediaPath, "-frames:v", "1",
          "-vf", `scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,drawtext=fontfile='${WIN_FONT}':text='t=${t.toFixed(1)}s':x=10:y=10:fontsize=24:fontcolor=yellow:box=1:boxcolor=black@0.7,pad=656:376:8:8:color=0x111111`,
          "-q:v", "3", tile,
        ],
        { stdio: "pipe" }
      );
      if (fs.existsSync(tile)) rawTiles.push(tile);

      // For wide two-shots, crop Peter's face/head (left) + Amara's face/head (right) at full detail!
      if (expectedHost === "wide") {
        const zTile = `${tmpBase}_z${i}.jpg`;
        execFileSync(
          "ffmpeg",
          [
            "-y", "-ss", String(t), "-i", mediaPath, "-frames:v", "1",
            "-filter_complex",
            `[0:v]split=2[vl][vr];` +
              `[vl]crop=iw*0.32:ih*0.52:iw*0.02:ih*0.02,scale=320:320:force_original_aspect_ratio=increase,crop=320:320,drawtext=fontfile='${WIN_FONT}':text='PETER ${t.toFixed(1)}s':x=6:y=6:fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.75[pl];` +
              `[vr]crop=iw*0.32:ih*0.52:iw*0.66:ih*0.02,scale=320:320:force_original_aspect_ratio=increase,crop=320:320,drawtext=fontfile='${WIN_FONT}':text='AMARA ${t.toFixed(1)}s':x=6:y=6:fontsize=20:fontcolor=cyan:box=1:boxcolor=black@0.75[ar];` +
              `[pl][ar]hstack=inputs=2[out]`,
            "-map", "[out]", "-q:v", "3", zTile,
          ],
          { stdio: "pipe" }
        );
        if (fs.existsSync(zTile)) rawZoomTiles.push(zTile);
      }
    }

    if (rawTiles.length === 6) {
      const gridPath = `${tmpBase}_grid6.jpg`;
      execFileSync(
        "ffmpeg",
        [
          "-y",
          ...rawTiles.flatMap((p) => ["-i", p]),
          "-filter_complex",
          "[0:v][1:v][2:v]hstack=inputs=3[top];[3:v][4:v][5:v]hstack=inputs=3[bot];[top][bot]vstack=inputs=2[g]",
          "-map", "[g]", "-q:v", "3", gridPath,
        ],
        { stdio: "pipe" }
      );
      if (fs.existsSync(gridPath)) created.push(gridPath);
    }

    if (rawZoomTiles.length === 6) {
      const zoomGridPath = `${tmpBase}_zoom6.jpg`;
      execFileSync(
        "ffmpeg",
        [
          "-y",
          ...rawZoomTiles.flatMap((p) => ["-i", p]),
          "-filter_complex",
          "[0:v][1:v][2:v]hstack=inputs=3[top];[3:v][4:v][5:v]hstack=inputs=3[bot];[top][bot]vstack=inputs=2[g]",
          "-map", "[g]", "-q:v", "3", zoomGridPath,
        ],
        { stdio: "pipe" }
      );
      if (fs.existsSync(zoomGridPath)) created.push(zoomGridPath);
    }
  } finally {
    for (const p of [...rawTiles, ...rawZoomTiles]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_e) {}
    }
  }

  return created;
}

async function auditSingleClip(mediaPath, expectedLine = null, options = {}) {
  if (!GEMINI_KEY) throw new Error("Missing GEMINI_API_KEY");
  if (!fs.existsSync(mediaPath)) throw new Error("Missing media file: " + mediaPath);

  const expectedHost = options.expectedHost ? String(options.expectedHost).toLowerCase() : null;
  const expectedSpeaker = options.expectedSpeaker ? String(options.expectedSpeaker).toLowerCase() : (expectedHost === "peter" || expectedHost === "amara" ? expectedHost : null);
  const isAudioOnly = /\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(mediaPath);
  const dur = getDurationSec(mediaPath);
  const lastSpeechSec = dur <= 12 ? getLastSpeechSec(mediaPath, dur) : dur;
  const tmpBase = path.join(os.tmpdir(), `dn_qa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const mp3Path = `${tmpBase}.mp3`;
  let framePaths = [];

  try {
    const isExcerpt = dur > 95;
    const audioArgs =
      isExcerpt
        ? ["-y", "-i", mediaPath, "-t", "90", "-vn", "-ac", "1", "-ar", "24000", "-b:a", "96k", mp3Path]
        : ["-y", "-i", mediaPath, "-vn", "-ac", "1", "-ar", "24000", "-b:a", "96k", mp3Path];
    execFileSync("ffmpeg", audioArgs, { stdio: "pipe" });

    if (!isAudioOnly) {
      if (dur <= 12) {
        // Dense 6-frame 3x2 grid (+ high-res face zooms for wide shots) catches even brief prop jumps!
        framePaths = buildDenseVisualGrids(mediaPath, dur, tmpBase, expectedHost);
      } else {
        const sampleTimes = [Math.max(0.35, dur * 0.1), dur * 0.5, Math.max(1.0, dur * 0.85)];
        for (let idx = 0; idx < sampleTimes.length; idx++) {
          const fp = `${tmpBase}_f${idx + 1}.jpg`;
          try {
            execFileSync(
              "ffmpeg",
              ["-y", "-ss", sampleTimes[idx].toFixed(2), "-i", mediaPath, "-frames:v", "1", "-q:v", "4", fp],
              { stdio: "pipe" }
            );
            if (fs.existsSync(fp)) framePaths.push(fp);
          } catch (_e) {}
        }
      }
    }

    const hostIdentitySpec =
      expectedHost === "peter"
        ? `EXPECTED VISUAL HOST ("peter"): Every single one of the 6 tiles MUST show ONLY Peter — a bald Black man with a clean bare face (NO glasses) and bare ears (NO headphones on head) wearing an olive green collared overshirt over a white crewneck tee. Audio voice MUST be male.`
        : expectedHost === "amara"
        ? `EXPECTED VISUAL HOST ("amara"): Every single one of the 6 tiles MUST show ONLY Amara — a Black woman with dark box braids, bare face (NO glasses), and bare ears (NO headphones on head) wearing a tan knit sweater. Audio voice MUST be female.`
        : expectedHost === "wide"
        ? `EXPECTED VISUAL HOST ("wide"): Every single one of the 6 tiles (AND the attached close-up face-zoom sheet!) MUST show BOTH hosts seated across the wooden studio table — Peter on the left (bald Black man, olive green overshirt over white tee, NO glasses on face, NO headphones on head) and Amara on the right (Black woman with dark braids, tan knit sweater, NO glasses on face, NO headphones on head). NOTE: Studio headphones resting flat and stationary on the wooden table in front of them are NORMAL props — ONLY fail if headphones move/levitate/appear on a host's head OR if eyeglasses appear on either host's face at ANY timestamp!${expectedSpeaker ? ` Primary speaking voice expected: ${expectedSpeaker === "peter" ? "male (Peter)" : "female (Amara)"}.` : ""}`
        : "";

    const prompt = `
You are a STRICT broadcast QA engineer auditing a media clip for the brand "Diaspora Nearby" (website: "diasporanearby.com").
Listen VERY CAREFULLY syllable-by-syllable to the attached audio${framePaths.length ? ` AND inspect EVERY tile in all ${framePaths.length} attached visual inspection image(s)` : ""}.

${expectedLine ? `EXPECTED SPOKEN SCRIPT:\n"${expectedLine}"\n` : ""}${hostIdentitySpec ? `${hostIdentitySpec}\n` : ""}
STRICT CHECKS (FAIL if ANY defect is present):
1. BRAND PRONUNCIATION (ZERO TOLERANCE WHEN MENTIONED): It is totally fine if a mid-conversation clip does NOT mention the brand name — NEVER fail a clip solely for not mentioning the brand! However, WHENEVER the speaker DOES say "Diaspora Nearby" or "diasporanearby.com", listen phonetically syllable-by-syllable ("Dye-AS-por-ah Near-BY"). FAIL IMMEDIATELY if it sounds slurred, mashed, clipped, garbled, or mispronounced in ANY way (e.g., "diasporam arrby", "diasporan R by", "diaspora nerby", "diaspor nearby", "dyaspro").
2. SPEECH CLARITY, EVERYDAY WORD PRONUNCIATION & COMPLETE SENTENCES: Transcribe EXACTLY what you actually hear verbatim/phonetically (do NOT silently auto-correct garbled or mispronounced words!). FAIL IMMEDIATELY if:
   - Any sentence is abruptly cut off mid-clause or mid-word at the end of the clip${isExcerpt ? " (EXCEPTION: this audio is a 90-second opening excerpt of a longer " + dur.toFixed(0) + "s podcast, so DO NOT fail because the 90s excerpt boundary cuts off mid-sentence at the very end!)" : " (e.g., ending mid-word or mid-thought)"}.
   - Any stray nonsense/AI hallucinated word, awkward repeated/stuttered phrase, or garbled mumbling appears.
   - ANY everyday English word is noticeably mispronounced or phonetically distorted by AI synthesis/voice conversion (NOTE: authentic East African, West African, British, or American natural accents — e.g. "cor-ih-dors" for "corridors" — are natural and MUST PASS; only fail genuine AI slurring, distortion, gibberish, or wrong syllables).
   - Any forbidden topic is spoken (crypto, token, blockchain, Base chain, loan, or preemptive street-address disclaimers).
3. VISUAL CONTINUITY, ZERO-EYEGLASSES & ZERO-HEADSET PHYSICS (if images attached):
   Check EVERY visible on-screen word (lower-thirds, banners, captions, URLs) for typos/garbled text or black letterbox bars.${dur <= 12 ? `
   Inspect EVERY SINGLE ONE of the 6 chronological tiles (t=0.4s -> t=7.6s${expectedHost === "wide" ? " AND the zoomed PETER/AMARA face tiles" : ""}) carefully and FAIL IMMEDIATELY if ANY tile shows:
   - ANY eyeglasses / spectacles / glasses frames on Peter's face OR Amara's face (even briefly on just 1 or 2 tiles! Look closely at Peter's eyes & nose bridge on EVERY tile!). Set "glassesDetected": true if ANY glasses appear on ANY tile.
   - ANY headphones, headset, or earbuds worn on Peter's or Amara's head/ears, OR floating/levitating in mid-air. (Stationary headphones resting untouched on the wooden table in a wide shot are FINE.) Set "headphonesOnHeadDetected": true if ANY headphones touch a head or float.
   - Host identity, gender, or wardrobe morphing across tiles (olive green overshirt <-> tan knit sweater <-> random person/color), extra limbs, or distorted hands/faces.
   - Stray intruder body parts in solo closeups: if EXPECTED VISUAL HOST is "peter" or "amara", check the left and right edges of ALL 6 tiles carefully and FAIL IMMEDIATELY if ANY second person's hand, arm, finger, sleeve, or shoulder enters the edge of the frame (a solo closeup must show ONLY that single host and their own two hands).
   - Lip-sync / trailing-voice mismatch: audio speech remains active until approximately t=${lastSpeechSec.toFixed(1)}s. Inspect the speaking host's mouth across tiles leading up to t=${lastSpeechSec.toFixed(1)}s${expectedHost === "wide" ? " (using the zoomed face tiles!)" : ""}. Set "lipSyncMismatch": true and FAIL if the speaking host clearly closes their mouth into a still/frozen goodbye smile for >1.2 seconds while active speech continues playing (voiceover after lips stop moving).
   - Speaker mismatch: female host alone on screen while male voice speaks, or male host alone on screen while female voice speaks.` : `
   NOTE: This is a multi-camera edited podcast/Short that intentionally cuts between Peter closeup, Amara closeup, and Wide two-shot — DO NOT flag normal camera cuts as errors; ONLY flag genuine visual defects, corrupted text, black bars, glasses on hosts, or floating props.`}

Return ONLY strict JSON:
{
  "pass": true | false,
  "heardTranscript": "<Exact verbatim transcript of what was ACTUALLY spoken>",
  "brandMentioned": true | false,
  "brandPronunciationOk": true | false,
  "glassesDetected": true | false,
  "headphonesOnHeadDetected": true | false,
  "strayBodyPartOrExtraHandDetected": true | false,
  "lipSyncMismatch": true | false,
  "hostIdentityOk": true | false,
  "audioIssues": ["<Specific audio/pronunciation/cut-off issues, empty if none>"],
  "visualIssues": ["<Specific visual/glasses/headphones/morph/text issues with exact timestamp t=...s if applicable, empty if none>"],
  "recommendedAction": "pass" | "reshoot_video" | "reconvert_voice",
  "summary": "<One crisp sentence explaining PASS or exact reason for FAIL>"
}
`;

    const parts = [
      { text: prompt },
      { inlineData: { mimeType: "audio/mp3", data: fs.readFileSync(mp3Path).toString("base64") } },
    ];
    for (const fp of framePaths) {
      parts.push({ inlineData: { mimeType: "image/jpeg", data: fs.readFileSync(fp).toString("base64") } });
    }

    let data;
    for (let qaTry = 1; qaTry <= 3; qaTry++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Connection: "close" },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: { responseMimeType: "application/json", temperature: 0.05 },
            }),
          }
        );
        data = await res.json();
        if (data?.candidates?.[0]?.content?.parts?.[0]?.text) break;
      } catch (netErr) {
        if (qaTry === 3) throw netErr;
        await new Promise((r) => setTimeout(r, 1500 * qaTry));
      }
    }
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) throw new Error("Gemini QA returned empty: " + JSON.stringify(data).slice(0, 260));
    const parsed = JSON.parse(raw);

    // Deterministic failsafes
    if (parsed.glassesDetected) {
      parsed.pass = false;
      if (!parsed.visualIssues?.length) parsed.visualIssues = ["Eyeglasses detected on host face"];
    }
    if (parsed.headphonesOnHeadDetected) {
      parsed.pass = false;
      if (!parsed.visualIssues?.length) parsed.visualIssues = ["Headphones detected on host head or floating"];
    }
    if (parsed.strayBodyPartOrExtraHandDetected) {
      parsed.pass = false;
      if (!parsed.visualIssues?.length) parsed.visualIssues = ["Stray extra hand/arm/body part detected entering solo closeup frame edge"];
    }
    if (parsed.lipSyncMismatch) {
      parsed.pass = false;
      if (!parsed.visualIssues?.length) parsed.visualIssues = ["Lip-sync mismatch: host mouth stopped moving while speech continued"];
    }
    if (parsed.hostIdentityOk === false) {
      parsed.pass = false;
    }
    if (parsed.brandMentioned && parsed.brandPronunciationOk === false) {
      parsed.pass = false;
    }
    if ((parsed.audioIssues && parsed.audioIssues.length > 0) || (parsed.visualIssues && parsed.visualIssues.length > 0)) {
      parsed.pass = false;
    }
    if (parsed.pass) {
      parsed.recommendedAction = "pass";
    } else if (
      parsed.glassesDetected ||
      parsed.headphonesOnHeadDetected ||
      parsed.strayBodyPartOrExtraHandDetected ||
      parsed.lipSyncMismatch ||
      parsed.hostIdentityOk === false ||
      (parsed.visualIssues && parsed.visualIssues.length > 0)
    ) {
      parsed.recommendedAction = "reshoot_video";
    } else if (!parsed.recommendedAction || parsed.recommendedAction === "pass") {
      parsed.recommendedAction = "reconvert_voice";
    }

    return {
      file: path.basename(mediaPath),
      path: mediaPath,
      expectedHost,
      durationSec: Number(dur.toFixed(2)),
      ...parsed,
    };
  } finally {
    try { if (fs.existsSync(mp3Path)) fs.unlinkSync(mp3Path); } catch (_e) {}
    for (const fp of framePaths) {
      try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (_e) {}
    }
  }
}

async function auditClipList(clipPaths, expectedLines = [], expectedHosts = [], expectedSpeakers = []) {
  const results = [];
  for (let i = 0; i < clipPaths.length; i++) {
    const r = await auditSingleClip(clipPaths[i], expectedLines[i] || null, {
      expectedHost: expectedHosts[i] || null,
      expectedSpeaker: expectedSpeakers[i] || null,
    });
    results.push({ index: i + 1, ...r });
    const icon = r.pass ? "✅ PASS" : `❌ FAIL [${r.recommendedAction}]`;
    console.log(`${icon} [${i + 1}/${clipPaths.length}] ${r.file}`);
    console.log(`   Heard: "${r.heardTranscript}"`);
    if (!r.pass) {
      console.log(
        `   Glasses: ${r.glassesDetected} | HeadHP: ${r.headphonesOnHeadDetected} | HostOK: ${r.hostIdentityOk} | Audio: ${JSON.stringify(r.audioIssues)} | Visual: ${JSON.stringify(r.visualIssues)}`
      );
      console.log(`   Reason: ${r.summary}`);
    }
  }
  const failed = results.filter((r) => !r.pass);
  return {
    ok: failed.length === 0,
    total: results.length,
    failedCount: failed.length,
    reshootIndices: failed.filter((r) => r.recommendedAction === "reshoot_video").map((r) => r.index),
    reconvertIndices: failed.filter((r) => r.recommendedAction === "reconvert_voice").map((r) => r.index),
    results,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let expectedLines = [];
  let expectedHosts = [];
  let expectedSpeakers = [];
  let manifestPath = null;
  let singleHost = null;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--expected-json" && args[i + 1]) {
      expectedLines = JSON.parse(fs.readFileSync(args[++i], "utf8"));
    } else if (args[i] === "--manifest" && args[i + 1]) {
      manifestPath = args[++i];
    } else if (args[i] === "--host" && args[i + 1]) {
      singleHost = args[++i];
    } else if (!args[i].startsWith("--")) {
      files.push(args[i]);
    }
  }
  if (manifestPath) {
    const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const items = Array.isArray(m) ? m : m.clips || [];
    for (const it of items) {
      files.push(it.path);
      expectedLines.push(it.expectedLine || it.dialogue || null);
      expectedHosts.push(it.expectedHost || it.host || null);
      expectedSpeakers.push(it.expectedSpeaker || it.speaker || null);
    }
  } else if (singleHost) {
    expectedHosts = files.map(() => singleHost);
  }
  if (!files.length) {
    console.error("Usage: node audit_media_qa.cjs [--host peter|amara|wide] clip1.mp4 ... | --manifest manifest.json");
    process.exit(1);
  }
  auditClipList(files, expectedLines, expectedHosts, expectedSpeakers)
    .then((report) => {
      console.log("\nQA_REPORT:" + JSON.stringify(report, null, 2));
      process.exitCode = report.ok ? 0 : 2;
    })
    .catch((err) => {
      console.error("❌ QA Auditor Error:", err.message);
      process.exitCode = 1;
    });
}

module.exports = { auditSingleClip, auditClipList, auditCopyText, lintVeoPrompt };
