const THEME_LABELS = {
  "our-two-cats": "🐾 雙貓派對",
  "cat-atelier": "🎂 暖陽貓咪",
  "sakura-teahouse": "🌸 春櫻貓茶屋",
  "seaside-party": "🌊 海岸派對",
  "moonlit-garden": "🌙 月光星夜",
  "champagne-film": "🥂 法式底片"
};

const PRESET_LABELS = {
  wife: "💕 老婆",
  husband: "💙 老公",
  dad: "👔 爸爸",
  mom: "🌷 媽媽",
  friend: "🥂 朋友",
  custom: "✨ 自訂"
};

const EVENT_LABELS = {
  card_create: "🎂 建立新卡片",
  card_view: "👁️ 開啟卡片連結",
  demo_view: "🎈 體驗成品範例",
  envelope_open: "✉️ 點開封蠟開信",
  candle_blow: "🕯️ 吹熄生日蠟燭",
  polaroid_interact: "📸 翻閱拍立得",
  video_play: "🎬 播放祝福影片",
  letter_read: "🖋️ 閱讀祝福信件",
  gift_unbox: "🎁 拆開驚喜禮物",
  voucher_redeem: "🎟️ 確認兌換心意券",
  keepsake_save: "📦 下載收藏／海報",
  permanent_seal: "♾️ 設為永久保存"
};

const DEVICE_LABELS = {
  ios: "📱 iPhone / iPad",
  android: "📱 Android",
  desktop: "💻 電腦瀏覽器",
  other: "🌐 其他裝置"
};

let cachedStats = null;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${d.getFullYear()}/${mm}/${dd} ${hh}:${mi}`;
}

function formatRelativeTime(ts) {
  if (!ts) return "尚未開啟";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "剛剛";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分鐘前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小時前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function showView(isLoggedIn) {
  document.getElementById("loginView").style.display = isLoggedIn ? "none" : "flex";
  document.getElementById("dashboardView").style.display = isLoggedIn ? "block" : "none";
}

function renderKpis(ov, funnel) {
  const openCount = funnel.find((f) => f.key === "envelopeOpened")?.cardsCount || 0;
  const giftCount = funnel.find((f) => f.key === "giftUnboxed")?.cardsCount || 0;
  const openRate = ov.totalCards > 0 ? Math.round((openCount / ov.totalCards) * 100) : 0;

  const kpis = [
    {
      label: "已建立卡片總數",
      value: ov.totalCards,
      sub: `♾️ 永久 ${ov.permanentCards} · ⏳ 30天制 ${ov.temporaryCards}${
        ov.expiringSoonCards > 0 ? `（${ov.expiringSoonCards} 張將到期）` : ""
      }`
    },
    {
      label: "卡片累計瀏覽",
      value: ov.totalViews,
      sub: `不重複訪客：7天 ${ov.uniqueVisitors7d} 人 · 30天 ${ov.uniqueVisitors30d} 人`
    },
    {
      label: "工坊 ＆ 範例熱度",
      value: ov.studioVisits30d,
      sub: `近30天工坊造訪 · 成品範例體驗 ${ov.demoViews30d} 次`
    },
    {
      label: "開信與拆禮卡片數",
      value: `${openCount} / ${giftCount}`,
      sub: `已開信比例 ${openRate}% · 已拆開禮物 ${giftCount} 張`
    },
    {
      label: "心意兌換券使用率",
      value: `${ov.voucherRedeemRate}%`,
      sub: `已兌換 ${ov.totalVouchersRedeemed} 張 / 共發出 ${ov.totalVouchersIssued} 張`
    },
    {
      label: "媒體與磁碟空間",
      value: formatBytes(ov.storage.uploadsBytes + ov.storage.dbBytes),
      sub: `📸 ${ov.totalPhotos} 張照片 · 🎬 ${ov.totalVideos} 部影片`
    }
  ];

  document.getElementById("kpiGrid").innerHTML = kpis
    .map(
      (k) => `
      <div class="ad-kpi-card">
        <div class="ad-kpi-label">${esc(k.label)}</div>
        <div class="ad-kpi-value">${esc(k.value)}</div>
        <div class="ad-kpi-sub">${esc(k.sub)}</div>
      </div>`
    )
    .join("");
}

function renderFunnel(funnel, totalCards) {
  const denom = Math.max(1, totalCards, funnel[0]?.cardsCount || 0);
  document.getElementById("funnelContainer").innerHTML = funnel
    .map((step) => {
      const pct = totalCards > 0 || step.cardsCount > 0 ? Math.min(100, Math.round((step.cardsCount / denom) * 100)) : 0;
      return `
        <div class="ad-funnel-row">
          <div class="ad-funnel-meta">
            <strong>${esc(step.label)}</strong>
            <span style="color:var(--ad-muted);">
              <strong style="color:var(--ad-ink);">${step.cardsCount}</strong> 張卡 (${pct}%) · 累計 ${step.eventsCount} 次
            </span>
          </div>
          <div class="ad-bar-track">
            <div class="ad-bar-fill" style="width:${pct}%;"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderTrendChart(dailyTrend) {
  const maxVal = Math.max(
    1,
    ...dailyTrend.map((d) => Math.max(d.cardViews + d.interactions, d.cardsCreated))
  );

  document.getElementById("trendChartContainer").innerHTML = dailyTrend
    .map((d) => {
      const activity = d.cardViews + d.interactions;
      const actH = activity > 0 ? Math.max(8, Math.round((activity / maxVal) * 100)) : 2;
      const cardH = d.cardsCreated > 0 ? Math.max(8, Math.round((d.cardsCreated / maxVal) * 100)) : 2;
      const tip = `${d.fullDate}\n新建卡片：${d.cardsCreated} 張\n卡片瀏覽：${d.cardViews} 次\n互動事件：${d.interactions} 次\n工坊造訪：${d.studioVisits} 次`;
      return `
        <div class="ad-trend-col" title="${esc(tip)}">
          <div class="ad-trend-bars">
            <div class="ad-tbar views" style="height:${actH}%;opacity:${activity > 0 ? 1 : 0.22};"></div>
            <div class="ad-tbar cards" style="height:${cardH}%;opacity:${d.cardsCreated > 0 ? 1 : 0.22};"></div>
          </div>
          <div class="ad-trend-date">${esc(d.date)}</div>
        </div>
      `;
    })
    .join("");
}

