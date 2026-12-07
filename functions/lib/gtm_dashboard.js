/**
 * Diaspora Nearby — Unified All-in-One Platform Admin & Growth Control Backend
 *
 * Powers https://diasporanearby.com/admin (and /gtm-admin) with real-time telemetry
 * and authenticated admin actions across the entire platform:
 *  - Users & Directory (Firebase Auth + Firestore profiles, disable/enable, push notifications)
 *  - Communities, Corridor Chambers, Events & Leadership Requests (approve/reject)
 *  - Moderation & Inbox (abuse reports, feedback, app requests, beta testers, interest leads, 1-on-1 requests)
 *  - Marketplace & Listings (marketplace, peer/hosting, real estate hide/restore)
 *  - Economy, Governance & Trust (DSP points, transactions, transfers, TGE/TDE, governance, QR handshakes)
 *  - Growth & Media Engine (beachhead density, 3x/day video queue, YouTube podcasts, Discovery Radar, 24/7 engagement)
 */

const crypto = require("crypto");
const { functions, admin, db, sendPushToUser } = require("./shared");
const { stableHash } = require("./security");

const ALLOWED_ORIGINS = new Set([
  "https://diasporanearby.com",
  "https://www.diasporanearby.com",
  "https://diaspora-nearby-a3dac.web.app",
  "https://diaspora-nearby-a3dac.firebaseapp.com",
  "http://localhost:5000",
  "http://127.0.0.1:5000",
]);

function applyCors(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
  } else {
    res.set("Access-Control-Allow-Origin", "https://diasporanearby.com");
  }
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Key");
}

function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch (_e) {
    return false;
  }
}

async function authenticateAdminRequest(req) {
  const authHeader = String(req.headers.authorization || "").trim();
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const keyHeader = String(req.headers["x-admin-key"] || "").trim();
  const candidate = keyHeader || bearerToken;

  if (!candidate) {
    return { ok: false, reason: "Missing Admin Passkey or Authorization token." };
  }

  // 1. Check Admin Passkey hash stored in Firestore `_internalConfig/gtmMonitor`
  try {
    const cfgSnap = await db.collection("_internalConfig").doc("gtmMonitor").get();
    if (cfgSnap.exists) {
      const cfg = cfgSnap.data() || {};
      const expectedHash = String(cfg.passkeyHash || "").trim();
      if (expectedHash) {
        const candidateHash = stableHash(candidate);
        if (safeEqualHex(candidateHash, expectedHash)) {
          return { ok: true, actor: "founder_admin_passkey" };
        }
      }
    }
  } catch (err) {
    console.warn("[AdminDashboard] Passkey lookup warning:", err.message);
  }

  // 2. Fallback: verify Firebase Auth ID Token with `admin === true` custom claim
  if (bearerToken && bearerToken.split(".").length === 3) {
    try {
      const decoded = await admin.auth().verifyIdToken(bearerToken);
      if (decoded && decoded.admin === true) {
        return { ok: true, actor: `admin:${decoded.uid}`, uid: decoded.uid };
      }
      return { ok: false, reason: "Authenticated user does not have admin claim." };
    } catch (_tokenErr) {
      return { ok: false, reason: "Invalid admin passkey or Firebase ID token." };
    }
  }

  return { ok: false, reason: "Invalid admin passkey." };
}

function toIso(val) {
  if (!val) return null;
  if (typeof val.toDate === "function") return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "number") return new Date(val).toISOString();
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  return null;
}

function maskPhone(phone) {
  const clean = String(phone || "").trim();
  if (!clean) return "—";
  if (clean.length <= 4) return "****";
  return `${clean.slice(0, 4)}••••${clean.slice(-3)}`;
}

async function listRecentAuthUsers(maxUsers = 1000) {
  const users = [];
  let nextPageToken;
  do {
    const page = await admin.auth().listUsers(Math.min(1000, maxUsers - users.length), nextPageToken);
    for (const u of page.users) {
      users.push({
        uid: u.uid,
        phoneNumber: u.phoneNumber || null,
        email: u.email || null,
        createdAt: u.metadata?.creationTime ? new Date(u.metadata.creationTime).toISOString() : null,
        lastSignInAt: u.metadata?.lastSignInTime ? new Date(u.metadata.lastSignInTime).toISOString() : null,
        disabled: !!u.disabled,
        isAdmin: Boolean(u.customClaims && u.customClaims.admin === true),
      });
    }
    nextPageToken = page.pageToken;
  } while (nextPageToken && users.length < maxUsers);

  users.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  return users;
}

