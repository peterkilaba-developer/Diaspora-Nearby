#!/usr/bin/env node
/**
 * Diaspora Nearby — Facebook Group Contextual Question & Discussion Responder
 *
 * Visits joined Tanzania Diaspora (Kiswahili) & Expat-in-Tanzania (English/Native)
 * Facebook Groups, reads recent member posts/questions/discussions, classifies what
 * the member needs, and crafts a contextual, human reply that:
 *   1. Answers/validates their specific question or discussion topic first.
 *   2. Offers the exact Diaspora Nearby platform feature that solves their need:
 *      - Nearby Compatriots & City Chambers (finding people / new in city)
 *      - Peer Hosting, Stays & Real Estate / Land Survey (housing, rooms, plots)
 *      - Zero-Fee Remittances (sending money / M-Pesa / currency exchange)
 *      - Diaspora Marketplace & Business Directory (buying, selling, services, cargo)
 *      - Travel & Car Rentals (flights, local cars, airport pickup)
 *      - Emergency & Bereavement Pool / Proof of Community Trust (msiba, vouching)
 *      - Local Events & Meetups (networking, weekend plans)
 *
 * Usage:
 *   node scripts/fb-group-comment-responder.cjs --playbook
 *   node scripts/fb-group-comment-responder.cjs --match "Nahitaji chumba Dubai Deira" --corridor tz_abroad
 *   node scripts/fb-group-comment-responder.cjs --match "Looking for a reliable car rental or apartment in Masaki Dar" --corridor expat_in_tz
 */

const fs = require("fs");
const path = require("path");

const CONFIG_PATH = path.join(__dirname, "tz-corridor-groups.json");
const STATE_PATH = path.join(__dirname, ".outreach-state.json");

const INVITE_CODE = "PETER-TZ-CC57";
const WA_DISPLAY = "+1 (641) 302-0012";
// Link-free, warm neighbor CTAs (no invite code spam, no loans/funds/crypto jargon):
const CTA_KISWAHILI = `Ukitaka kuona Watanzania walio karibu na mtaa wako, tuna app ya bure inaitwa "Diaspora Nearby" (inafanya kazi kwenye Android, iPhone na Web — niambie hapa au DM nikutumie link!).`;
const CTA_ENGLISH = `If you want to discover and connect with people from your home country nearby and across the world, we use a free app called "Diaspora Nearby" (works on Android, iPhone & Web — happy to DM you the link if you'd like!).`;

/**
 * Topic classifiers + warm, human neighbor replies mapped strictly to
 * "Discover and connect with people from your home country nearby" & its everyday benefits.
 */
const TOPIC_SOLUTIONS = [
  {
    id: "new_in_city",
    label: "New in City / Moving / Relocating / Starting Over",
    keywords: [
      "new in", "just moved", "moving to", "relocating", "arriving", "student", "university", "lonely",
      "mgeni", "nimehamia", "nahamia", "chuo", "mji mpya", "simjui mtu",
    ],
    platformFeature: "Find Compatriots in Your New Neighborhood Before Unpacking",
    replyKiswahili: (contextSnippet) =>
      `Karibu sana kwenye mji mpya! Kuanza upya bila kumjua mtu yeyote ni changamoto kubwa — ${contextSnippet ? `kuhusu ${contextSnippet}, ` : ""}unaweza kuona Watanzania wenzako wanaoishi karibu na mtaa wako (na mkoa wanaotoka nyumbani) na kusalimiana nao moja kwa moja.\n\n${CTA_KISWAHILI}`,
    replyEnglish: (contextSnippet) =>
      `Welcome to the city! Starting from zero in a new place is tough — ${contextSnippet ? `for ${contextSnippet}, ` : ""}it helps so much to see people from your home country already settled near your neighborhood and get warm intros.\n\n${CTA_ENGLISH}`,
  },
  {
    id: "trusted_local_recs",
    label: "Trusted Local Recommendations (Housing, Roommates, Doctors, Mechanics, Services)",
    keywords: [
      "roommate", "apartment", "housing", "rent", "mechanic", "doctor", "dentist", "lawyer", "hair", "braid", "recommend", "grocery", "food", "job",
      "chumba", "nyumba", "fundi", "daktari", "kazi", "duka", "chakula", "msusi", "ushauri",
    ],
    platformFeature: "Message Verified Neighbors From Home for Trusted Local Tips",
    replyKiswahili: (contextSnippet) =>
      `Kuhusu ${contextSnippet || "kupata msaada na ushauri wa kuaminika hapo ulipo"}: njia rahisi zaidi ni kuuliza Watanzania wanaoishi mtaa au eneo hilohilo ulilopo badala ya kusubiri meseji zipotee kwenye magrupu makubwa.\n\n${CTA_KISWAHILI}`,
    replyEnglish: (contextSnippet) =>
      `For ${contextSnippet || "finding trustworthy local recommendations"}: the fastest shortcut is connecting directly with compatriots living in your exact neighborhood who already know the best local spots and people.\n\n${CTA_ENGLISH}`,
  },
  {
    id: "nearby_alerts",
    label: "Passing Compatriots Nearby / Neighborhood Proximity",
    keywords: [
      "alert", "notification", "pass by", "street", "neighborhood", "around", "close by", "radar", "near me",
      "taarifa", "karibu", "mtaa", "jirani", "kupishana",
    ],
    platformFeature: "Real-Time Nearby Alerts & Privacy-First Neighborhood Matching",
    replyKiswahili: (contextSnippet) =>
      `Ni kweli kabisa — mara nyingi tunapishana dukani au mtaani na Watanzania wenzetu bila kujuana! ${contextSnippet ? `Kuhusu ${contextSnippet}, ` : ""}Diaspora Nearby inakusaidia kugundua na kuungana na Watanzania wenzako walio karibu nawe na duniani kote na kukupa taarifa Mtanzania mwenzako akiwa karibu.\n\n${CTA_KISWAHILI}`,
    replyEnglish: (contextSnippet) =>
      `It's wild how often we pass people from home at the grocery store without realizing we live 10 minutes apart! ${contextSnippet ? `For ${contextSnippet}, ` : ""}Diaspora Nearby helps you discover and connect with people from your home country nearby and across the world, with alerts when someone from home is close by.\n\n${CTA_ENGLISH}`,
  },
  {
    id: "nearby_discovery",
    label: "Finding Friends, Hometown Matches & Local Meetups",
    keywords: [
      "anyone", "who is in", "meetup", "event", "weekend", "friends", "connect", "network", "nearby", "hangout",
      "nani yupo", "kukutana", "tamasha", "nyama choma", "jumuiya", "marafiki", "kufahamiana", "watanzania",
    ],
    platformFeature: "Discover & Connect With Compatriots Nearby by Hometown & Neighborhood",
    replyKiswahili: (contextSnippet) =>
      `Wazo zuri sana! ${contextSnippet ? `Kuhusu ${contextSnippet}, ` : ""}kujuana na Watanzania wenzako wanaoishi dakika chache kutoka kwako kunafanya kukutana wikendi, kushirikiana, na kujenga urafiki wa kweli kuwa rahisi sana.\n\n${CTA_KISWAHILI}`,
    replyEnglish: (contextSnippet) =>
      `Love this! ${contextSnippet ? `For ${contextSnippet}, ` : ""}knowing who from your home country (and even your hometown) lives 10 minutes away makes weekend hangouts and real friendships effortless.\n\n${CTA_ENGLISH}`,
  },
];

