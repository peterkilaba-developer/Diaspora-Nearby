/* ═══════════════════════════════════════════════════════
   DIASPORA NEARBY — FOUNDER GTM MISSION CONTROL LOGIC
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

function showToast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("show"), 3600);
}

function escapeHtml(str) {
  return String(str || "")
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
    headers: {
      "X-Admin-Key": adminKey,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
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
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function renderDashboard(data) {
  latestData = data;
  const { mission, kpis, charts, density, recentSignups, outreach, social, activityLog } = data;

  document.getElementById("last-updated").textContent =
    `Live · Updated ${new Date(data.generatedAt).toLocaleTimeString()}`;

  const city = mission.beachheadCity || "Houston";
  const country = mission.beachheadCountry || "Tanzania";
  const target = mission.densityTarget || 100;
  const pct = Math.min(100, Math.round(((mission.beachheadCount || 0) / target) * 100));

  document.getElementById("beachhead-pill-label").textContent = `Target: ${country} → ${city}`;
  document.getElementById("live-city-link").href =
    `https://diasporanearby.com/invite?city=${encodeURIComponent(city)}&from=${encodeURIComponent(country)}`;

  document.getElementById("kpi-total-users").textContent = kpis.totalAuthUsers;
  document.getElementById("kpi-profiles-sub").textContent =
    `${kpis.completedProfiles} completed profiles`;

  document.getElementById("kpi-new-signups").textContent = `${kpis.signups24h} / ${kpis.signups7d}`;
  document.getElementById("kpi-signups-30d").textContent = `Last 30 days: ${kpis.signups30d}`;

  document.getElementById("kpi-completion").textContent = `${kpis.profileCompletionRate}%`;

  document.getElementById("kpi-beachhead-title").textContent = `${city} Density`;
  document.getElementById("kpi-beachhead-count").textContent = `${mission.beachheadCount} / ${target}`;
  document.getElementById("kpi-beachhead-bar").style.width = `${pct}%`;

  document.getElementById("kpi-leads").textContent = kpis.leadsTotal;
  document.getElementById("kpi-leads-sub").textContent =
    `Converted: ${kpis.leadsConverted} · FB Auto-DMs: ${kpis.fbCommentRepliesTotal}`;

  document.getElementById("kpi-social-total").textContent = kpis.socialPostsTotal;
  document.getElementById("kpi-social-breakdown").textContent =
    `YT: ${social.counts.youtube || 0} · FB: ${social.counts.facebook} · IG: ${social.counts.instagram} · LI: ${social.counts.linkedin}`;

  // 14-day signup chart
  const chartEl = document.getElementById("signup-chart");
  const maxVal = Math.max(1, ...charts.dailySignups.map((d) => d.count));
  chartEl.innerHTML = charts.dailySignups
    .map((d) => {
      const h = Math.max(4, Math.round((d.count / maxVal) * 100));
      const shortDay = d.date.slice(5);
      return `
        <div class="bar-col" title="${d.date}: ${d.count} signup(s)">
          <div class="bar-num">${d.count || ""}</div>
          <div class="bar-fill" style="height:${h}px"></div>
          <div class="bar-day">${shortDay}</div>
        </div>`;
    })
    .join("");

  renderDensityList();

  // Recent signups
  const signupsEl = document.getElementById("signups-list");
  signupsEl.innerHTML = recentSignups.length
    ? recentSignups
        .map(
          (u) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(u.name)} <span class="muted">(${escapeHtml(u.phoneMasked)})</span></div>
            <div class="muted">Home: ${escapeHtml(u.homeCountry)} → Host: ${escapeHtml(u.hostCity)}${u.hostCountry ? `, ${escapeHtml(u.hostCountry)}` : ""}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <span class="badge ${u.profileComplete ? "sage" : "orange"}">${u.profileComplete ? "Profile Ready" : "OTP Only"}</span>
            <span class="muted">${fmtRelative(u.createdAt)}</span>
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No signups found yet.</div>`;

  // Agent & campaign activity log
  const activityEl = document.getElementById("activity-list");
  activityEl.innerHTML = activityLog.length
    ? activityLog
        .map(
          (a) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(a.title)}</div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="badge ${a.status === "warning" ? "orange" : a.status === "pending_login" ? "info" : "sage"}">${escapeHtml(a.category)}</span>
              <span class="muted">${fmtRelative(a.createdAt)}</span>
            </div>
          </div>
          ${a.details ? `<div class="muted">${escapeHtml(a.details)}</div>` : ""}
          ${a.url ? `<div><a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">Open link →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No GTM activities logged yet.</div>`;

  // WhatsApp & Web leads
  const leadsEl = document.getElementById("leads-list");
  leadsEl.innerHTML = outreach.recentLeads.length
    ? outreach.recentLeads
        .map(
          (l) => `
        <div class="list-row">
          <div>
            <div style="font-weight:700;">${escapeHtml(l.name)} <span class="muted">${escapeHtml(l.phoneMasked)}</span></div>
            <div class="muted">${escapeHtml(l.city)} · ${escapeHtml(l.source)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="badge ${l.status === "converted" ? "wa" : l.status === "founder_1on1_requested" ? "orange" : "info"}">${escapeHtml(l.status)}</span>
            <span class="muted">${fmtRelative(l.updatedAt)}</span>
          </div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No WhatsApp/web leads captured yet.</div>`;

  // FB Replies & Founder requests
  const fbEl = document.getElementById("fb-replies-list");
  const combinedFb = [
    ...outreach.founderRequests.map((f) => ({
      title: `1-on-1 Request: ${f.name} (${f.phoneMasked})`,
      body: f.message,
      badge: f.requestType === "call" ? "Call Requested" : "Founder DM",
      badgeClass: "orange",
      at: f.createdAt,
    })),
    ...outreach.recentFbReplies.map((r) => ({
      title: `${r.commenterName} (${r.homeCity} → ${r.hostCity})`,
      body: r.messageText,
      badge: r.dmOk ? "DM Sent" : "Replied",
      badgeClass: r.dmOk ? "wa" : "info",
      at: r.repliedAt,
    })),
  ];
  fbEl.innerHTML = combinedFb.length
    ? combinedFb
        .map(
          (item) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(item.title)}</div>
            <span class="badge ${item.badgeClass}">${escapeHtml(item.badge)}</span>
          </div>
          <div class="muted">${escapeHtml(item.body)} · ${fmtRelative(item.at)}</div>
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No Facebook comment-to-DM replies or 1-on-1 requests yet.</div>`;

  // Published Social Feed
  const socialEl = document.getElementById("social-list");
  socialEl.innerHTML = social.feed.length
    ? social.feed
        .map(
          (p) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="badge info">${escapeHtml(p.platform)}</span>
            <span class="muted">${fmtRelative(p.postedAt)}</span>
          </div>
          <div>${escapeHtml(p.text)}</div>
          ${p.url ? `<div><a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">View live post →</a></div>` : ""}
        </div>`
        )
        .join("")
    : `<div class="muted" style="padding:12px;">No automated social posts recorded yet.</div>`;

  // Discovery Radar & 24/7 Engagement Inbox
  const growth = data.growth || {};
  const radarEl = document.getElementById("radar-list");
  const radarItems = growth.discoveryRadar || [];
  if (radarEl) {
    radarEl.innerHTML = radarItems.length
      ? radarItems
          .map(
            (r) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(r.title)}</div>
            <span class="badge ${r.status === "engaged" ? "sage" : "orange"}">${escapeHtml(r.status)}</span>
          </div>
          <div class="muted">${escapeHtml(r.channelTitle)} · ${fmtRelative(r.discoveredAt)}</div>
          <div class="copy-box" style="margin-top:4px;">${escapeHtml(r.suggestedReply)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
            <button class="pill-btn primary" type="button" onclick="copyText(${JSON.stringify(r.suggestedReply || "")})">Copy Warm Reply</button>
            ${r.url ? `<a class="pill-btn" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">Open Discussion →</a>` : ""}
            ${r.status !== "engaged" ? `<button class="pill-btn" type="button" onclick="markRadarEngaged(${JSON.stringify(r.id)})">Mark Engaged</button>` : ""}
          </div>
        </div>`
          )
          .join("")
      : `<div class="muted" style="padding:12px;">No radar discoveries yet — click "Scour Discussions Now" above.</div>`;
  }

  const inboxEl = document.getElementById("engagement-inbox-list");
  const inboxItems = growth.engagementInbox || [];
  if (inboxEl) {
    inboxEl.innerHTML = inboxItems.length
      ? inboxItems
          .map(
            (e) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(e.authorName)} <span class="badge info">${escapeHtml(e.platform)}</span></div>
            <span class="badge ${e.replied ? "wa" : "orange"}">${e.replied ? "Auto-Replied" : "Draft Ready"}</span>
          </div>
          <div class="muted">Comment: "${escapeHtml(e.commentText)}"</div>
          <div style="font-size:12.5px;color:#d1fae5;">Reply: ${escapeHtml(e.replyText)}</div>
          ${e.postUrl ? `<div><a href="${escapeHtml(e.postUrl)}" target="_blank" rel="noopener">Open comment →</a></div>` : ""}
        </div>`
          )
          .join("")
      : `<div class="muted" style="padding:12px;">No IG/YouTube comments captured yet. Auto-sweeps run every 2 hours.</div>`;
  }

  // 3x/Day Video Queue & Long-Form YouTube Podcasts
  const queueEl = document.getElementById("video-queue-list");
  const queueItems = growth.videoQueue || [];
  if (queueEl) {
    queueEl.innerHTML = queueItems.length
      ? queueItems
          .map(
            (q) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(q.title)}</div>
            <div style="display:flex;gap:6px;">
              <span class="badge orange">${escapeHtml(q.vibe)}</span>
              <span class="badge ${q.status === "published" ? "wa" : "info"}">${escapeHtml(q.status)}</span>
            </div>
          </div>
          <div class="muted">${q.slotLabel ? escapeHtml(q.slotLabel) + " · " : ""}${fmtRelative(q.publishedAt || q.createdAt)}</div>
          ${q.liveUrls && q.liveUrls.length ? `<div><a href="${escapeHtml(q.liveUrls[0])}" target="_blank" rel="noopener">Open live video →</a></div>` : ""}
        </div>`
          )
          .join("")
      : `<div class="muted" style="padding:12px;">Queue is clear — daily studio automation replenishes 3x/day drops automatically.</div>`;
  }

  const podEl = document.getElementById("podcasts-list");
  const podcasts = growth.podcasts || [];
  if (podEl) {
    podEl.innerHTML = podcasts.length
      ? podcasts
          .map(
            (p) => `
        <div class="list-row-col">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-weight:700;">${escapeHtml(p.title)}</div>
            <span class="badge sage">16:9 YouTube</span>
          </div>
          <div class="muted">Published ${fmtRelative(p.postedAt)}</div>
          ${p.postUrl ? `<div><a href="${escapeHtml(p.postUrl)}" target="_blank" rel="noopener">Watch Full Podcast on YouTube →</a></div>` : ""}
        </div>`
          )
          .join("")
      : `<div class="muted" style="padding:12px;">Episode 1 of The Diaspora Nearby Podcast will appear here as soon as uploaded.</div>`;
  }

  if (typeof lucide !== "undefined") lucide.createIcons();
}

function renderDensityList() {
  if (!latestData) return;
  const listEl = document.getElementById("density-list");
  const { density, mission } = latestData;
  const target = mission.densityTarget || 100;
  const rows =
    activeDensityTab === "cities"
      ? density.topHostCities
      : activeDensityTab === "countries"
      ? density.topHomeCountries
      : density.topCorridors;

  listEl.innerHTML = rows.length
    ? rows
        .map((r) => {
          const pct = Math.min(100, Math.round((r.count / target) * 100));
          return `
          <div class="list-row-col">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span style="font-weight:700;">${escapeHtml(r.label)}</span>
              <span class="badge sage">${r.count} member${r.count === 1 ? "" : "s"}</span>
            </div>
            <div class="progress-track" style="margin-top:4px;"><div class="progress-fill" style="width:${Math.max(4, pct)}%"></div></div>
          </div>`;
        })
        .join("")
    : `<div class="muted" style="padding:12px;">No city/corridor profiles populated yet.</div>`;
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
    document.getElementById("dashboard-main").style.display = "flex";
    closeModal("auth-modal");
    renderDashboard(data);
    if (!silent) showToast("Dashboard refreshed");
  } catch (err) {
    if (String(err.message).toLowerCase().includes("passkey") || String(err.message).includes("401")) {
      localStorage.removeItem(STORAGE_KEY);
      adminKey = "";
      openModal("auth-modal");
      const errEl = document.getElementById("auth-error");
      errEl.textContent = err.message;
      errEl.style.display = "block";
    } else if (!silent) {
      showToast(`Refresh failed: ${err.message}`);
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

function showRollCallKitModal() {
  const city = latestData?.mission?.beachheadCity || "Houston";
  const country = latestData?.mission?.beachheadCountry || "Tanzania";
  const cityUrl = `https://diasporanearby.com/invite?city=${encodeURIComponent(city)}&from=${encodeURIComponent(country)}`;

  const fbPost =
    `🌍 ${city} Neighbor Roll Call for people from ${country}! 📍\n\n` +
    `Drop your neighborhood + hometown back in ${country} below — so many of us live 10 minutes apart and walk past each other at the grocery store without knowing!\n\n` +
    `(Comment "MAP" if you want the link to our free ${city} Neighbor Finder so you can see who from ${country} lives near you!)`;

  const waStep1 =
    `Quick question everyone in ${city} — which neighborhoods are most of us living in? I realized we probably shop at the exact same stores every week without knowing each other 😂`;

  const waStep2 =
    `Love seeing how close we all live in ${city}! 🙌 So we don't lose track in hundreds of messages, join Diaspora Nearby (free app) to discover and connect with people from ${country} nearby and across the world:\n👉 ${cityUrl}`;

  document.getElementById("output-modal-title").textContent = `FB & WhatsApp Roll-Call Kit (${country} → ${city})`;
  document.getElementById("output-modal-body").innerHTML = `
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">Personalized City Invite URL</div>
      <div class="copy-box">${escapeHtml(cityUrl)}</div>
      <button class="pill-btn primary" style="margin-top:8px;" onclick="copyText(${JSON.stringify(cityUrl)})">Copy City Link</button>
    </div>
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">1. Zero-Link Facebook Group Roll-Call Post (Comment-to-DM)</div>
      <div class="copy-box">${escapeHtml(fbPost)}</div>
      <button class="pill-btn" style="margin-top:8px;" onclick="copyText(${JSON.stringify(fbPost)})">Copy FB Post</button>
    </div>
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">2. WhatsApp Group Step 1 (Conversation Starter — Zero Link)</div>
      <div class="copy-box">${escapeHtml(waStep1)}</div>
      <button class="pill-btn" style="margin-top:8px;" onclick="copyText(${JSON.stringify(waStep1)})">Copy WA Step 1</button>
    </div>
    <div>
      <div class="muted" style="font-weight:700;margin-bottom:6px;">3. WhatsApp Group Step 2 (Drop After 5+ Replies)</div>
      <div class="copy-box">${escapeHtml(waStep2)}</div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
        <button class="pill-btn" onclick="copyText(${JSON.stringify(waStep2)})">Copy WA Step 2</button>
        <a class="pill-btn wa" href="https://wa.me/?text=${encodeURIComponent(waStep2)}" target="_blank" rel="noopener">Share Directly to WhatsApp</a>
      </div>
    </div>
  `;
  openModal("output-modal");
}

window.copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied to clipboard!");
  } catch (_e) {
    showToast("Copy failed — select and copy manually.");
  }
};

window.markRadarEngaged = async (id) => {
  try {
    await apiRunAction("mark_radar_engaged", { id });
    showToast("Marked discussion engaged!");
    await refreshNow(true);
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
};

document.addEventListener("DOMContentLoaded", () => {
  if (typeof lucide !== "undefined") lucide.createIcons();

  // Close modal triggers
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close")));
  });

  // Unlock button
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

  // Top bar buttons
  document.getElementById("btn-refresh").addEventListener("click", () => refreshNow(false));
  document.getElementById("btn-auto-refresh").addEventListener("click", () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    document.getElementById("auto-refresh-label").textContent =
      `Auto-Refresh: ${autoRefreshEnabled ? "ON (30s)" : "PAUSED"}`;
    scheduleAutoRefresh();
  });
  document.getElementById("btn-logout").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    adminKey = "";
    document.getElementById("dashboard-main").style.display = "none";
    document.getElementById("auth-key-input").value = "";
    openModal("auth-modal");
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
      showToast("Beachhead target updated!");
      await refreshNow(true);
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  // Roll-Call kit modal
  document.getElementById("btn-open-kit").addEventListener("click", showRollCallKitModal);

  // Density tabs
  document.querySelectorAll("#density-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#density-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeDensityTab = btn.getAttribute("data-density");
      renderDensityList();
    });
  });

  // Feed tabs
  document.querySelectorAll("#feed-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#feed-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      const targetId = `tab-${btn.getAttribute("data-tab")}`;
      const panel = document.getElementById(targetId);
      if (panel) panel.classList.add("active");
    });
  });

  // 1-Click Commands
  document.getElementById("cmd-broadcast").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-broadcast");
    const corridor = document.getElementById("broadcast-corridor").value;
    btn.disabled = true;
    try {
      await apiRunAction("trigger_social_broadcast", { corridor });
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
      const count = res?.result?.totalProcessed ?? 0;
      showToast(`Engagement sweep complete (${count} new replies handled across FB/IG/YT)`);
      await refreshNow(true);
    } catch (err) {
      showToast(`Engagement sweep failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  const radarBtn = document.getElementById("cmd-run-radar");
  if (radarBtn) {
    radarBtn.addEventListener("click", async () => {
      radarBtn.disabled = true;
      try {
        const res = await apiRunAction("run_radar_now", { maxQueries: 3 });
        showToast(`Radar complete (${res?.result?.newCount || 0} fresh diaspora videos surfaced)`);
        await refreshNow(true);
      } catch (err) {
        showToast(`Radar failed: ${err.message}`);
      } finally {
        radarBtn.disabled = false;
      }
    });
  }

  const queueBtn = document.getElementById("cmd-publish-queue");
  if (queueBtn) {
    queueBtn.addEventListener("click", async () => {
      queueBtn.disabled = true;
      try {
        const res = await apiRunAction("publish_next_queued", { slotLabel: "Founder Instant Drop" });
        showToast(res?.result?.published ? "Published next scheduled video!" : "Queue empty.");
        await refreshNow(true);
      } catch (err) {
        showToast(`Queue drop failed: ${err.message}`);
      } finally {
        queueBtn.disabled = false;
      }
    });
  }

  document.getElementById("cmd-viral-video").addEventListener("click", async () => {
    const btn = document.getElementById("cmd-viral-video");
    btn.disabled = true;
    const city = latestData?.mission?.beachheadCity || "Houston";
    const country = latestData?.mission?.beachheadCountry || "Tanzania";
    try {
      const res = await apiRunAction("generate_viral_video_script", {
        topic: `POV: You're from ${country} living in ${city} and suddenly hear your home language in the grocery store — discovering 20 compatriots live 5 minutes away on Diaspora Nearby`,
      });
      const s = res.script || {};
      const fullCopy = `${s.title || ""}\n\nHOOK (0-3s):\n${s.hook || ""}\n\nSPOKEN SCRIPT:\n${s.narration || ""}\n\nVISUAL BEATS:\n${(s.visualPrompts || []).map((v, i) => `${i + 1}. ${v}`).join("\n")}\n\nCAPTION:\n${s.description || ""}`;
      document.getElementById("output-modal-title").textContent = s.title || "15–30s Viral Video Script";
      document.getElementById("output-modal-body").innerHTML = `
        <div class="copy-box">${escapeHtml(fullCopy)}</div>
        <button class="pill-btn primary" onclick="copyText(${JSON.stringify(fullCopy)})">Copy Full Production Script</button>
      `;
      openModal("output-modal");
      await refreshNow(true);
    } catch (err) {
      showToast(`Script error: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("cmd-log-activity").addEventListener("click", () => {
    document.getElementById("output-modal-title").textContent = "Log Campaign / Group Action";
    document.getElementById("output-modal-body").innerHTML = `
      <select id="log-cat">
        <option value="facebook">Facebook Group Roll-Call</option>
        <option value="whatsapp">WhatsApp Group Roll-Call</option>
        <option value="video">Viral Short Video Published</option>
        <option value="meetup">Local Meetup</option>
      </select>
      <input id="log-title" placeholder="Title (e.g., Posted Houston Roll-Call in Tanzanians in USA)">
      <textarea id="log-details" rows="3" placeholder="Details, comment count, or notes..."></textarea>
      <input id="log-url" placeholder="Optional Post / Video URL">
      <button class="pill-btn primary" id="btn-submit-log" type="button" style="width:100%;justify-content:center;padding:12px;">Save to Live Timeline</button>
    `;
    document.getElementById("btn-submit-log").addEventListener("click", async () => {
      const submitBtn = document.getElementById("btn-submit-log");
      submitBtn.disabled = true;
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
        submitBtn.disabled = false;
      }
    });
    openModal("output-modal");
  });

  if (adminKey) {
    refreshNow(true);
  }
  scheduleAutoRefresh();
});