function renderDistItems(elId, entries) {
  const el = document.getElementById(elId);
  if (!entries.length) {
    el.innerHTML = `<div style="font-size:12.5px;color:var(--ad-muted);">尚無資料</div>`;
    return;
  }
  el.innerHTML = entries
    .map(
      ([label, count]) => `
      <div class="ad-dist-item">
        <span>${esc(label)}</span>
        <strong>${esc(count)}</strong>
      </div>`
    )
    .join("");
}

function renderDistributions(dist) {
  const themeEntries = Object.entries(THEME_LABELS).map(([k, label]) => [
    label,
    `${dist.themes[k] || 0} 張`
  ]);
  renderDistItems("themeDistList", themeEntries);

  const presetEntries = Object.entries(PRESET_LABELS).map(([k, label]) => [
    label,
    `${dist.presets[k] || 0} 張`
  ]);
  renderDistItems("presetDistList", presetEntries);

  const giftMusicEntries = [
    ["🎀 連點拆禮盒", `${dist.giftStyles.unbox || 0} 張`],
    ["🐾 金箔刮刮樂", `${dist.giftStyles.scratch || 0} 張`],
    ["🎵 暖陽八音盒", `${dist.musicStyles["music-box"] || 0} 張`],
    ["✨ 星光圓舞曲", `${dist.musicStyles["starlight-waltz"] || 0} 張`],
    ["🔇 靜音模式", `${dist.musicStyles.silent || 0} 張`]
  ];
  renderDistItems("giftMusicDistList", giftMusicEntries);

  const devTotal =
    (dist.devices.ios || 0) +
    (dist.devices.android || 0) +
    (dist.devices.desktop || 0) +
    (dist.devices.other || 0);
  const pct = (n) => (devTotal > 0 ? `${Math.round((n / devTotal) * 100)}% (${n})` : "0");
  renderDistItems("deviceDistList", [
    [DEVICE_LABELS.ios, pct(dist.devices.ios || 0)],
    [DEVICE_LABELS.android, pct(dist.devices.android || 0)],
    [DEVICE_LABELS.desktop, pct(dist.devices.desktop || 0)],
    [DEVICE_LABELS.other, pct(dist.devices.other || 0)]
  ]);
}