function classifyAndDraftReply(postText, corridor = "tz_abroad", topicHint = "") {
  const normalized = `${postText || ""} ${topicHint || ""}`.toLowerCase();
  let bestTopic = TOPIC_SOLUTIONS[TOPIC_SOLUTIONS.length - 1]; // Default: community_events_networking
  let bestScore = 0;

  for (const topic of TOPIC_SOLUTIONS) {
    let score = 0;
    for (const kw of topic.keywords) {
      if (normalized.includes(kw.toLowerCase())) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestTopic = topic;
    }
  }

  const reply =
    corridor === "tz_abroad"
      ? bestTopic.replyKiswahili(topicHint)
      : bestTopic.replyEnglish(topicHint);

  return {
    topicId: bestTopic.id,
    topicLabel: bestTopic.label,
    platformFeature: bestTopic.platformFeature,
    corridor,
    reply,
  };
}

function loadState() {
  if (!fs.existsSync(STATE_PATH)) {
    return { commentedPosts: {}, groupWaves: {} };
  }
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
  } catch (_) {
    return { commentedPosts: {}, groupWaves: {} };
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

function printPlaybook() {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  const tzGroups = config.corridors?.tz_abroad?.groups || [];
  const expatGroups = config.corridors?.expat_in_tz?.groups || [];
  const totalClusters = tzGroups.length + expatGroups.length;
  console.log("================================================================================");
  console.log("  DIASPORA NEARBY — CONTEXTUAL GROUP QUESTION & DISCUSSION RESPONDER");
  console.log("================================================================================\n");
  console.log(`Joined Groups Configured: ${totalClusters} primary clusters (68 total joined FB groups)`);
  console.log(`Invite Code: ${INVITE_CODE} | WhatsApp Bot: ${WA_DISPLAY}\n`);
  console.log("Supported Topic -> Platform Feature Mappings:\n");
  for (const t of TOPIC_SOLUTIONS) {
    console.log(`  [${t.id}]`);
    console.log(`    When members ask about: ${t.label}`);
    console.log(`    We offer:               ${t.platformFeature}`);
    console.log(`    Kiswahili sample:       ${t.replyKiswahili().split("\n")[0]}`);
    console.log(`    English sample:         ${t.replyEnglish().split("\n")[0]}\n`);
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const matchIdx = args.indexOf("--match");
  const corridorIdx = args.indexOf("--corridor");
  const corridor = corridorIdx !== -1 && args[corridorIdx + 1] ? args[corridorIdx + 1] : "tz_abroad";

  if (matchIdx !== -1 && args[matchIdx + 1]) {
    const result = classifyAndDraftReply(args[matchIdx + 1], corridor);
    console.log(JSON.stringify(result, null, 2));
  } else {
    printPlaybook();
  }
}

module.exports = {
  TOPIC_SOLUTIONS,
  classifyAndDraftReply,
  loadState,
  saveState,
};