async function safeGetCollection(collectionName, orderByField = null, limit = 30) {
  try {
    let ref = db.collection(collectionName);
    if (orderByField) {
      ref = ref.orderBy(orderByField, "desc");
    }
    const snap = await ref.limit(limit).get();
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (_err) {
    try {
      const snap = await db.collection(collectionName).limit(limit).get();
      return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    } catch (_err2) {
      return [];
    }
  }
}

async function safeCountCollection(collectionName) {
  try {
    const agg = await db.collection(collectionName).count().get();
    return Number(agg.data()?.count || 0);
  } catch (_e) {
    try {
      const snap = await db.collection(collectionName).select().limit(500).get();
      return snap.size;
    } catch (_e2) {
      return 0;
    }
  }
}

async function logGtmActivity({ category = "system", title, details = "", status = "done", url = null, actor = "agent" }) {
  const payload = {
    category,
    title: String(title || "Admin Activity").slice(0, 140),
    details: String(details || "").slice(0, 600),
    status,
    url: url || null,
    actor,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  };
  const docRef = await db.collection("_gtmActivityLog").add(payload);
  return { id: docRef.id, ...payload, createdAt: new Date().toISOString() };
}

/**
 * HTTPS: GET/POST /gtmDashboardData
 * Returns full unified Platform Admin + Growth telemetry.
 */
exports.gtmDashboardData = functions
  .runWith({ timeoutSeconds: 60, memory: "1GB" })
  .https.onRequest(async (req, res) => {
    applyCors(req, res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "GET" && req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed." });
    }

    const authCheck = await authenticateAdminRequest(req);
    if (!authCheck.ok) {
      return res.status(401).json({ error: authCheck.reason });
    }

    try {
      const [
        authUsers,
        usersSnap,
        leadsSnap,
        fbReplies,
        founderRequests,
        xPosts,
        liPosts,
        fbPosts,
        igPosts,
        ytPosts,
        activityLogs,
        missionSnap,
        scheduleSnap,
        videoQueueRaw,
        radarRaw,
        engagementRaw,
        // Unified Platform Collections
        communitiesRaw,
        organizationsRaw,
        eventsRaw,
        leadershipRequestsRaw,
        reportsRaw,
        feedbackRaw,
        appRequestsRaw,
        testerSignupsRaw,
        emergencyInterestRaw,
        liquidityInterestRaw,
        marketplaceRaw,
        peerListingsRaw,
        realEstateRaw,
        userPointsRaw,
        pointsTxRaw,
        transfersRaw,
        governanceRaw,
        systemStatsRaw,
        trustScoresRaw,
        // Fast exact counts
        chatsCount,
        qrExchangesCount,
        verificationsCount,
        proximityHistoryCount,
      ] = await Promise.all([
        listRecentAuthUsers(1000),
        db.collection("users").limit(1000).get(),
        db.collection("outreach_leads").limit(500).get(),
        safeGetCollection("_socialMetaCommentReplies", "repliedAt", 25),
        safeGetCollection("founder_concierge_requests", "createdAt", 20),
        safeGetCollection("_socialXPosts", "postedAt", 15),
        safeGetCollection("_socialLinkedInPosts", "postedAt", 15),
        safeGetCollection("_socialFacebookPosts", "postedAt", 15),
        safeGetCollection("_socialInstagramPosts", "postedAt", 15),
        safeGetCollection("_socialYouTubePosts", "postedAt", 20),
        safeGetCollection("_gtmActivityLog", "createdAt", 40),
        db.collection("_gtmControl").doc("mission").get(),
        db.collection("_gtmControl").doc("schedule").get(),
        safeGetCollection("_viralVideoQueue", "createdAt", 30),
        safeGetCollection("_discoveryRadar", "discoveredAt", 30),
        safeGetCollection("_engagementInbox", "createdAt", 30),
        safeGetCollection("communities", "memberCount", 40),
        safeGetCollection("organizations", "updatedAt", 40),
        safeGetCollection("events", "startTime", 30),
        safeGetCollection("leadershipRequests", "createdAt", 30),
        safeGetCollection("reports", "timestamp", 30),
        safeGetCollection("feedback", "createdAt", 30),
        safeGetCollection("app_requests", "updatedAt", 30),
        safeGetCollection("tester_signups", "createdAt", 30),
        safeGetCollection("emergency_fund_interest", "createdAt", 25),
        safeGetCollection("liquidity_interest", "updatedAt", 25),
        safeGetCollection("marketplace_listings", "createdAt", 30),
        safeGetCollection("peer_listings", "createdAt", 30),
        safeGetCollection("real_estate_listings", "createdAt", 30),
        safeGetCollection("user_points", "totalPoints", 40),
        safeGetCollection("points_transactions", "timestamp", 35),
        safeGetCollection("transfer_requests", "createdAt", 25),
        safeGetCollection("governance", "createdAt", 25),
        safeGetCollection("system_stats", null, 15),
        safeGetCollection("trust_scores", "score", 40),
        safeCountCollection("chats"),
        safeCountCollection("qr_exchanges"),
        safeCountCollection("field_verifications"),
        safeCountCollection("proximity_history"),
      ]);

      const mission = missionSnap.exists
        ? missionSnap.data()
        : {
            beachheadCity: "Houston",
            beachheadCountry: "Tanzania",
            densityTarget: 100,
            corePromise: "Discover and connect with people from your home country nearby",
          };

      const profileByUid = new Map();
      const pointsByUid = new Map();
      const trustByUid = new Map();
      for (const up of userPointsRaw) {
        pointsByUid.set(up.id, Number(up.totalPoints ?? up.points ?? up.balance ?? 0));
      }
      for (const ts of trustScoresRaw) {
        trustByUid.set(ts.id, Number(ts.score ?? ts.trustScore ?? 0));
      }

      const hostCityCounts = new Map();
      const homeCountryCounts = new Map();
      const corridorCounts = new Map();

      let completedProfiles = 0;
      let walletsCount = 0;
      for (const doc of usersSnap.docs) {
        const u = doc.data() || {};
        if (doc.id === "diaspora_ai_agent" || u.isAiAgent === true) continue;
        profileByUid.set(doc.id, u);

        const firstName = String(u.firstName || "").trim();
        const homeCountry = String(u.homeCountry || u.homeCountryCode || "Unknown").trim();
        const hostCity = String(
          u.currentCity || (u.hostLocation && u.hostLocation.city) || u.city || "Unspecified"
        ).trim();
        const hostCountry = String(u.hostCountry || u.hostCountryCode || "").trim();

        if (firstName) completedProfiles += 1;
        if (u.smartWalletAddress || u.walletAddress) walletsCount += 1;

        if (hostCity && hostCity !== "Unspecified") {
          const cityKey = hostCountry ? `${hostCity}, ${hostCountry}` : hostCity;
          hostCityCounts.set(cityKey, (hostCityCounts.get(cityKey) || 0) + 1);
        }
        if (homeCountry && homeCountry !== "Unknown") {
          homeCountryCounts.set(homeCountry, (homeCountryCounts.get(homeCountry) || 0) + 1);
        }
        if (homeCountry !== "Unknown" && hostCity !== "Unspecified") {
          const corrKey = `${homeCountry} → ${hostCity}`;
          corridorCounts.set(corrKey, (corridorCounts.get(corrKey) || 0) + 1);
        }
      }

      const nameForUid = (uid) => {
        const p = profileByUid.get(uid);
        if (!p) return uid ? `${String(uid).slice(0, 8)}…` : "—";
        return `${p.firstName || ""} ${p.lastName || ""}`.trim() || p.displayName || uid.slice(0, 8);
      };

      // Signup velocity metrics
      const nowMs = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      let signups24h = 0;
      let signups7d = 0;
      let signups30d = 0;

      const dailyMap = new Map();
      for (let i = 13; i >= 0; i--) {
        const d = new Date(nowMs - i * dayMs);
        dailyMap.set(d.toISOString().slice(0, 10), 0);
      }

      for (const au of authUsers) {
        const ts = au.createdAt ? Date.parse(au.createdAt) : 0;
        if (!ts) continue;
        const age = nowMs - ts;
        if (age <= dayMs) signups24h += 1;
        if (age <= 7 * dayMs) signups7d += 1;
        if (age <= 30 * dayMs) signups30d += 1;

        const dayKey = new Date(ts).toISOString().slice(0, 10);
        if (dailyMap.has(dayKey)) {
          dailyMap.set(dayKey, dailyMap.get(dayKey) + 1);
        }
      }

      const dailySignups = Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count }));

      const allUsersDirectory = authUsers.slice(0, 250).map((au) => {
        const p = profileByUid.get(au.uid) || null;
        const hostCity = p
          ? p.currentCity || (p.hostLocation && p.hostLocation.city) || p.city || "—"
          : "—";
        return {
          uid: au.uid,
          name: p ? `${p.firstName || ""} ${p.lastName || ""}`.trim() || "(Incomplete)" : "(OTP Only)",
          phoneMasked: maskPhone(au.phoneNumber || (p && p.phone)),
          email: au.email || (p && p.email) || null,
          homeCountry: p ? p.homeCountry || p.homeCountryCode || "—" : "—",
          homeRegion: p ? p.homeCity || p.homeRegion || "" : "",
          hostCity,
          hostCountry: p ? p.hostCountry || p.hostCountryCode || "" : "",
          hasPhoto: !!(p && (p.profilePhoto || p.profilePictureUrl)),
          profileComplete: !!(p && p.firstName),
          disabled: au.disabled,
          isAdmin: au.isAdmin,
          walletAddress: p ? p.smartWalletAddress || p.walletAddress || null : null,
          dspPoints: pointsByUid.get(au.uid) ?? Number(p?.dspPoints || p?.points || 0),
          trustScore: trustByUid.get(au.uid) ?? Number(p?.trustScore || 0),
          pohVerified: Boolean(p?.isVerified || p?.pohVerified || p?.identityVerified),
          createdAt: au.createdAt,
          lastSignInAt: au.lastSignInAt,
        };
      });

      const beachheadNeedle = String(mission.beachheadCity || "Houston").toLowerCase();
      let beachheadCount = 0;
      for (const [cityLabel, cnt] of hostCityCounts.entries()) {
        if (cityLabel.toLowerCase().includes(beachheadNeedle)) beachheadCount += cnt;
      }

      const sortDesc = (map, limit = 10) =>
        Array.from(map.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, limit)
          .map(([label, count]) => ({ label, count }));

      // Outreach leads breakdown
      let leadsTotal = 0;
      let leadsLinkSent = 0;
      let leadsConverted = 0;
      let leadsFounderHelp = 0;
      const leadsList = [];
      for (const doc of leadsSnap.docs) {
        const l = doc.data() || {};
        leadsTotal += 1;
        if (l.status === "link_sent") leadsLinkSent += 1;
        if (l.status === "converted") leadsConverted += 1;
        if (l.status === "founder_1on1_requested" || l.founderHelpRequested) leadsFounderHelp += 1;
        leadsList.push({
          id: doc.id,
          name: l.profileName || "Lead",
          phoneMasked: maskPhone(l.phoneNumber),
          corridor: l.corridor || "tz_abroad",
          city: l.city || l.hostCity || "—",
          source: l.source || "whatsapp",
          status: l.status || "unknown",
          updatedAt: toIso(l.updatedAt || l.lastInboundAt),
        });
      }
      leadsList.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));

      // Normalize social posts across all platforms
      const socialFeed = [
        ...xPosts.map((p) => ({
          platform: "X",
          text: String(p.text || "").slice(0, 180),
          url: p.tweetUrl || null,
          postedAt: toIso(p.postedAt),
        })),
        ...liPosts.map((p) => ({
          platform: "LinkedIn",
          text: String(p.text || "").slice(0, 180),
          url: p.postUrl || p.orgPostUrl || null,
          postedAt: toIso(p.postedAt),
        })),
        ...fbPosts.map((p) => ({
          platform: "Facebook",
          text: String(p.text || "").slice(0, 180),
          url: p.postUrl || null,
          postedAt: toIso(p.postedAt),
        })),
        ...igPosts.map((p) => ({
          platform: "Instagram",
          text: String(p.caption || "").slice(0, 180),
          url: p.postUrl || null,
          postedAt: toIso(p.postedAt),
        })),
        ...ytPosts.map((p) => ({
          platform: p.isShort === false ? "YouTube Podcast" : "YouTube Short",
          text: String(p.title || "").slice(0, 180),
          url: p.postUrl || null,
          postedAt: toIso(p.postedAt),
        })),
      ].sort((a, b) => (b.postedAt || "").localeCompare(a.postedAt || ""));

      const growthEngine = require("./growth_engine");
      const scheduleConfig = scheduleSnap.exists
        ? { ...growthEngine.DEFAULT_SCHEDULE_CONFIG, ...(scheduleSnap.data() || {}) }
        : growthEngine.DEFAULT_SCHEDULE_CONFIG;

      const totalAuth = authUsers.length;
      const profileCompletionRate = totalAuth > 0 ? Math.round((completedProfiles / totalAuth) * 100) : 0;

      // Normalize Unified Platform Domain Collections
      const openReportsCount = reportsRaw.filter((r) => (r.status || "pending") === "pending").length;
      const pendingLeadershipCount = leadershipRequestsRaw.filter((r) => (r.status || "pending") === "pending").length;
      const openFeedbackCount = feedbackRaw.filter((f) => (f.status || "new") === "new").length;
      const totalDspIssued = userPointsRaw.reduce((acc, u) => acc + Number(u.totalPoints ?? u.points ?? u.balance ?? 0), 0);

      const chambers = organizationsRaw.filter((o) => o.kind === "corridor_chamber");
      const otherOrgs = organizationsRaw.filter((o) => o.kind !== "corridor_chamber");

      const listingsAll = [
        ...marketplaceRaw.map((l) => ({
          id: l.id,
          collection: "marketplace_listings",
          type: "Marketplace",
          title: l.title || l.name || "Untitled Listing",
          sellerName: nameForUid(l.sellerId || l.ownerId || l.userId),
          city: l.city || l.location || "—",
          price: l.price != null ? `${l.currency || "$"} ${l.price}` : "—",
          status: l.status || (l.hidden ? "hidden" : "active"),
          reportCount: Number(l.reportCount || 0),
          createdAt: toIso(l.createdAt),
        })),
        ...peerListingsRaw.map((l) => ({
          id: l.id,
          collection: "peer_listings",
          type: "Peer / Hosting",
          title: l.title || l.name || "Peer Listing",
          sellerName: nameForUid(l.hostId || l.ownerId || l.userId),
          city: l.city || l.location || "—",
          price: l.pricePerNight != null ? `$${l.pricePerNight}/night` : l.price != null ? `$${l.price}` : "—",
          status: l.status || (l.hidden ? "hidden" : "active"),
          reportCount: Number(l.reportCount || 0),
          createdAt: toIso(l.createdAt),
        })),
        ...realEstateRaw.map((l) => ({
          id: l.id,
          collection: "real_estate_listings",
          type: "Real Estate",
          title: l.title || l.propertyTitle || "Property Listing",
          sellerName: nameForUid(l.ownerId || l.agentId || l.userId),
          city: l.city || l.location || "—",
          price: l.price != null ? `${l.currency || "$"} ${l.price}` : "—",
          status: l.status || (l.hidden ? "hidden" : "active"),
          reportCount: Number(l.reportCount || 0),
          createdAt: toIso(l.createdAt),
        })),
      ].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

      const installStatsSnap = await db.collection("_gtmStats").doc("installClicks").get().catch(() => null);
      const installStats = installStatsSnap?.exists ? installStatsSnap.data() || {} : {};
      const recentInstallClicks = await safeGetCollection("_installClicks", "at", 12);

      return res.status(200).json({
        generatedAt: new Date().toISOString(),
        mission: {
          beachheadCity: mission.beachheadCity || "Houston",
          beachheadCountry: mission.beachheadCountry || "Tanzania",
          densityTarget: Number(mission.densityTarget || 100),
          beachheadCount,
          corePromise:
            mission.corePromise ||
            "Discover and connect with people from your home country nearby",
        },
        kpis: {
          totalAuthUsers: totalAuth,
          completedProfiles,
          profileCompletionRate,
          signups24h,
          signups7d,
          signups30d,
          leadsTotal,
          leadsLinkSent,
          leadsConverted,
          leadsFounderHelp,
          fbCommentRepliesTotal: fbReplies.length + engagementRaw.filter((e) => e.replied).length,
          socialPostsTotal: xPosts.length + liPosts.length + fbPosts.length + igPosts.length + ytPosts.length,
          // Platform-wide KPIs
          communitiesTotal: communitiesRaw.length,
          chambersTotal: chambers.length,
          organizationsTotal: otherOrgs.length,
          eventsTotal: eventsRaw.length,
          chatsTotal: chatsCount,
          listingsTotal: listingsAll.length,
          openReports: openReportsCount,
          pendingLeadership: pendingLeadershipCount,
          openFeedback: openFeedbackCount,
          walletsTotal: walletsCount,
          totalDspIssued,
          qrHandshakesTotal: qrExchangesCount,
          verificationsTotal: verificationsCount,
          proximityEventsTotal: proximityHistoryCount,
          testerSignupsTotal: testerSignupsRaw.length,
        },
        charts: { dailySignups },
        density: {
          topHostCities: sortDesc(hostCityCounts, 10),
          topHomeCountries: sortDesc(homeCountryCounts, 10),
          topCorridors: sortDesc(corridorCounts, 10),
        },
        recentSignups: allUsersDirectory.slice(0, 25),
        usersDirectory: allUsersDirectory,
        platform: {
          communities: communitiesRaw.slice(0, 35).map((c) => ({
            id: c.id,
            name: c.name || c.title || c.id,
            type: c.type || c.scope || "community",
            country: c.homeCountry || c.country || "—",
            city: c.city || c.hostCity || "—",
            memberCount: Number(c.memberCount || (Array.isArray(c.members) ? c.members.length : 0)),
            createdAt: toIso(c.createdAt),
          })),
          chambers: chambers.slice(0, 35).map((o) => ({
            id: o.id,
            name: o.name || o.id,
            corridor: `${o.homeCountryCode || "?"} → ${o.hostCountryCode || "?"}`,
            memberCount: Array.isArray(o.members) ? o.members.length : Number(o.memberCount || 0),
            councilCount: o.councilRoles ? Object.keys(o.councilRoles).length : 0,
            adminTitles: o.adminTitles || {},
          })),
          events: eventsRaw.slice(0, 25).map((ev) => ({
            id: ev.id,
            title: ev.title || ev.name || "Event",
            city: ev.city || ev.location || "—",
            hostName: nameForUid(ev.hostId || ev.creatorId || ev.organizerId),
            attendeesCount: Array.isArray(ev.attendees) ? ev.attendees.length : Number(ev.attendeeCount || 0),
            startTime: toIso(ev.startTime || ev.date),
          })),
          leadershipRequests: leadershipRequestsRaw.slice(0, 30).map((lr) => ({
            id: lr.id,
            chamberId: lr.chamberId || "—",
            chamberName: lr.chamberName || chambers.find((c) => c.id === lr.chamberId)?.name || lr.chamberId || "—",
            userId: lr.userId || "—",
            userName: nameForUid(lr.userId),
            role: lr.role || "—",
            status: lr.status || (lr.approved ? "approved" : "pending"),
            approved: !!lr.approved,
            statement: String(lr.statement || lr.motivation || lr.note || "").slice(0, 200),
            createdAt: toIso(lr.createdAt),
          })),
          reports: reportsRaw.slice(0, 30).map((r) => ({
            id: r.id,
            type: r.type || "user",
            reporterName: nameForUid(r.reporterId),
            reportedUserId: r.reportedUserId || null,
            reportedUserName: nameForUid(r.reportedUserId),
            reason: String(r.reason || "").slice(0, 300),
            status: r.status || "pending",
            createdAt: toIso(r.timestamp || r.createdAt),
          })),
          feedback: feedbackRaw.slice(0, 30).map((f) => ({
            id: f.id,
            userName: nameForUid(f.userId),
            content: String(f.content || f.message || "").slice(0, 350),
            platform: f.platform || "app",
            status: f.status || "new",
            createdAt: toIso(f.createdAt),
          })),
          appRequests: appRequestsRaw.slice(0, 25).map((a) => ({
            id: a.id,
            userName: nameForUid(a.userId),
            email: a.email || "—",
            feature: a.feature || "—",
            platform: a.platform || "—",
            updatedAt: toIso(a.updatedAt),
          })),
          testerSignups: testerSignupsRaw.slice(0, 25).map((t) => ({
            id: t.id,
            email: t.email || "—",
            platform: t.platform || t.os || "—",
            status: t.status || "registered",
            createdAt: toIso(t.createdAt || t.timestamp),
          })),
          interestLeads: [
            ...emergencyInterestRaw.map((e) => ({
              id: e.id,
              kind: "Emergency Fund",
              label: e.email || nameForUid(e.userId),
              detail: e.tier || e.note || "Expressed interest",
              at: toIso(e.createdAt || e.updatedAt),
            })),
            ...liquidityInterestRaw.map((l) => ({
              id: l.id,
              kind: "Treasury / Liquidity",
              label: l.email || "—",
              detail: l.interest || "—",
              at: toIso(l.updatedAt || l.createdAt),
            })),
          ].sort((a, b) => (b.at || "").localeCompare(a.at || "")),
          listings: listingsAll.slice(0, 45),
          economy: {
            totalDspIssued,
            walletsCount,
            systemStats: systemStatsRaw.map((s) => ({ id: s.id, ...s })),
            topPointHolders: userPointsRaw.slice(0, 15).map((u) => ({
              uid: u.id,
              name: nameForUid(u.id),
              points: Number(u.totalPoints ?? u.points ?? u.balance ?? 0),
              lifetime: Number(u.lifetimeEarnings ?? u.lifetimePoints ?? u.totalPoints ?? 0),
            })),
            recentTransactions: pointsTxRaw.slice(0, 25).map((tx) => ({
              id: tx.id,
              userName: nameForUid(tx.userId || tx.uid),
              type: tx.type || tx.reason || "points",
              amount: Number(tx.amount ?? tx.points ?? 0),
              note: String(tx.description || tx.note || "").slice(0, 140),
              at: toIso(tx.timestamp || tx.createdAt),
            })),
            transfers: transfersRaw.slice(0, 20).map((tr) => ({
              id: tr.id,
              fromName: nameForUid(tr.senderId || tr.fromUid),
              toName: nameForUid(tr.recipientId || tr.toUid),
              amount: tr.amount || 0,
              status: tr.status || "pending",
              at: toIso(tr.createdAt),
            })),
            governance: governanceRaw.slice(0, 20).map((g) => ({
              id: g.id,
              title: g.title || g.proposalTitle || g.role || g.id,
              status: g.status || "active",
              votes: Number(g.totalVotes || g.votesCount || 0),
              at: toIso(g.createdAt),
            })),
          },
        },
        outreach: {
          recentLeads: leadsList.slice(0, 20),
          recentFbReplies: fbReplies.slice(0, 20).map((r) => ({
            commenterName: r.commenterName || "Member",
            messageText: String(r.messageText || "").slice(0, 140),
            homeCity: r.homeCity || "—",
            hostCity: r.hostCity || "—",
            dmOk: !!r.dmOk,
            commentReplyOk: !!r.commentReplyOk,
            repliedAt: toIso(r.repliedAt),
          })),
          founderRequests: founderRequests.slice(0, 15).map((f) => ({
            name: f.profileName || "Member",
            phoneMasked: maskPhone(f.phoneNumber),
            requestType: f.requestType || "text",
            message: String(f.message || "").slice(0, 160),
            createdAt: toIso(f.createdAt),
          })),
        },
        social: {
          counts: {
            x: xPosts.length,
            linkedin: liPosts.length,
            facebook: fbPosts.length,
            instagram: igPosts.length,
            youtube: ytPosts.length,
          },
          feed: socialFeed.slice(0, 30),
        },
        growth: {
          schedule: scheduleConfig,
          videoQueue: videoQueueRaw.slice(0, 25).map((q) => ({
            id: q.id,
            title: q.title || "Queued Video",
            vibe: q.vibe || "funny",
            isShort: q.isShort !== false,
            status: q.status || "queued",
            videoUrl: q.videoUrl || null,
            liveUrls: Array.isArray(q.liveUrls) ? q.liveUrls : [],
            slotLabel: q.slotLabel || null,
            createdAt: toIso(q.createdAt),
            publishedAt: toIso(q.publishedAt),
          })),
          discoveryRadar: radarRaw.slice(0, 25).map((r) => ({
            id: r.id,
            platform: r.platform || "youtube",
            title: r.title || "",
            channelTitle: r.channelTitle || "",
            url: r.url || null,
            query: r.query || "",
            suggestedReply: r.suggestedReply || "",
            status: r.status || "new",
            discoveredAt: toIso(r.discoveredAt),
          })),
          engagementInbox: engagementRaw.slice(0, 25).map((e) => ({
            id: e.id,
            platform: e.platform || "instagram",
            authorName: e.authorName || "Viewer",
            commentText: e.commentText || "",
            replyText: e.replyText || "",
            replied: !!e.replied,
            postUrl: e.postUrl || null,
            createdAt: toIso(e.createdAt),
          })),
          podcasts: ytPosts
            .filter((p) => p.isShort === false)
            .map((p) => ({
              videoId: p.videoId || null,
              title: p.title || "Diaspora Nearby Podcast",
              postUrl: p.postUrl || null,
              postedAt: toIso(p.postedAt),
            })),
          installClicks: {
            total: Number(installStats.total || 0),
            byPlatform: installStats.byPlatform || { android: 0, ios: 0, web: 0 },
            bySource: installStats.bySource || {},
            recent: recentInstallClicks.map((c) => ({
              src: c.src || "direct",
              platform: c.platform || "web",
              at: toIso(c.at),
            })),
          },
        },
        activityLog: activityLogs.slice(0, 40).map((a) => ({
          id: a.id,
          category: a.category || "system",
          title: a.title || "",
          details: a.details || "",
          status: a.status || "done",
          url: a.url || null,
          actor: a.actor || "agent",
          createdAt: toIso(a.createdAt),
        })),
      });
    } catch (err) {
      console.error("[gtmDashboardData] Error:", err);
      return res.status(500).json({ error: err.message });
    }
  });

