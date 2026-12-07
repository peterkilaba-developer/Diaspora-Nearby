/**
 * Diaspora Nearby — Locked-Likeness Real-Founder Podcast Host Studio Pack Generator
 *
 * Uses Peter Swai's real uploaded photo (`studio_assets/peter_real_portrait.jpg`) +
 * Amara's locked co-host face (`studio_assets/host_amara_base.png`) via Gemini 3.1 Flash Image
 * multi-image conditioning to generate 3 pixel-consistent 16:9 studio reference frames
 * (Camera A: Peter Close-Up, Camera B: Amara Close-Up, Camera C: Wide 2-Shot)
 * with rotating smart-casual outfits for every episode/video — ZERO face or hairstyle drift!
 *
 * Usage:
 *   node scripts/video-studio/generate_host_studio_pack.cjs --look 1
 *   node scripts/video-studio/generate_host_studio_pack.cjs --look 2
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
require(path.join(ROOT, "functions/node_modules/dotenv")).config({
  path: path.join(ROOT, "functions/.env"),
});

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const ASSETS_DIR = path.join(ROOT, "scripts/video-studio/studio_assets");
const UPLOAD_PACK_ROOT = path.join(ROOT, "scripts/video-studio/flow_upload_pack");

const PETER_PORTRAIT = path.join(ASSETS_DIR, "peter_real_portrait.jpg");
const STUDIO_REF_PETER = path.join(ASSETS_DIR, "host_peter_base.png");
const AMARA_REF = path.join(ASSETS_DIR, "host_amara_base.png");

const WARDROBE_LOOKS = [
  {
    id: 1,
    name: "olive-terracotta",
    peterOutfit: "an olive green smart-casual button-up overshirt worn open over a clean black crew-neck t-shirt, classic wristwatch",
    amaraOutfit: "a warm terracotta ribbed knit sweater with subtle gold hoop earrings",
  },
  {
    id: 2,
    name: "camel-emerald",
    peterOutfit: "a warm camel tan smart-casual overshirt worn over a charcoal grey crew-neck t-shirt, classic wristwatch",
    amaraOutfit: "a tailored deep emerald green blazer over a soft cream crew-neck top with subtle gold earrings",
  },
  {
    id: 3,
    name: "navy-mustard",
    peterOutfit: "a deep midnight navy chore overshirt worn over a crisp white crew-neck t-shirt, classic wristwatch",
    amaraOutfit: "a warm mustard gold knit cardigan over a black top with subtle gold jewelry",
  },
  {
    id: 4,
    name: "charcoal-burgundy",
    peterOutfit: "a clean charcoal grey textured linen button-up overshirt with sleeves neatly rolled over a light grey t-shirt",
    amaraOutfit: "a rich warm burgundy mock-neck knit sweater with small gold hoop earrings",
  },
  {
    id: 5,
    name: "forest-sand",
    peterOutfit: "a relaxed dark forest green utility overshirt worn over a warm off-white t-shirt, classic wristwatch",
    amaraOutfit: "a cozy warm sand beige knit sweater with delicate gold earrings",
  },
];

function parseArgs() {
  const args = process.argv.slice(2);
  let look = 1;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--look" && args[i + 1]) look = Number(args[++i]);
  }
  return { look };
}

function imgPart(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = ext === ".png" ? "image/png" : "image/jpeg";
  return {
    inlineData: {
      mimeType,
      data: fs.readFileSync(filePath).toString("base64"),
    },
  };
}

async function generateMultiRefImage(parts, outPng) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent?key=${GEMINI_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: "16:9" },
          },
        }),
      }
    );
    const data = await res.json();
    const img = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
    if (img?.inlineData?.data) {
      fs.writeFileSync(outPng, Buffer.from(img.inlineData.data, "base64"));
      return;
    }
    console.warn(`Attempt ${attempt} image gen retry:`, JSON.stringify(data).slice(0, 220));
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw new Error("Failed to generate image for " + outPng);
}

async function main() {
  const { look } = parseArgs();
  const w = WARDROBE_LOOKS[(Math.max(1, look) - 1) % WARDROBE_LOOKS.length];
  const outDir = path.join(UPLOAD_PACK_ROOT, `look_${w.id}_${w.name}`);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`🎬 Generating Locked Real-Founder Studio Pack — Look #${w.id} (${w.name})...`);

  // 1. Camera A: Real Peter Swai Close-Up (anchored strictly to peter_real_portrait.jpg + studio lighting ref)
  const peterOut = path.join(outDir, `1_peter_closeup_look${w.id}.png`);
  console.log("📸 [1/3] Generating Camera A — Real Peter Swai Close-Up (medium build, exact face & shaved head)...");
  await generateMultiRefImage(
    [
      imgPart(PETER_PORTRAIT),
      imgPart(STUDIO_REF_PETER),
      {
        text:
          "Generate a photorealistic 16:9 widescreen 4K cinema broadcast still shot on Sony FX3 50mm f/1.4. " +
          "CRITICAL IDENTITY LOCK: The man sitting at the podcast desk MUST be the EXACT SAME man from the FIRST reference photo — " +
          "preserve his exact facial features, skin tone, warm eyes, clean-shaved bald head (NO hair on top), light mustache and short chin stubble, and natural MEDIUM BUILD physique (not overly muscular or bulky). " +
          `He is wearing ${w.peterOutfit}. ` +
          "STUDIO MATCH: Place him inside the exact warm Afro-modern podcast studio from the SECOND reference photo — dark vertical wooden acoustic slats behind him, glowing amber Edison floor lamp on the left, subtle emerald green accent light and lush green fiddle-leaf plant on the right, warm wooden oak desk, and a black Shure SM7B microphone on a boom arm positioned neatly in front of him without blocking his mouth or chin. " +
          "Natural relaxed smile as if mid-conversation, crisp realistic lighting, shallow bokeh, completely free of any text, logos, or watermarks.",
      },
    ],
    peterOut
  );
  console.log("✅ Saved Camera A:", peterOut);

  // 2. Camera B: Amara Close-Up (locked to host_amara_base.png, wearing Look N outfit)
  const amaraOut = path.join(outDir, `2_amara_closeup_look${w.id}.png`);
  console.log("📸 [2/3] Generating Camera B — Amara Close-Up (exact face & braids, Look #" + w.id + " outfit)...");
  await generateMultiRefImage(
    [
      imgPart(AMARA_REF),
      {
        text:
          "Generate a photorealistic 16:9 widescreen 4K cinema broadcast still shot on Sony FX3 50mm f/1.4. " +
          "CRITICAL IDENTITY LOCK: The woman sitting at the podcast desk MUST be the EXACT SAME woman from the reference photo — " +
          "preserve her exact face, warm joyful smile, skin tone, and neat cornrow/braided hairstyle pulled back identically. " +
          `She is wearing ${w.amaraOutfit}. ` +
          "Keep the exact same warm Afro-modern podcast studio background with vertical dark wooden acoustic slats, glowing amber Edison lamps, emerald green accent light, indoor green plants, warm oak desk, and a black Shure SM7B boom microphone neatly positioned in front of her without blocking her mouth. " +
          "Completely free of any text, logos, or watermarks.",
      },
    ],
    amaraOut
  );
  console.log("✅ Saved Camera B:", amaraOut);

  // 3. Camera C: Wide 2-Host Studio Shot (anchored simultaneously to BOTH Camera A Peter + Camera B Amara!)
  const wideOut = path.join(outDir, `3_wide_two_hosts_look${w.id}.png`);
  console.log("📸 [3/3] Generating Camera C — Wide 2-Host Shot (dual-locked to exact Camera A Peter + Camera B Amara)...");
  await generateMultiRefImage(
    [
      imgPart(peterOut),
      imgPart(amaraOut),
      {
        text:
          "Generate a photorealistic 16:9 widescreen 4K cinema wide two-shot broadcast still shot on Sony FX3 35mm lens inside the exact same warm Afro-modern podcast studio. " +
          "CRITICAL DUAL IDENTITY LOCK: " +
          `On the LEFT sits the EXACT SAME clean-shaved bald East African man of MEDIUM BUILD from the FIRST reference photo, preserving his exact face, shaved head (NO hair on top), light mustache/stubble, and wearing the exact same ${w.peterOutfit}. ` +
          `On the RIGHT sits the EXACT SAME braided African woman from the SECOND reference photo, preserving her exact face, neat braids, and wearing the exact same ${w.amaraOutfit}. ` +
          "Both hosts sit comfortably across a warm oak podcast desk with two black Shure SM7B boom microphones and two pairs of studio headphones resting on the desk. They are turned slightly toward each other, smiling and laughing warmly in natural conversation. " +
          "Exact matching studio backdrop: vertical dark wood slats, warm amber Edison hanging lamps, lush green indoor plants, subtle vertical emerald light accents in shallow bokeh. Completely free of any text, labels, logos, or watermarks.",
      },
    ],
    wideOut
  );
  console.log("✅ Saved Camera C:", wideOut);

  console.log("\n🎉 LOCKED REAL-FOUNDER STUDIO PACK READY IN:\n   " + outDir);
}

main().catch((e) => {
  console.error("❌ Host studio pack error:", e);
  process.exit(1);
});