function renderCardsTable(cards, filterQuery = "") {
  const tbody = document.getElementById("cardsTableBody");
  const q = filterQuery.trim().toLowerCase();
  const filtered = q
    ? cards.filter(
        (c) =>
          c.slug.toLowerCase().includes(q) ||
          c.recipientName.toLowerCase().includes(q) ||
          c.senderName.toLowerCase().includes(q)
      )
    : cards;

  if (!filtered.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center;color:var(--ad-muted);padding:28px;">
          ${q ? "找不到符合搜尋條件的卡片" : "目前還沒有建立任何卡片"}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((c) => {
      const m = c.milestones || {};
      const remDays = Math.max(0, Math.ceil((c.expiresAt - Date.now()) / 86400000));
      const redeemedListHtml = c.vouchersDetail
        .filter((v) => v.claimedAt)
        .map(
          (v) =>
            `<div style="font-size:11.5px;color:var(--ad-green);margin-top:3px;">✅ ${esc(v.icon)} ${esc(v.title)} <span style="color:var(--ad-muted);">(${formatDateTime(v.claimedAt).slice(5)})</span></div>`
        )
        .join("");

      return `
        <tr>
          <td>
            <div style="font-weight:700;color:var(--ad-ink);">
              ${esc(c.recipientName)}
              ${c.requiresPasscode ? `<span title="設有開信密碼">🔒</span>` : ""}
            </div>
            <div style="font-size:11.5px;color:var(--ad-muted);margin-top:2px;">
              署名：${esc(c.senderName || "—")} · 建立：${formatDateTime(c.createdAt).slice(5)}
            </div>
            <div style="margin-top:4px;">
              <a href="/c/${encodeURIComponent(c.slug)}" target="_blank" style="font-family:ui-monospace,monospace;font-size:12px;color:var(--ad-accent);text-decoration:none;">
                /c/${esc(c.slug)} ↗
              </a>
            </div>
          </td>

          <td>
            <div>${esc(THEME_LABELS[c.themeId] || c.themeId)}</div>
            <div style="font-size:11.5px;color:var(--ad-muted);margin-top:3px;">
              📸 ${c.photosCount} 張 · ${c.hasVideo ? "🎬 含影片" : "無影片"} (${formatBytes(c.mediaBytes)})
            </div>
          </td>

          <td>
            <div style="font-weight:700;font-size:15px;">${c.viewsCount}</div>
            <div style="font-size:11px;color:var(--ad-muted);">${esc(formatRelativeTime(c.lastViewedAt))}</div>
          </td>

          <td>
            <div>
              <span class="ad-step-pill ${m.openedEnvelope ? "on" : ""}">✉️ 開信</span>
              <span class="ad-step-pill ${m.blewCandle ? "on" : ""}">🕯️ 吹燭</span>
              <span class="ad-step-pill ${m.readLetter ? "on" : ""}">🖋️ 讀信</span>
              <span class="ad-step-pill ${m.unboxedGift ? "on" : ""}">🎁 拆禮</span>
              <span class="ad-step-pill ${m.savedKeepsake ? "on" : ""}">📦 收藏</span>
            </div>
          </td>

          <td>
            ${
              c.vouchersTotal > 0
                ? `<div style="font-weight:600;">已兌換 ${c.vouchersRedeemedCount} / ${c.vouchersTotal}</div>${redeemedListHtml}`
                : `<span style="color:var(--ad-muted);font-size:12px;">未附兌換券</span>`
            }
          </td>

          <td>
            ${
              c.isPermanent
                ? `<span class="ad-step-pill on">♾️ 永久保存</span>`
                : `<span style="font-size:12px;color:var(--ad-muted);">剩餘 ${remDays} 天</span>`
            }
            ${
              c.nextcloudArchivedAt
                ? `<div style="font-size:11px;color:var(--ad-green);margin-top:4px;">☁️ 已備份 Nextcloud</div>`
                : ""
            }
          </td>

          <td>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="ad-btn copy-slug-btn" data-slug="${esc(c.slug)}" style="padding:4px 10px;font-size:11.5px;">複製連結</button>
              ${
                !c.isPermanent
                  ? `<button type="button" class="ad-btn perm-slug-btn" data-slug="${esc(c.slug)}" style="padding:4px 10px;font-size:11.5px;">♾️ 設永久</button>`
                  : ""
              }
              <button type="button" class="ad-btn ad-btn-danger del-slug-btn" data-slug="${esc(c.slug)}" data-name="${esc(c.recipientName)}" style="padding:4px 10px;font-size:11.5px;">刪除</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll(".copy-slug-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const url = `${window.location.origin}/c/${encodeURIComponent(btn.dataset.slug)}`;
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = "✅ 已複製";
        setTimeout(() => {
          btn.textContent = "複製連結";
        }, 1600);
      } catch (_) {}
    });
  });

  tbody.querySelectorAll(".perm-slug-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const slug = btn.dataset.slug;
      btn.disabled = true;
      btn.textContent = "處理中…";
      const res = await fetch(`/api/admin/cards/${encodeURIComponent(slug)}/permanent`, { method: "POST" });
      if (res.ok) {
        await loadDashboardStats();
      } else {
        btn.disabled = false;
        btn.textContent = "♾️ 設永久";
      }
    });
  });

  tbody.querySelectorAll(".del-slug-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const slug = btn.dataset.slug;
      const name = btn.dataset.name;
      if (!window.confirm(`確定要永久刪除「${name} (/c/${slug})」這張卡片與上傳的照片影片嗎？`)) {
        return;
      }
      btn.disabled = true;
      const res = await fetch(`/api/admin/cards/${encodeURIComponent(slug)}`, { method: "DELETE" });
      if (res.ok) {
        await loadDashboardStats();
      } else {
        btn.disabled = false;
        alert("刪除失敗");
      }
    });
  });
}

function renderRecentFeedAndSystem(activity, overview, nc) {
  const feedEl = document.getElementById("recentActivityFeed");
  if (!activity.length) {
    feedEl.innerHTML = `<div style="font-size:12.5px;color:var(--ad-muted);padding:12px 0;">尚無互動紀錄</div>`;
  } else {
    feedEl.innerHTML = activity
      .map((ev) => {
        const label = EVENT_LABELS[ev.eventType] || ev.eventType;
        const devIcon = ev.deviceType === "ios" || ev.deviceType === "android" ? "📱" : ev.deviceType === "desktop" ? "💻" : "🌐";
        return `
          <div class="ad-feed-item">
            <div style="min-width:0;">
              <strong>${esc(label)}</strong>
              ${
                ev.slug
                  ? `<span style="color:var(--ad-muted);"> · ${esc(ev.recipientName)} (<code>${esc(ev.slug)}</code>)</span>`
                  : ""
              }
            </div>
            <div style="font-size:11.5px;color:var(--ad-muted);white-space:nowrap;">
              ${devIcon} ${esc(formatRelativeTime(ev.createdAt))}
            </div>
          </div>
        `;
      })
      .join("");
  }

  renderDistItems("systemHealthBox", [
    ["🗄️ SQLite 資料庫大小", formatBytes(overview.storage.dbBytes)],
    ["🖼️ 卡片媒體總容量", formatBytes(overview.storage.uploadsBytes)],
    ["⏳ 上傳暫存區檔案數", `${overview.storage.stagingFilesCount} 個`],
    [
      "☁️ Nextcloud 自動歸檔",
      nc?.configured ? `已啟用 (${nc.baseDir}) · 已歸檔 ${overview.nextcloudArchivedCards} 張` : "未設定 (.env)"
    ]
  ]);
}

async function loadDashboardStats() {
  const res = await fetch("/api/admin/stats", { cache: "no-store" });
  if (res.status === 401) {
    showView(false);
    return;
  }
  if (!res.ok) return;

  const data = await res.json();
  cachedStats = data;
  showView(true);

  document.getElementById("lastUpdatedText").textContent = `最後更新：${formatDateTime(data.generatedAt)}`;
  renderKpis(data.overview, data.funnel);
  renderFunnel(data.funnel, data.overview.totalCards);
  renderTrendChart(data.dailyTrend);
  renderDistributions(data.distributions);
  renderCardsTable(data.cards, document.getElementById("cardSearchInput").value || "");
  renderRecentFeedAndSystem(data.recentActivity, data.overview, data.nextcloud);
}

function initAdminApp() {
  const loginForm = document.getElementById("loginForm");
  const pwInput = document.getElementById("adminPasswordInput");
  const errEl = document.getElementById("loginErrorMsg");
  const submitBtn = document.getElementById("loginSubmitBtn");

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    errEl.style.display = "none";
    submitBtn.disabled = true;
    submitBtn.textContent = "驗證中…";
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pwInput.value })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errEl.textContent = data.error || "登入失敗";
        errEl.style.display = "block";
        return;
      }
      pwInput.value = "";
      await loadDashboardStats();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "登入查看後台數據";
    }
  });

  document.getElementById("refreshStatsBtn").addEventListener("click", loadDashboardStats);

  document.getElementById("logoutBtn").addEventListener("click", async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    cachedStats = null;
    showView(false);
  });

  document.getElementById("cardSearchInput").addEventListener("input", (e) => {
    if (cachedStats) {
      renderCardsTable(cachedStats.cards, e.target.value);
    }
  });

  const ncBtn = document.getElementById("adminTestNcBtn");
  const ncResText = document.getElementById("adminNcResultText");
  ncBtn.addEventListener("click", async () => {
    ncBtn.disabled = true;
    ncResText.textContent = "連線測試中…";
    try {
      const res = await fetch("/api/nextcloud/test", { method: "POST" });
      const data = await res.json();
      ncResText.style.color = data.ok ? "var(--ad-green)" : "#c44536";
      ncResText.textContent = data.ok ? `✅ ${data.message}` : `⚠️ ${data.message || "連線失敗"}`;
    } catch (_) {
      ncResText.style.color = "#c44536";
      ncResText.textContent = "⚠️ 測試請求失敗";
    } finally {
      ncBtn.disabled = false;
    }
  });

  // Initial session check
  fetch("/api/admin/session", { cache: "no-store" })
    .then((r) => r.json())
    .then((s) => {
      if (s.authenticated) {
        loadDashboardStats();
      } else {
        showView(false);
      }
    })
    .catch(() => showView(false));
}

initAdminApp();