/**
 * HTTPS: POST /gtmDashboardAction
 * Unified authenticated admin & growth actions.
 */
exports.gtmDashboardAction = functions
  .runWith({ timeoutSeconds: 300, memory: "1GB" })
  .https.onRequest(async (req, res) => {
    applyCors(req, res);
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });

    const authCheck = await authenticateAdminRequest(req);
    if (!authCheck.ok) return res.status(401).json({ error: authCheck.reason });

    const { action, payload = {} } = req.body || {};
    if (!action) return res.status(400).json({ error: "Missing 'action'." });

    try {
      // ── Platform Admin Actions ──
      if (action === "toggle_user_disabled") {
        const uid = String(payload.uid || "").trim();
        const disabled = Boolean(payload.disabled);
        if (!uid) return res.status(400).json({ error: "Missing uid." });
        await admin.auth().updateUser(uid, { disabled });
        await db.collection("users").doc(uid).set(
          { accountDisabled: disabled, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
          { merge: true }
        );
        await logGtmActivity({
          category: "moderation",
          title: `${disabled ? "Suspended" : "Re-enabled"} User Account (${uid.slice(0, 8)}…)`,
          details: `Admin updated Firebase Auth disabled=${disabled}.`,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, uid, disabled });
      }

      if (action === "send_user_push") {
        const uid = String(payload.uid || "").trim();
        const title = String(payload.title || "Diaspora Nearby").trim().slice(0, 100);
        const body = String(payload.body || "").trim().slice(0, 400);
        if (!uid || !body) return res.status(400).json({ error: "uid and body are required." });
        await sendPushToUser(uid, { title, body, type: "admin_message" });
        await logGtmActivity({
          category: "admin",
          title: `Sent Push Notification to ${uid.slice(0, 8)}…`,
          details: `${title}: ${body}`,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, uid });
      }

      if (action === "decide_leadership_request") {
        const requestId = String(payload.requestId || "").trim();
        const decision = String(payload.decision || "").trim().toLowerCase();
        const note = String(payload.note || "").trim().slice(0, 240);
        if (!requestId || !["approve", "reject"].includes(decision)) {
          return res.status(400).json({ error: "Provide requestId and decision ('approve' or 'reject')." });
        }
        const update =
          decision === "approve"
            ? { approved: true, decisionNote: note || "Approved via Admin Dashboard" }
            : { approved: false, status: "rejected", decisionNote: note || "Declined via Admin Dashboard" };
        await db.collection("leadershipRequests").doc(requestId).set(update, { merge: true });
        await logGtmActivity({
          category: "community",
          title: `Leadership Request ${decision === "approve" ? "Approved" : "Declined"} (${requestId.slice(0, 8)}…)`,
          details: note || `Triggered chamber appointment workflow.`,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, requestId, decision });
      }

      if (action === "resolve_report") {
        const reportId = String(payload.reportId || "").trim();
        const status = ["resolved", "dismissed", "pending"].includes(payload.status) ? payload.status : "resolved";
        if (!reportId) return res.status(400).json({ error: "Missing reportId." });
        await db.collection("reports").doc(reportId).set(
          { status, resolvedAt: admin.firestore.FieldValue.serverTimestamp(), resolvedBy: authCheck.actor },
          { merge: true }
        );
        await logGtmActivity({
          category: "moderation",
          title: `Report Marked ${status} (${reportId.slice(0, 8)}…)`,
          details: `Updated report status to ${status}.`,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, reportId, status });
      }

      if (action === "update_feedback_status") {
        const feedbackId = String(payload.feedbackId || "").trim();
        const status = ["reviewed", "resolved", "new"].includes(payload.status) ? payload.status : "reviewed";
        if (!feedbackId) return res.status(400).json({ error: "Missing feedbackId." });
        await db.collection("feedback").doc(feedbackId).set(
          { status, reviewedAt: admin.firestore.FieldValue.serverTimestamp() },
          { merge: true }
        );
        return res.status(200).json({ success: true, feedbackId, status });
      }

      if (action === "toggle_listing_visibility") {
        const allowedCollections = new Set(["marketplace_listings", "peer_listings", "real_estate_listings"]);
        const collection = String(payload.collection || "");
        const listingId = String(payload.listingId || "").trim();
        const hidden = Boolean(payload.hidden);
        if (!allowedCollections.has(collection) || !listingId) {
          return res.status(400).json({ error: "Invalid collection or listingId." });
        }
        await db.collection(collection).doc(listingId).set(
          { hidden, status: hidden ? "hidden" : "active", updatedAt: admin.firestore.FieldValue.serverTimestamp() },
          { merge: true }
        );
        await logGtmActivity({
          category: "moderation",
          title: `${hidden ? "Hid" : "Restored"} Listing (${collection})`,
          details: `Listing ${listingId} set to ${hidden ? "hidden" : "active"}.`,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, collection, listingId, hidden });
      }

      if (action === "change_admin_passkey") {
        const newPasskey = String(payload.newPasskey || "").trim();
        if (newPasskey.length < 10) {
          return res.status(400).json({ error: "New passkey must be at least 10 characters." });
        }
        await db.collection("_internalConfig").doc("gtmMonitor").set(
          {
            passkeyHash: stableHash(newPasskey),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        await logGtmActivity({
          category: "security",
          title: "Founder Admin Passkey Updated",
          details: "Updated SHA-256 passkey hash for Unified Admin Dashboard.",
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true });
      }

      // ── GTM, Growth & Media Engine Actions ──
      if (action === "set_beachhead") {
        const beachheadCity = String(payload.beachheadCity || "Houston").trim().slice(0, 60);
        const beachheadCountry = String(payload.beachheadCountry || "Tanzania").trim().slice(0, 60);
        const densityTarget = Math.max(10, Math.min(10000, Number(payload.densityTarget || 100)));

        await db.collection("_gtmControl").doc("mission").set(
          {
            beachheadCity,
            beachheadCountry,
            densityTarget,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        await logGtmActivity({
          category: "strategy",
          title: `Beachhead Target Set: ${beachheadCountry} → ${beachheadCity}`,
          details: `Density goal set to ${densityTarget} local members.`,
          actor: authCheck.actor,
        });

        return res.status(200).json({ success: true, beachheadCity, beachheadCountry, densityTarget });
      }

      if (action === "trigger_social_broadcast") {
        const socialMedia = require("./social_media");
        const corridor = payload.corridor || "tz_abroad";
        const topic = payload.topic || null;
        const result = await socialMedia.executeDailySocialPublication({ corridor, topic });

        await logGtmActivity({
          category: "social",
          title: `Social Broadcast Executed (${corridor})`,
          details: `Published nearby-discovery content across configured channels.`,
          actor: authCheck.actor,
        });

        return res.status(200).json({ success: true, result });
      }

      if (action === "poll_fb_comments") {
        const outreachBot = require("./outreach_bot");
        const result = await outreachBot.pollFacebookPageComments({ limitPosts: 15 });
        return res.status(200).json({ success: true, result });
      }

      if (action === "generate_viral_video_script") {
        const socialMedia = require("./social_media");
        await socialMedia.ensureSocialConfigEnv();
        const youtube = require("./youtube_automation");
        const topic =
          payload.topic ||
          "POV: Hearing someone speak your home language at a grocery store abroad and discovering 15 compatriots live 5 minutes away";
        const script = await youtube.generateYouTubeShortContent({ topic });

        await logGtmActivity({
          category: "video",
          title: `Viral Short Script Generated: ${script.title || "15-30s Nearby Video"}`,
          details: script.hook || topic,
          actor: authCheck.actor,
        });

        return res.status(200).json({ success: true, script });
      }

      if (action === "publish_viral_video") {
        const videoUrl = String(payload.videoUrl || "").trim();
        const title = String(payload.title || "Find Your People Nearby").trim();
        const caption = String(payload.caption || "").trim();
        const targets = Array.isArray(payload.targets) ? payload.targets : ["facebook", "instagram", "youtube"];

        if (!videoUrl || !caption) {
          return res.status(400).json({ error: "videoUrl and caption are required." });
        }

        const socialMedia = require("./social_media");
        await socialMedia.ensureSocialConfigEnv();
        const metaPublisher = require("./meta_publisher");
        const results = {};

        if (targets.includes("facebook")) {
          try {
            const fbRes = await metaPublisher.postVideoToFacebookPage({ videoUrl, title, description: caption });
            results.facebook = fbRes;
            await db.collection("_socialFacebookPosts").add({
              postId: fbRes.videoId,
              postUrl: fbRes.postUrl,
              videoUrl,
              text: caption,
              mediaType: "VIDEO",
              postedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
          } catch (fbErr) {
            results.facebook = { error: fbErr.response?.data?.error?.message || fbErr.message };
          }
        }

        if (targets.includes("instagram")) {
          try {
            const igRes = await metaPublisher.postReelToInstagram({ videoUrl, caption });
            results.instagram = igRes;
            await db.collection("_socialInstagramPosts").add({
              mediaId: igRes.mediaId,
              postUrl: igRes.postUrl,
              videoUrl,
              caption,
              mediaType: "REELS",
              postedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
          } catch (igErr) {
            results.instagram = { error: igErr.response?.data?.error?.message || igErr.message };
          }
        }

        if (targets.includes("linkedin")) {
          try {
            results.linkedin = await socialMedia.postVideoToLinkedIn({ videoUrl, title, text: caption, postToOrg: true });
          } catch (liErr) {
            results.linkedin = { error: liErr.response?.data?.message || liErr.message };
          }
        }

        if (targets.includes("youtube")) {
          try {
            const yt = require("./youtube_automation");
            const isShort = payload.isShort !== false;
            const ytRes = await yt.uploadVideoFromUrl({
              videoUrl,
              title,
              description: caption,
              tags: Array.isArray(payload.tags) ? payload.tags : [],
              isShort,
              privacyStatus: "public",
            });
            results.youtube = ytRes;
            await db.collection("_socialYouTubePosts").add({
              videoId: ytRes.videoId,
              postUrl: ytRes.videoUrl,
              title: ytRes.title,
              isShort,
              videoUrl,
              postedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
          } catch (ytErr) {
            results.youtube = { error: ytErr.response?.data?.error?.message || ytErr.message };
          }
        }

        const publishedLinks = [
          results.facebook?.postUrl,
          results.instagram?.postUrl,
          results.youtube?.videoUrl,
          results.linkedin?.personal?.postUrl,
          results.linkedin?.organization?.postUrl,
        ].filter(Boolean);

        await logGtmActivity({
          category: "video",
          title: `Viral Video Published: ${title}`,
          details: `Published to ${publishedLinks.length} channel(s): ${publishedLinks.join(" | ") || JSON.stringify(results).slice(0, 300)}`,
          status: publishedLinks.length > 0 ? "done" : "warning",
          url: publishedLinks[0] || videoUrl,
          actor: authCheck.actor,
        });

        return res.status(200).json({ success: publishedLinks.length > 0, videoUrl, results });
      }

      if (action === "run_engagement_now") {
        const growthEngine = require("./growth_engine");
        const result = await growthEngine.executeEngagementSweep();
        return res.status(200).json({ success: true, result });
      }

      if (action === "run_radar_now") {
        const growthEngine = require("./growth_engine");
        const result = await growthEngine.executeDiscoveryRadarSweep({ maxQueries: Number(payload.maxQueries || 3) });
        return res.status(200).json({ success: true, result });
      }

      if (action === "enqueue_video") {
        const growthEngine = require("./growth_engine");
        const queued = await growthEngine.enqueueViralVideo(payload);
        await logGtmActivity({
          category: "video",
          title: `Queued (${queued.vibe}): ${queued.title}`,
          details: `Scheduled for automated multi-platform drop (${queued.targets.join(", ")}).`,
          url: queued.videoUrl,
          actor: authCheck.actor,
        });
        return res.status(200).json({ success: true, queued });
      }

      if (action === "publish_next_queued") {
        const growthEngine = require("./growth_engine");
        const result = await growthEngine.publishNextQueuedVideo({
          preferredVibe: payload.vibe || null,
          slotLabel: payload.slotLabel || "Manual Queue Drop",
          allowFallbackCard: payload.allowFallbackCard !== false,
        });
        return res.status(200).json({ success: true, result });
      }

      if (action === "mark_radar_engaged") {
        const radarId = String(payload.id || "").trim();
        if (!radarId) return res.status(400).json({ error: "Missing radar item id." });
        await db.collection("_discoveryRadar").doc(radarId).set(
          { status: "engaged", engagedAt: admin.firestore.FieldValue.serverTimestamp() },
          { merge: true }
        );
        return res.status(200).json({ success: true, id: radarId });
      }

      if (action === "update_schedule_config") {
        const enabled = payload.enabled !== false;
        const postsPerDay = Math.max(1, Math.min(5, Number(payload.postsPerDay || 3)));
        const update = {
          enabled,
          postsPerDay,
          ...(Array.isArray(payload.slots) ? { slots: payload.slots } : {}),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        await db.collection("_gtmControl").doc("schedule").set(update, { merge: true });
        return res.status(200).json({ success: true, schedule: update });
      }

      if (action === "log_activity") {
        const logged = await logGtmActivity({
          category: payload.category || "campaign",
          title: payload.title || "Campaign Update",
          details: payload.details || "",
          status: payload.status || "done",
          url: payload.url || null,
          actor: payload.actor || authCheck.actor,
        });
        return res.status(200).json({ success: true, logged });
      }

      return res.status(400).json({ error: `Unsupported action: ${action}` });
    } catch (err) {
      console.error(`[gtmDashboardAction:${action}] Error:`, err);
      return res.status(500).json({ error: err.message });
    }
  });

module.exports = {
  gtmDashboardData: exports.gtmDashboardData,
  gtmDashboardAction: exports.gtmDashboardAction,
  logGtmActivity,
};
