/* ═══════════════════════════════════════════════════════
   DIASPORA NEARBY — UNIFIED ALL-IN-ONE ADMIN DASHBOARD
   ═══════════════════════════════════════════════════════ */

const API_BASE = "https://us-central1-diaspora-nearby-a3dac.cloudfunctions.net";
const DATA_URL = `${API_BASE}/gtmDashboardData`;
const ACTION_URL = `${API_BASE}/gtmDashboardAction`;
const STORAGE_KEY = "dn_gtm_monitor_key";

let adminKey = localStorage.getItem(STORAGE_KEY) || "";
let latestData = null;
let autoRefreshEnabled = true;
let refreshTimer = null;
let activeDensityTab = "corridors";
let activeUserFilter = "all";
let activeListingFilter = "all";

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 3600);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtRelative(iso) {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString();
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add("open");
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove("open");
}

async function apiGetDashboard() {
  const res = await fetch(DATA_URL, {
    method: "GET",
    headers: { "X-Admin-Key": adminKey },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiRunAction(action, payload = {}) {
  const res = await fetch(ACTION_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey,
    },
    body: JSON.stringify({ action, payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function renderDashboard(data) {
  latestData = data;
  const { mission, kpis, charts, outreach, social, activityLog } = data;
  const platform = data.platform || {};
  const growth = data.growth || {};
  const eco = platform.economy || {};

  document.getElementById("last-updated").textContent =
    `Live · Updated ${new Date(data.generatedAt).toLocaleTimeString()}`;

  // Sidebar live pill counts
  document.getElementById("nav-count-users").textContent = kpis.totalAuthUsers || 0;
  document.getElementById("nav-count-communities").textContent =
    (kpis.communitiesTotal || 0) + (kpis.chambersTotal || 0);
  const modTotal = (kpis.openReports || 0) + (kpis.pendingLeadership || 0) + (kpis.openFeedback || 0);
  const modPill = document.getElementById("nav-count-mod");
  modPill.textContent = modTotal;
  modPill.classList.toggle("alert", modTotal > 0);
  document.getElementById("nav-count-listings").textContent = kpis.listingsTotal || 0;
  document.getElementById("nav-count-growth").textContent = (growth.videoQueue || []).filter((v) => v.status === "queued").length;

  // Overview KPIs
  const city = mission.beachheadCity || "Houston";
  const country = mission.beachheadCountry || "Tanzania";
  const target = mission.densityTarget || 100;
  const pct = Math.min(100, Math.round(((mission.beachheadCount || 0) / target) * 100));

  document.getElementById("beachhead-pill-label").textContent = `Target: ${country} → ${city}`;
  document.getElementById("live-city-link").href =
    `https://diasporanearby.com/invite?city=${encodeURIComponent(city)}&from=${encodeURIComponent(country)}`;

  document.getElementById("kpi-total-users").textContent = fmtNum(kpis.totalAuthUsers);
  document.getElementById("kpi-profiles-sub").textContent =
    `${kpis.completedProfiles} profiles ready (${kpis.profileCompletionRate}%)`;

  document.getElementById("kpi-new-signups").textContent = `${kpis.signups24h} / ${kpis.signups7d}`;
  document.getElementById("kpi-signups-30d").textContent = `Last 30 days: ${kpis.signups30d}`;

  document.getElementById("kpi-communities").textContent =
    `${kpis.communitiesTotal || 0} / ${kpis.chambersTotal || 0}`;
  document.getElementById("kpi-communities-sub").textContent =
    `Events: ${kpis.eventsTotal || 0} · Chats: ${kpis.chatsTotal || 0}`;

  document.getElementById("kpi-mod-open").textContent = modTotal;
  document.getElementById("kpi-mod-sub").textContent =
    `Reports: ${kpis.openReports || 0} · Leadership: ${kpis.pendingLeadership || 0} · Feedback: ${kpis.openFeedback || 0}`;

  document.getElementById("kpi-listings").textContent = fmtNum(kpis.listingsTotal);
  document.getElementById("kpi-dsp").textContent = fmtNum(kpis.totalDspIssued);
  document.getElementById("kpi-wallets-sub").textContent = `Smart Wallets: ${kpis.walletsTotal || 0}`;

  document.getElementById("kpi-social-total").textContent = fmtNum(kpis.socialPostsTotal);
  document.getElementById("kpi-social-breakdown").textContent =
    `YT: ${social.counts.youtube || 0} · FB: ${social.counts.facebook} · IG: ${social.counts.instagram} · LI: ${social.counts.linkedin}`;

  document.getElementById("kpi-beachhead-title").textContent = `${city} Density`;
  document.getElementById("kpi-beachhead-count").textContent = `${mission.beachheadCount} / ${target}`;
  document.getElementById("kpi-beachhead-bar").style.width = `${pct}%`;

  // 14-day signup velocity chart
  const chartEl = document.getElementById("signup-chart");
  const maxVal = Math.max(1, ...charts.dailySignups.map((d) => d.count));
  chartEl.innerHTML = charts.dailySignups
    .map((d) => {
      const h = Math.max(4, Math.round((d.count / maxVal) * 96));
      return `
        <div class="bar-col" title="${d.date}: ${d.count} signup(s)">
          <div class="bar-num">${d.count || ""}</div>
          <div class="bar-fill" style="height:${h}px"></div>
          <div class="bar-day">${d.date.slice(5)}</div>
        </div>`;
    })
    .join("");

  renderDensityList();

  // Overview Activity Log
  document.getElementById("overview-activity-list").innerHTML = activityLog.length
    ? activityLog
        .map(
          (a) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="font-weight:700;">${escapeHtml(a.title)}</div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="badge ${a.status === "warning" ? "orange" : "sage"}">${escapeHtml(a.category)}</span>
              <span class="muted">${fmtRelative(a.createdAt)}</span>
            </div>
          </div>
          ${a.details ? `<div class="muted">${escapeHtml(a.details)}</div>` : ""}
          ${a.url ? `<div><a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">Open link →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No activity logged yet.</div>`;

  // 2. Users Directory
  renderUsersDirectory();

  // 3. Communities, Chambers, Leadership Requests, Events
  const lr = platform.leadershipRequests || [];
  const pendingLr = lr.filter((r) => r.status === "pending").length;
  document.getElementById("leadership-badge").textContent = `${pendingLr} pending`;
  document.getElementById("leadership-list").innerHTML = lr.length
    ? lr
        .map(
          (r) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="font-weight:700;">${escapeHtml(r.userName)} → <span style="color:var(--orange)">${escapeHtml(r.role)}</span></div>
            <span class="badge ${r.status === "approved" ? "wa" : r.status === "rejected" ? "danger" : "orange"}">${escapeHtml(r.status)}</span>
          </div>
          <div class="muted">Chamber: ${escapeHtml(r.chamberName)} · ${fmtRelative(r.createdAt)}</div>
          ${r.statement ? `<div class="muted">"${escapeHtml(r.statement)}"</div>` : ""}
          ${
            r.status === "pending"
              ? `<div style="display:flex;gap:8px;margin-top:4px;">
                  <button class="pill-btn primary sm" onclick="decideLeadership(${JSON.stringify(r.id)}, 'approve')">Approve Appointment</button>
                  <button class="pill-btn danger sm" onclick="decideLeadership(${JSON.stringify(r.id)}, 'reject')">Decline</button>
                </div>`
              : ""
          }
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No chamber leadership requests yet.</div>`;

  const chambers = platform.chambers || [];
  document.getElementById("chambers-list").innerHTML = chambers.length
    ? chambers
        .map(
          (c) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(c.name)}</div>
            <div class="muted">Corridor: ${escapeHtml(c.corridor)} · Council seats filled: ${c.councilCount}</div>
          </div>
          <span class="badge sage">${c.memberCount} members</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No corridor chambers found.</div>`;

  const communities = platform.communities || [];
  document.getElementById("communities-list").innerHTML = communities.length
    ? communities
        .map(
          (c) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(c.name)}</div>
            <div class="muted">${escapeHtml(c.type)} · ${escapeHtml(c.country)} · ${escapeHtml(c.city)}</div>
          </div>
          <span class="badge info">${c.memberCount} members</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No communities created yet.</div>`;

  const events = platform.events || [];
  document.getElementById("events-list").innerHTML = events.length
    ? events
        .map(
          (ev) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(ev.title)}</div>
            <div class="muted">${escapeHtml(ev.city)} · Host: ${escapeHtml(ev.hostName)} · ${ev.startTime ? new Date(ev.startTime).toLocaleDateString() : "TBD"}</div>
          </div>
          <span class="badge wa">${ev.attendeesCount} going</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No events scheduled yet.</div>`;

  // 4. Moderation & Inbox
  const reports = platform.reports || [];
  document.getElementById("reports-list").innerHTML = reports.length
    ? reports
        .map(
          (r) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="font-weight:700;">[${escapeHtml(r.type)}] ${escapeHtml(r.reportedUserName)}</div>
            <span class="badge ${r.status === "pending" ? "danger" : "sage"}">${escapeHtml(r.status)}</span>
          </div>
          <div class="muted">Reported by ${escapeHtml(r.reporterName)} · ${fmtRelative(r.createdAt)}</div>
          <div>${escapeHtml(r.reason)}</div>
          ${
            r.status === "pending"
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
                  <button class="pill-btn primary sm" onclick="resolveReport(${JSON.stringify(r.id)}, 'resolved')">Mark Resolved</button>
                  <button class="pill-btn sm" onclick="resolveReport(${JSON.stringify(r.id)}, 'dismissed')">Dismiss</button>
                  ${r.reportedUserId ? `<button class="pill-btn danger sm" onclick="toggleUserDisabled(${JSON.stringify(r.reportedUserId)}, true)">Suspend Reported User</button>` : ""}
                </div>`
              : ""
          }
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">All clear — zero abuse reports.</div>`;

  const feedbackItems = [
    ...(outreach.founderRequests || []).map((f) => ({
      id: null,
      kind: "1-on-1 Concierge",
      author: `${f.name} (${f.phoneMasked})`,
      body: f.message,
      status: f.requestType,
      at: f.createdAt,
    })),
    ...(platform.feedback || []).map((f) => ({
      id: f.id,
      kind: `Feedback (${f.platform})`,
      author: f.userName,
      body: f.content,
      status: f.status,
      at: f.createdAt,
    })),
  ];
  document.getElementById("feedback-list").innerHTML = feedbackItems.length
    ? feedbackItems
        .map(
          (f) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(f.author)} <span class="badge info">${escapeHtml(f.kind)}</span></div>
            <span class="badge ${f.status === "new" ? "orange" : "sage"}">${escapeHtml(f.status)}</span>
          </div>
          <div>${escapeHtml(f.body)}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="muted">${fmtRelative(f.at)}</span>
            ${f.id && f.status === "new" ? `<button class="pill-btn sm" onclick="markFeedbackReviewed(${JSON.stringify(f.id)})">Mark Reviewed</button>` : ""}
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No user feedback or 1-on-1 requests yet.</div>`;

  const testersAndReqs = [
    ...(platform.appRequests || []).map((a) => ({
      title: `Feature: ${a.feature}`,
      sub: `${a.userName} (${a.email}) · ${a.platform}`,
      badge: "Request",
      at: a.updatedAt,
    })),
    ...(platform.testerSignups || []).map((t) => ({
      title: t.email,
      sub: `Beta Tester · ${t.platform}`,
      badge: t.status || "Tester",
      at: t.createdAt,
    })),
  ];
  document.getElementById("testers-requests-list").innerHTML = testersAndReqs.length
    ? testersAndReqs
        .map(
          (item) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(item.title)}</div>
            <div class="muted">${escapeHtml(item.sub)} · ${fmtRelative(item.at)}</div>
          </div>
          <span class="badge sage">${escapeHtml(item.badge)}</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No app requests or tester signups found.</div>`;

  const interestLeads = platform.interestLeads || [];
  document.getElementById("interest-leads-list").innerHTML = interestLeads.length
    ? interestLeads
        .map(
          (l) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(l.label)}</div>
            <div class="muted">${escapeHtml(l.detail)} · ${fmtRelative(l.at)}</div>
          </div>
          <span class="badge orange">${escapeHtml(l.kind)}</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No emergency fund or treasury interest entries yet.</div>`;

  // 5. Marketplace & Listings
  renderListings();

  // 6. Economy, Governance & Trust
  document.getElementById("eco-dsp").textContent = fmtNum(eco.totalDspIssued);
  document.getElementById("eco-wallets").textContent = fmtNum(eco.walletsCount);
  document.getElementById("eco-qr").textContent = fmtNum(kpis.qrHandshakesTotal);
  document.getElementById("eco-prox").textContent = fmtNum(kpis.proximityEventsTotal);

  const leaders = eco.topPointHolders || [];
  document.getElementById("eco-leaders-list").innerHTML = leaders.length
    ? leaders
        .map(
          (u, idx) => `
        <div class="list-row">
          <div style="font-weight:700;">#${idx + 1} ${escapeHtml(u.name)}</div>
          <span class="badge orange">${fmtNum(u.points)} DSP</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No DSP point holders yet.</div>`;

  const txs = eco.recentTransactions || [];
  document.getElementById("eco-tx-list").innerHTML = txs.length
    ? txs
        .map(
          (tx) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(tx.userName)} <span class="muted">· ${escapeHtml(tx.type)}</span></div>
            <div class="muted">${escapeHtml(tx.note || "DSP ledger entry")} · ${fmtRelative(tx.at)}</div>
          </div>
          <span class="badge ${tx.amount >= 0 ? "wa" : "danger"}">${tx.amount >= 0 ? "+" : ""}${fmtNum(tx.amount)}</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No DSP transactions yet.</div>`;

  const govs = eco.governance || [];
  document.getElementById("eco-gov-list").innerHTML = govs.length
    ? govs
        .map(
          (g) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(g.title)}</div>
            <div class="muted">${g.votes} votes · ${fmtRelative(g.at)}</div>
          </div>
          <span class="badge info">${escapeHtml(g.status)}</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No governance proposals yet.</div>`;

  const transfers = eco.transfers || [];
  document.getElementById("eco-transfers-list").innerHTML = transfers.length
    ? transfers
        .map(
          (tr) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(tr.fromName)} → ${escapeHtml(tr.toName)}</div>
            <div class="muted">${fmtRelative(tr.at)}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <span class="badge sage">${fmtNum(tr.amount)}</span>
            <span class="badge">${escapeHtml(tr.status)}</span>
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No peer transfers yet.</div>`;

  // 7. Growth, Media & Discovery Radar
  const ic = growth.installClicks || { total: 0, byPlatform: {}, bySource: {} };
  const goTotalEl = document.getElementById("go-clicks-total");
  if (goTotalEl) {
    goTotalEl.textContent = `${fmtNum(ic.total || 0)} smart taps`;
    document.getElementById("go-clicks-android").textContent = fmtNum(ic.byPlatform?.android || 0);
    document.getElementById("go-clicks-ios").textContent = fmtNum(ic.byPlatform?.ios || 0);
    document.getElementById("go-clicks-web").textContent = fmtNum(ic.byPlatform?.web || 0);
    const srcEntries = Object.entries(ic.bySource || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
    document.getElementById("go-sources-list").innerHTML = srcEntries.length
      ? srcEntries
          .map(
            ([src, count]) => `
          <div class="list-row">
            <div style="font-weight:700;"><code>/go?src=${escapeHtml(src)}</code></div>
            <span class="badge sage">${fmtNum(count)} clicks</span>
          </div>`
          )
          .join("")
      : `<div class="muted" style="padding:8px;">Smart OS redirect live at <code>diasporanearby.com/go</code> — clicks from YouTube, IG, FB &amp; TikTok appear here in real time.</div>`;
  }

  const sched = growth.schedule || { enabled: true, postsPerDay: 3 };
  const schedBadge = document.getElementById("schedule-status-badge");
  schedBadge.textContent = `${sched.postsPerDay || 3}x/Day Schedule: ${sched.enabled ? "ON" : "PAUSED"}`;
  schedBadge.className = `badge ${sched.enabled ? "wa" : "orange"}`;

  const radarItems = growth.discoveryRadar || [];
  document.getElementById("radar-list").innerHTML = radarItems.length
    ? radarItems
        .map(
          (r) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(r.title)}</div>
            <span class="badge ${r.status === "engaged" ? "sage" : "orange"}">${escapeHtml(r.status)}</span>
          </div>
          <div class="muted">${escapeHtml(r.channelTitle)} · ${fmtRelative(r.discoveredAt)}</div>
          <div class="copy-box">${escapeHtml(r.suggestedReply)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <button class="pill-btn primary sm" onclick="copyText(${JSON.stringify(r.suggestedReply || "")})">Copy Warm Reply</button>
            ${r.url ? `<a class="pill-btn sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">Open Video →</a>` : ""}
            ${r.status !== "engaged" ? `<button class="pill-btn sm" onclick="markRadarEngaged(${JSON.stringify(r.id)})">Mark Engaged</button>` : ""}
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">Click "Scour Discussions Now" to populate trending diaspora videos.</div>`;

  const inboxItems = growth.engagementInbox || [];
  document.getElementById("engagement-inbox-list").innerHTML = inboxItems.length
    ? inboxItems
        .map(
          (e) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(e.authorName)} <span class="badge info">${escapeHtml(e.platform)}</span></div>
            <span class="badge ${e.replied ? "wa" : "orange"}">${e.replied ? "Auto-Replied" : "Draft Ready"}</span>
          </div>
          <div class="muted">"${escapeHtml(e.commentText)}"</div>
          <div style="font-size:12.5px;color:#b7e4c7;">Reply: ${escapeHtml(e.replyText)}</div>
          ${e.postUrl ? `<div><a href="${escapeHtml(e.postUrl)}" target="_blank" rel="noopener">Open comment →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">24/7 sweep runs every 2 hours across FB Page, IG Reels &amp; YouTube.</div>`;

  const queueItems = growth.videoQueue || [];
  document.getElementById("video-queue-list").innerHTML = queueItems.length
    ? queueItems
        .map(
          (q) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(q.title)}</div>
            <div style="display:flex;gap:6px;">
              <span class="badge orange">${escapeHtml(q.vibe)}</span>
              <span class="badge ${q.status === "published" ? "wa" : "info"}">${escapeHtml(q.status)}</span>
            </div>
          </div>
          <div class="muted">${q.slotLabel ? escapeHtml(q.slotLabel) + " · " : ""}${fmtRelative(q.publishedAt || q.createdAt)}</div>
          ${q.liveUrls && q.liveUrls.length ? `<div><a href="${escapeHtml(q.liveUrls[0])}" target="_blank" rel="noopener">Open live post →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No videos queued yet.</div>`;

  const podcasts = growth.podcasts || [];
  document.getElementById("podcasts-list").innerHTML = podcasts.length
    ? podcasts
        .map(
          (p) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(p.title)}</div>
            <span class="badge sage">16:9 YouTube</span>
          </div>
          <div class="muted">Published ${fmtRelative(p.postedAt)}</div>
          ${p.postUrl ? `<div><a href="${escapeHtml(p.postUrl)}" target="_blank" rel="noopener">Watch Full Podcast →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No long-form podcasts recorded yet.</div>`;

  document.getElementById("leads-list").innerHTML = (outreach.recentLeads || []).length
    ? outreach.recentLeads
        .map(
          (l) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(l.name)} <span class="muted">${escapeHtml(l.phoneMasked)}</span></div>
            <div class="muted">${escapeHtml(l.city)} · ${escapeHtml(l.source)}</div>
          </div>
          <span class="badge ${l.status === "converted" ? "wa" : "info"}">${escapeHtml(l.status)}</span>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No WA/web leads captured yet.</div>`;

  document.getElementById("fb-replies-list").innerHTML = (outreach.recentFbReplies || []).length
    ? outreach.recentFbReplies
        .map(
          (r) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div style="font-weight:700;">${escapeHtml(r.commenterName)} (${escapeHtml(r.homeCity)} → ${escapeHtml(r.hostCity)})</div>
            <span class="badge ${r.dmOk ? "wa" : "info"}">${r.dmOk ? "DM Sent" : "Replied"}</span>
          </div>
          <div class="muted">${escapeHtml(r.messageText)} · ${fmtRelative(r.repliedAt)}</div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No Facebook comment-to-DM replies yet.</div>`;

  document.getElementById("social-list").innerHTML = social.feed.length
    ? social.feed
        .map(
          (p) => `
        <div class="list-row-col">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="badge info">${escapeHtml(p.platform)}</span>
            <span class="muted">${fmtRelative(p.postedAt)}</span>
          </div>
          <div>${escapeHtml(p.text)}</div>
          ${p.url ? `<div><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">View live post →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No published social posts yet.</div>`;

  if (typeof lucide !== "undefined") lucide.createIcons();
}

function renderDensityList() {
  if (!latestData) return;
  const { density, mission } = latestData;
  const target = mission.densityTarget || 100;
  const rows =
    activeDensityTab === "cities"
      ? density.topHostCities
      : activeDensityTab === "countries"
      ? density.topHomeCountries
      : density.topCorridors;

  document.getElementById("density-list").innerHTML = rows.length
    ? rows
        .map((r) => {
          const pct = Math.min(100, Math.round((r.count / target) * 100));
          return `
          <div class="list-row-col">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-weight:700;">${escapeHtml(r.label)}</span>
              <span class="badge sage">${r.count}</span>
            </div>
            <div class="progress-track" style="margin-top:4px;"><div class="progress-fill" style="width:${Math.max(4, pct)}%"></div></div>
          </div>`;
        })
        .join("")
    : `<div class="muted" style="padding:12px;">No location data yet.</div>`;
}

function renderUsersDirectory() {
  if (!latestData) return;
  const q = (document.getElementById("user-search-input")?.value || "").trim().toLowerCase();
  const list = (latestData.usersDirectory || []).filter((u) => {
    if (activeUserFilter === "complete" && !u.profileComplete) return false;
    if (activeUserFilter === "incomplete" && u.profileComplete) return false;
    if (activeUserFilter === "disabled" && !u.disabled) return false;
    if (activeUserFilter === "admin" && !u.isAdmin) return false;
    if (q) {
      const hay = `${u.name} ${u.homeCountry} ${u.hostCity} ${u.hostCountry} ${u.email || ""} ${u.uid}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById("users-summary-badge").textContent = `${list.length} shown`;
  document.getElementById("users-directory-list").innerHTML = list.length
    ? list
        .map(
          (u) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">
              ${escapeHtml(u.name)}
              <span class="muted">(${escapeHtml(u.phoneMasked)})</span>
              ${u.isAdmin ? `<span class="badge orange">Admin</span>` : ""}
              ${u.disabled ? `<span class="badge danger">Suspended</span>` : ""}
            </div>
            <div class="muted">
              ${escapeHtml(u.homeCountry)} → ${escapeHtml(u.hostCity)}${u.hostCountry ? `, ${escapeHtml(u.hostCountry)}` : ""}
              · ${fmtNum(u.dspPoints)} DSP · Trust ${u.trustScore} · Joined ${fmtRelative(u.createdAt)}
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="badge ${u.profileComplete ? "sage" : "orange"}">${u.profileComplete ? "Ready" : "OTP Only"}</span>
            <button class="pill-btn sm" onclick="inspectUser(${JSON.stringify(u.uid)})">Inspect</button>
            <button class="pill-btn info sm" onclick="openPushModal(${JSON.stringify(u.uid)}, ${JSON.stringify(u.name)})">Push</button>
            <button class="pill-btn ${u.disabled ? "primary" : "danger"} sm" onclick="toggleUserDisabled(${JSON.stringify(u.uid)}, ${!u.disabled})">${u.disabled ? "Restore" : "Suspend"}</button>
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No matching users found.</div>`;
}

function renderListings() {
  if (!latestData) return;
  const all = (latestData.platform && latestData.platform.listings) || [];
  const filtered = all.filter((l) => {
    if (activeListingFilter === "all") return true;
    if (activeListingFilter === "reported") return l.reportCount > 0;
    return l.type === activeListingFilter;
  });

  document.getElementById("listings-list").innerHTML = filtered.length
    ? filtered
        .map(
          (l) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(l.title)} <span class="badge info">${escapeHtml(l.type)}</span></div>
            <div class="muted">By ${escapeHtml(l.sellerName)} · ${escapeHtml(l.city)} · ${escapeHtml(l.price)} · Reports: ${l.reportCount} · ${fmtRelative(l.createdAt)}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <span class="badge ${l.status === "hidden" ? "danger" : "sage"}">${escapeHtml(l.status)}</span>
            <button class="pill-btn ${l.status === "hidden" ? "primary" : "danger"} sm" onclick="toggleListingVisibility(${JSON.stringify(l.collection)}, ${JSON.stringify(l.id)}, ${l.status !== "hidden"})">${l.status === "hidden" ? "Restore" : "Hide"}</button>
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No listings in this category.</div>`;
}

// ── Global Action Handlers ──
window.copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied to clipboard!");
  } catch (_e) {
    showToast("Copy failed — select manually.");
  }
};

window.inspectUser = (uid) => {
  const u = (latestData?.usersDirectory || []).find((x) => x.uid === uid);
  if (!u) return;
  document.getElementById("output-modal-title").textContent = `User Profile — ${u.name}`;
  document.getElementById("output-modal-body").innerHTML = `
    <div class="copy-box">UID: ${escapeHtml(u.uid)}
Name: ${escapeHtml(u.name)}
Phone: ${escapeHtml(u.phoneMasked)}
Email: ${escapeHtml(u.email || "—")}
Home: ${escapeHtml(u.homeCountry)}${u.homeRegion ? ` (${escapeHtml(u.homeRegion)})` : ""}
Host: ${escapeHtml(u.hostCity)}${u.hostCountry ? `, ${escapeHtml(u.hostCountry)}` : ""}
Status: ${u.disabled ? "SUSPENDED" : "ACTIVE"} · Admin: ${u.isAdmin ? "YES" : "NO"} · PoH Verified: ${u.pohVerified ? "YES" : "NO"}
DSP Points: ${fmtNum(u.dspPoints)} · Trust Score: ${u.trustScore}
Smart Wallet: ${escapeHtml(u.walletAddress || "Not deployed")}
Joined: ${escapeHtml(u.createdAt || "—")}
Last Sign-In: ${escapeHtml(u.lastSignInAt || "—")}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <button class="pill-btn info" onclick="openPushModal(${JSON.stringify(u.uid)}, ${JSON.stringify(u.name)})">Send Push Notification</button>
      <button class="pill-btn ${u.disabled ? "primary" : "danger"}" onclick="toggleUserDisabled(${JSON.stringify(u.uid)}, ${!u.disabled})">${u.disabled ? "Restore Account" : "Suspend Account"}</button>
    </div>
  `;
  openModal("output-modal");
};

window.openPushModal = (uid, name) => {
  document.getElementById("output-modal-title").textContent = `Send Push to ${name}`;
  document.getElementById("output-modal-body").innerHTML = `
    <input id="push-title" value="Message from Diaspora Nearby" placeholder="Notification title...">
    <textarea id="push-body" rows="3" placeholder="Write a warm note to this user..."></textarea>
    <button class="pill-btn primary" id="btn-send-push-confirm" type="button" style="width:100%;justify-content:center;padding:12px;">Send Push Notification</button>
  `;
  document.getElementById("btn-send-push-confirm").addEventListener("click", async () => {
    const btn = document.getElementById("btn-send-push-confirm");
    btn.disabled = true;
    try {
      await apiRunAction("send_user_push", {
        uid,
        title: document.getElementById("push-title").value.trim(),
        body: document.getElementById("push-body").value.trim(),
      });
      closeModal("output-modal");
      showToast("Push notification sent!");
      await refreshNow(true);
    } catch (err) {
      showToast(`Push failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
  openModal("output-modal");
};

window.toggleUserDisabled = async (uid, disabled) => {
  try {
    await apiRunAction("toggle_user_disabled", { uid, disabled });
    showToast(disabled ? "User suspended." : "User restored!");
    closeModal("output-modal");
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

window.decideLeadership = async (requestId, decision) => {
  try {
    await apiRunAction("decide_leadership_request", { requestId, decision });
    showToast(`Leadership request ${decision}d!`);
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

window.resolveReport = async (reportId, status) => {
  try {
    await apiRunAction("resolve_report", { reportId, status });
    showToast(`Report marked ${status}.`);
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

window.markFeedbackReviewed = async (feedbackId) => {
  try {
    await apiRunAction("update_feedback_status", { feedbackId, status: "reviewed" });
    showToast("Feedback marked reviewed!");
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

window.toggleListingVisibility = async (collection, listingId, hidden) => {
  try {
    await apiRunAction("toggle_listing_visibility", { collection, listingId, hidden });
    showToast(hidden ? "Listing hidden." : "Listing restored.");
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

window.markRadarEngaged = async (id) => {
  try {
    await apiRunAction("mark_radar_engaged", { id });
    showToast("Marked engaged!");
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

function showRollCallKitModal() {
  const city = latestData?.mission?.beachheadCity || "Houston";
  const country = latestData?.mission?.beachheadCountry || "Tanzania";
  const cityUrl = `https://diasporanearby.com/invite?city=${encodeURIComponent(city)}&from=${encodeURIComponent(country)}`;
  const fbPost =
    `🌍 ${city} Neighbor Roll Call for people from ${country}! 📍\n\n` +
    `Drop your neighborhood + hometown back in ${country} below — so many of us live 10 minutes apart and walk past each other at the grocery store without knowing!\n\n` +
    `(Comment "MAP" if you want the link to our free ${city} Neighbor Finder!)`;
  const waMsg =
    `Love seeing how close we all live in ${city}! 🙌 Join Diaspora Nearby (free app) to discover and connect with people from ${country} nearby and across the world:\n👉 ${cityUrl}`;

  document.getElementById("output-modal-title").textContent = `FB & WhatsApp Roll-Call Kit (${country} → ${city})`;
  document.getElementById("output-modal-body").innerHTML = `
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">Personalized City Invite URL</div>
      <div class="copy-box">${escapeHtml(cityUrl)}</div>
      <button class="pill-btn primary sm" style="margin-top:6px;" onclick="copyText(${JSON.stringify(cityUrl)})">Copy City Link</button>
    </div>
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">Zero-Link Facebook Roll-Call Post</div>
      <div class="copy-box">${escapeHtml(fbPost)}</div>
      <button class="pill-btn sm" style="margin-top:6px;" onclick="copyText(${JSON.stringify(fbPost)})">Copy FB Post</button>
    </div>
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">WhatsApp Share Message</div>
      <div class="copy-box">${escapeHtml(waMsg)}</div>
      <div style="display:flex;gap:8px;margin-top:6px;">
        <button class="pill-btn sm" onclick="copyText(${JSON.stringify(waMsg)})">Copy Message</button>
        <a class="pill-btn wa sm" href="https://wa.me/?text=${encodeURIComponent(waMsg)}" target="_blank" rel="noopener">Share to WhatsApp</a>
      </div>
    </div>
  `;
  openModal("output-modal");
}

function openLogModal() {
  document.getElementById("output-modal-title").textContent = "Log Admin / Campaign Entry";
  document.getElementById("output-modal-body").innerHTML = `
    <select id="log-cat">
      <option value="campaign">Growth / Group Outreach</option>
      <option value="video">Viral Video / Podcast</option>
      <option value="community">Community / Chamber</option>
      <option value="moderation">Moderation / Ops</option>
    </select>
    <input id="log-title" placeholder="Title...">
    <textarea id="log-details" rows="3" placeholder="Details or notes..."></textarea>
    <input id="log-url" placeholder="Optional URL">
    <button class="pill-btn primary" id="btn-submit-log" type="button" style="width:100%;justify-content:center;padding:12px;">Save Entry</button>
  `;
  document.getElementById("btn-submit-log").addEventListener("click", async () => {
    const btn = document.getElementById("btn-submit-log");
    btn.disabled = true;
    try {
      await apiRunAction("log_activity", {
        category: document.getElementById("log-cat").value,
        title: document.getElementById("log-title").value.trim(),
        details: document.getElementById("log-details").value.trim(),
        url: document.getElementById("log-url").value.trim() || null,
      });
      closeModal("output-modal");
      showToast("Activity logged!");
      await refreshNow(true);
    } catch (err) {
      showToast(`Log error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
  openModal("output-modal");
}

async function refreshNow(silent = false) {
  if (!adminKey) {
    openModal("auth-modal");
    return;
  }
  const btn = document.getElementById("btn-refresh");
  if (btn) btn.disabled = true;
  try {
    const data = await apiGetDashboard();
    document.getElementById("dashboard-main").style.display = "grid";
    closeModal("auth-modal");
    renderDashboard(data);
    if (!silent) showToast("Dashboard refreshed");
  } catch (err) {
    const m = String(err.message || "");
    if (m.toLowerCase().includes("passkey") || m.includes("401")) {
      localStorage.removeItem(STORAGE_KEY);
      adminKey = "";
      openModal("auth-modal");
      const errEl = document.getElementById("auth-error");
      errEl.textContent = m;
      errEl.style.display = "block";
    } else if (!silent) {
      showToast(`Refresh failed: ${m}`);
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function scheduleAutoRefresh() {
  clearInterval(refreshTimer);
  if (autoRefreshEnabled) {
    refreshTimer = setInterval(() => {
      if (adminKey && !document.hidden) refreshNow(true);
    }, 30000);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  if (typeof lucide !== "undefined") lucide.createIcons();

  // Close modal buttons
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
  });

  // Show/hide passkey eye
  document.getElementById("btn-toggle-eye").addEventListener("click", () => {
    const inp = document.getElementById("auth-key-input");
    inp.type = inp.type === "password" ? "text" : "password";
  });

  // Sign in
  const unlock = async () => {
    const val = document.getElementById("auth-key-input").value.trim();
    if (!val) return;
    adminKey = val;
    localStorage.setItem(STORAGE_KEY, val);
    document.getElementById("auth-error").style.display = "none";
    await refreshNow(false);
  };
  document.getElementById("btn-unlock").addEventListener("click", unlock);
  document.getElementById("auth-key-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") unlock();
  });

  // Sidebar navigation
  document.querySelectorAll("#sidebar-nav .nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#sidebar-nav .nav-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".section-view").forEach((s) => s.classList.remove("active"));
      btn.classList.add("active");
      const sec = document.getElementById(`sec-${btn.getAttribute("data-section")}`);
      if (sec) sec.classList.add("active");
    });
  });

  // Topbar actions
  document.getElementById("btn-refresh").addEventListener("click", () => refreshNow(false));
  document.getElementById("btn-auto-refresh").addEventListener("click", () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    document.getElementById("auto-refresh-label").textContent = autoRefreshEnabled ? "Auto: 30s" : "Auto: OFF";
    scheduleAutoRefresh();
  });
  document.getElementById("btn-logout").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    adminKey = "";
    document.getElementById("dashboard-main").style.display = "none";
    document.getElementById("auth-key-input").value = "";
    openModal("auth-modal");
  });

  // Change passkey modal
  document.getElementById("btn-security").addEventListener("click", () => {
    document.getElementById("input-new-passkey").value = "";
    document.getElementById("input-confirm-passkey").value = "";
    openModal("security-modal");
  });
  document.getElementById("btn-save-passkey").addEventListener("click", async () => {
    const p1 = document.getElementById("input-new-passkey").value.trim();
    const p2 = document.getElementById("input-confirm-passkey").value.trim();
    if (p1.length < 10) return showToast("Passkey must be at least 10 characters.");
    if (p1 !== p2) return showToast("Passkeys do not match.");
    const btn = document.getElementById("btn-save-passkey");
    btn.disabled = true;
    try {
      await apiRunAction("change_admin_passkey", { newPasskey: p1 });
      adminKey = p1;
      localStorage.setItem(STORAGE_KEY, p1);
      closeModal("security-modal");
      showToast("Founder Admin Passkey updated!");
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  // Beachhead modal
  document.getElementById("btn-beachhead").addEventListener("click", () => {
    if (latestData?.mission) {
      document.getElementById("input-beachhead-country").value = latestData.mission.beachheadCountry || "Tanzania";
      document.getElementById("input-beachhead-city").value = latestData.mission.beachheadCity || "Houston";
      document.getElementById("input-beachhead-target").value = latestData.mission.densityTarget || 100;
    }
    openModal("beachhead-modal");
  });
  document.getElementById("btn-save-beachhead").addEventListener("click", async () => {
    const btn = document.getElementById("btn-save-beachhead");
    btn.disabled = true;
    try {
      await apiRunAction("set_beachhead", {
        beachheadCountry: document.getElementById("input-beachhead-country").value,
        beachheadCity: document.getElementById("input-beachhead-city").value,
        densityTarget: Number(document.getElementById("input-beachhead-target").value || 100),
      });
      closeModal("beachhead-modal");
      showToast("Beachhead updated!");
      await refreshNow(true);
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-open-kit").addEventListener("click", showRollCallKitModal);
  document.getElementById("cmd-log-activity").addEventListener("click", openLogModal);
  document.getElementById("cmd-log-activity-ov").addEventListener("click", openLogModal);

  // Filters & Sub-tabs
  document.querySelectorAll("#density-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#density-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeDensityTab = btn.getAttribute("data-density");
      renderDensityList();
    });
  });

  document.getElementById("user-search-input").addEventListener("input", renderUsersDirectory);
  document.querySelectorAll("#user-filter-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#user-filter-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeUserFilter = btn.getAttribute("data-ufilter");
      renderUsersDirectory();
    });
  });

  document.querySelectorAll("#listing-filter-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#listing-filter-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeListingFilter = btn.getAttribute("data-lfilter");
      renderListings();
    });
  });

  document.querySelectorAll("#growth-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#growth-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll("#sec-growth .sub-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      const panel = document.getElementById(`gtab-${btn.getAttribute("data-gtab")}`);
      if (panel) panel.classList.add("active");
    });
  });

  // Growth 1-Click Commands
  document.getElementById("cmd-broadcast").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-broadcast");
    btn.disabled = true;
    try {
      await apiRunAction("trigger_social_broadcast", { corridor: document.getElementById("broadcast-corridor").value });
      showToast("Social broadcast published!");
      await refreshNow(true);
    } catch (err) {
      showToast(`Broadcast failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("cmd-poll-fb").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-poll-fb");
    btn.disabled = true;
    try {
      const res = await apiRunAction("run_engagement_now");
      showToast(`Engagement sweep complete (${res?.result?.totalProcessed ?? 0} replies)`);
      await refreshNow(true);
    } catch (err) {
      showToast(`Sweep failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("cmd-run-radar").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-run-radar");
    btn.disabled = true;
    try {
      const res = await apiRunAction("run_radar_now", { maxQueries: 3 });
      showToast(`Radar found ${res?.result?.newCount || 0} fresh discussions`);
      await refreshNow(true);
    } catch (err) {
      showToast(`Radar failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("cmd-publish-queue").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-publish-queue");
    btn.disabled = true;
    try {
      const res = await apiRunAction("publish_next_queued", { slotLabel: "Founder Instant Drop" });
      showToast(res?.result?.published ? "Published next scheduled video!" : "Queue empty.");
      await refreshNow(true);
    } catch (err) {
      showToast(`Queue drop failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("cmd-toggle-schedule").addEventListener("click", async () => {
    const cur = latestData?.growth?.schedule?.enabled !== false;
    try {
      await apiRunAction("update_schedule_config", {
        enabled: !cur,
        postsPerDay: latestData?.growth?.schedule?.postsPerDay || 3,
      });
      showToast(!cur ? "3x/Day Schedule RESUMED" : "3x/Day Schedule PAUSED");
      await refreshNow(true);
    } catch (err) {
      showToast(`Error: ${err.message}`);
    }
  });

  document.getElementById("cmd-viral-video").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-viral-video");
    btn.disabled = true;
    const city = latestData?.mission?.beachheadCity || "Houston";
    const country = latestData?.mission?.beachheadCountry || "Tanzania";
    try {
      const res = await apiRunAction("generate_viral_video_script", {
        topic: `POV: You're from ${country} living in ${city} and hear your home language at the grocery store`,
      });
      const s = res.script || {};
      const fullCopy = `${s.title || ""}\n\nHOOK:\n${s.hook || ""}\n\nSCRIPT:\n${s.narration || ""}\n\nBEATS:\n${(s.visualPrompts || []).map((v, i) => `${i + 1}. ${v}`).join("\n")}\n\nCAPTION:\n${s.description || ""}`;
      document.getElementById("output-modal-title").textContent = s.title || "Viral Video Script";
      document.getElementById("output-modal-body").innerHTML = `
        <div class="copy-box">${escapeHtml(fullCopy)}</div>
        <button class="pill-btn primary" onclick="copyText(${JSON.stringify(fullCopy)})">Copy Full Script</button>
      `;
      openModal("output-modal");
    } catch (err) {
      showToast(`Script error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  if (adminKey) refreshNow(true);
  scheduleAutoRefresh();
});
