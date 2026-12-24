import { getTheme } from "./themes.mjs";
import { createMusicBox } from "./audio-box.mjs";
import { generateKeepsakePosterBlob } from "./poster-export.mjs";

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDateYmd(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

function formatDateTimeYmdHm(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}/${m}/${day} ${hh}:${mm}`;
}

function startAmbientParticles(canvas, theme) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return { triggerBurst() {}, destroy() {} };
  const ctx = canvas.getContext("2d");
  let animId = null;
  let width = 0;
  let height = 0;
  const bursts = [];

  // The canvas covers the screen, not the whole page, so it is drawn at the size it is shown
  const resize = () => {
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(width * sharp);
    canvas.height = Math.round(height * sharp);
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);

  const isSakura = theme.particles === "sakura-petals";
  const isSea = theme.particles === "sea-bubbles";
  const sakuraPalette = ["#F3A6B8", "#F8C3D0", "#E8879E", "#FADCE4"];
  const count = isSakura ? 30 : 26;
  const motes = Array.from({ length: count }, (_, idx) => {
    const roll = Math.random();
    const isPetal = isSakura && roll < 0.72;
    const isPaw =
      (theme.particles === "cat-paws" && roll < 0.34) ||
      (isSakura && !isPetal && roll < 0.86);
    const isBubble = isSea && roll < 0.68;
    return {
      x: Math.random() * (width || 400),
      y: Math.random() * (height || 700),
      r: isPetal ? 4.2 + Math.random() * 4.6 : 2 + Math.random() * 4.5,
      vx: isPetal ? (Math.random() - 0.35) * 0.38 : (Math.random() - 0.5) * 0.35,
      vy: isPetal ? 0.35 + Math.random() * 0.55 : -0.25 - Math.random() * 0.45,
      alpha: isPetal ? 0.48 + Math.random() * 0.38 : 0.25 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 0.024,
      color: sakuraPalette[idx % sakuraPalette.length],
      isPetal,
      isPaw,
      isBubble
    };
  });

  function drawBubble(x, y, radius, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
    ctx.fill();
    ctx.lineWidth = Math.max(1, radius * 0.16);
    ctx.strokeStyle = theme.colors.accent;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x - radius * 0.35, y - radius * 0.35, radius * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();
  }

  function drawTinyPaw(x, y, size, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, size * 0.25, size * 0.55, size * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const [tx, ty] of [[-size * 0.48, -size * 0.35], [0, -size * 0.52], [size * 0.48, -size * 0.35]]) {
      ctx.beginPath();
      ctx.arc(tx, ty, size * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSakuraPetal(x, y, size, angle, tilt, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(1, Math.max(0.38, tilt));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, size);
    ctx.bezierCurveTo(-size * 0.92, size * 0.42, -size * 0.96, -size * 0.68, -size * 0.24, -size);
    ctx.lineTo(0, -size * 0.66);
    ctx.lineTo(size * 0.24, -size);
    ctx.bezierCurveTo(size * 0.96, -size * 0.68, size * 0.92, size * 0.42, 0, size);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // cx and cy count from the corner of the card, which may be scrolled far above the screen
  function triggerBurst(cx, cy, particleCount = 34) {
    const card = canvas.parentElement.getBoundingClientRect();
    const own = canvas.getBoundingClientRect();
    cx += card.left - own.left;
    cy += card.top - own.top;
    const palette = isSakura
      ? ["#E87A96", "#F4A7B9", "#FADCE4", theme.colors.gold]
      : isSea
        ? [theme.colors.accent, "#EE8B6E", "#F6D774", "#A9D8E2"]
        : [theme.colors.accent, theme.colors.gold, "#FFD166", "#F4978E"];
    for (let i = 0; i < particleCount; i++) {
      const angle = (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * 0.3;
      const speed = 2.2 + Math.random() * 5.2;
      const isPetal = isSakura && i % 2 === 0;
      const isPaw =
        (theme.particles === "cat-paws" && i % 3 === 0) ||
        (isSakura && !isPetal && i % 5 === 1);
      const isBubble = isSea && i % 3 === 0;
      bursts.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.8,
        size: isPetal ? 5.5 + Math.random() * 4.5 : 4 + Math.random() * 5,
        alpha: 1,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.09,
        color: palette[i % palette.length],
        isPetal,
        isPaw,
        isBubble
      });
    }
  }

  function tick() {
    ctx.clearRect(0, 0, width, height);

    for (const m of motes) {
      m.x += m.vx + Math.sin(m.phase) * (m.isPetal ? 0.42 : 0.2);
      m.y += m.vy;
      m.phase += 0.02;
      if (m.isPetal) {
        m.angle += m.spin;
        if (m.y > height + 20) {
          m.y = -18;
          m.x = Math.random() * width;
        }
        if (m.x > width + 20) m.x = -15;
        else if (m.x < -20) m.x = width + 15;
        const tilt = 0.65 + 0.35 * Math.cos(m.phase * 1.35);
        drawSakuraPetal(m.x, m.y, m.r * 1.45, m.angle, tilt, m.color, m.alpha);
      } else {
        if (m.y < -20) {
          m.y = height + 15;
          m.x = Math.random() * width;
        }
        if (m.isBubble) {
          drawBubble(m.x, m.y, m.r * 1.35, m.alpha * (0.7 + 0.3 * Math.sin(m.phase)));
        } else if (m.isPaw) {
          drawTinyPaw(m.x, m.y, m.r * 1.7, theme.colors.gold, m.alpha * 0.55);
        } else {
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
          ctx.fillStyle = theme.colors.gold;
          ctx.globalAlpha = m.alpha * (0.6 + 0.4 * Math.sin(m.phase));
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
    }

    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.x += b.vx;
      b.y += b.vy;
      b.vy += b.isPetal ? 0.08 : 0.12;
      b.alpha -= 0.018;
      if (b.alpha <= 0) {
        bursts.splice(i, 1);
        continue;
      }
      if (b.isPetal) {
        b.angle += b.spin;
        drawSakuraPetal(b.x, b.y, b.size * 1.25, b.angle, 0.82, b.color, b.alpha);
      } else if (b.isBubble) {
        drawBubble(b.x, b.y, b.size * 0.9, b.alpha);
      } else if (b.isPaw) {
        drawTinyPaw(b.x, b.y, b.size * 1.4, b.color, b.alpha);
      } else {
        ctx.save();
        ctx.globalAlpha = b.alpha;
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.size * 0.65, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    animId = requestAnimationFrame(tick);
  }
  tick();

  return {
    triggerBurst,
    destroy() {
      if (animId) cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
    }
  };
}

export function mountBirthdayCard(container, cardRecord, options = {}) {
  const {
    embedded = false,
    skipEnvelope = false,
    resumed = false,
    previewMode = false,
    offlineCapsule = false,
    assetMap = null,
    initialUnlocks = null,
    onUnlockProgress = null,
    onUnlockPermanent = null,
    onClaimGift = null,
    onRedeemVoucher = null,
    onTrackEvent = null,
    onEnvelopeOpen = null,
    onReseal = null
  } = options;

  const unlockState = {
    candle: Boolean(initialUnlocks?.candle),
    polaroid: Boolean(initialUnlocks?.polaroid),
    video: Boolean(initialUnlocks?.video),
    letter: Boolean(initialUnlocks?.letter),
    gift: Boolean(initialUnlocks?.gift)
  };

  function renderOutsideArrowHtml(chapterKey, visible = false) {
    return `
      <div class="pm-outside-arrow-wrap ${visible ? "" : "is-hidden"}" data-arrow-wrap-for="${escapeHtml(chapterKey)}">
        <span class="pm-arrow-stem" aria-hidden="true"></span>
        <span class="pm-arrow-star" aria-hidden="true">✦</span>
        <button type="button" class="pm-outside-arrow" data-arrow-for="${escapeHtml(chapterKey)}" aria-label="往下滑動">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path class="pm-chev-top" d="M7 7.5L12 12.5L17 7.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
            <path class="pm-chev-bot" d="M7 13.5L12 18.5L17 13.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
      </div>
    `;
  }

  const firedEvents = new Set();
  function emitEvent(eventType, meta = null) {
    if (!onTrackEvent || embedded || offlineCapsule) return;
    if (eventType !== "voucher_redeem") {
      if (firedEvents.has(eventType)) return;
      firedEvents.add(eventType);
    }
    try {
      onTrackEvent(eventType, meta);
    } catch (_) {}
  }

  const payload = cardRecord.payload || {};
  const theme = getTheme(payload.themeId);
  const motif = theme.motif || "🐾";
  const foilName = theme.foilName || "金箔";
  const musicBox = createMusicBox();

  const resolveAssetUrl = (url) => {
    if (!url) return "";
    if (assetMap && assetMap[url]) return assetMap[url];
    return url;
  };
  // On screen the theme pictures come in a smaller copy. The offline file carries its own, and saving a poster
  // or enlarging a photo uses the original.
  const screenUrl = (url) =>
    assetMap || !/^\/assets\/themes\/.+\.jpg$/.test(url || "") ? resolveAssetUrl(url) : url.replace(/\.jpg$/, ".webp");

  // Load persisted voucher claims (server DB + localStorage fallback for offline capsules)
  const localClaimsKey =
    cardRecord.slug && !cardRecord.isDemo && !previewMode ? `pm_voucher_claims_${cardRecord.slug}` : null;
  let localSavedClaims = {};
  if (localClaimsKey) {
    try {
      localSavedClaims = JSON.parse(localStorage.getItem(localClaimsKey) || "{}") || {};
    } catch (_) {
      localSavedClaims = {};
    }
  }
  const voucherClaims = {
    ...localSavedClaims,
    ...(cardRecord.voucherClaims || {})
  };

  function persistLocalClaims() {
    if (!localClaimsKey) return;
    try {
      localStorage.setItem(localClaimsKey, JSON.stringify(voucherClaims));
    } catch (_) {}
  }

  // Apply theme variables
  container.innerHTML = "";
  const stage = document.createElement("div");
  stage.className = `pm-stage ${embedded ? "pm-embedded" : ""}`;
  const c = theme.colors;
  stage.style.setProperty("--c-bg", c.bg);
  stage.style.setProperty("--c-bg-sec", c.bgSecondary);
  stage.style.setProperty("--c-surface", c.surface);
  stage.style.setProperty("--c-ink", c.ink);
  stage.style.setProperty("--c-muted", c.muted);
  stage.style.setProperty("--c-accent", c.accent);
  if (theme.isDark) {
    // The accent of a dark theme is light: white on it, or it on white, cannot be read
    stage.style.setProperty("--c-on-accent", c.bg);
    stage.style.setProperty("--c-on-paper", c.bg);
  }
  stage.style.setProperty("--c-accent-soft", c.accentSoft);
  stage.style.setProperty("--c-gold", c.gold);
  stage.style.setProperty("--c-border", c.border);
  stage.style.setProperty("--c-env-body", c.envelopeBody);
  stage.style.setProperty("--c-env-flap", c.envelopeFlap);
  stage.style.setProperty("--paper-blend", theme.paperBlend);

  const recipient = payload.recipientName || "最親愛的你";
  const sender = payload.senderName || "最愛你的人";
  const celebrationDate = payload.celebrationDate || formatDateYmd(Date.now()).replaceAll("/", ".");
  const headline = payload.headline || `祝 ${recipient} 生日快樂`;
  const subtitle = payload.subtitle || "在這個特別的日子裡，把所有溫柔與祝福都寫進這張卡片送給你";
  const photos = Array.isArray(payload.photos) ? payload.photos : [];
  const video = payload.video && payload.video.url ? payload.video : null;
  const mainGift = payload.mainGift || {};
  const vouchers = Array.isArray(payload.vouchers) ? payload.vouchers.filter((v) => v && v.title) : [];
  const hasAnyGift = Boolean(mainGift.title || vouchers.length > 0);
  const giftRevealStyle = payload.giftRevealStyle === "scratch" ? "scratch" : "unbox";
  const hasExistingRedeemedVoucher =
    !embedded && !cardRecord.isDemo && Object.keys(voucherClaims).length > 0;

  const retentionBadgeText = offlineCapsule
    ? "📦 離線珍藏版"
    : cardRecord.isPermanent
      ? "♾️ 已設為永久保存"
      : `⏳ 保留至 ${formatDateYmd(cardRecord.expiresAt)}`;

  const capsuleHref =
    cardRecord.slug
      ? `/api/cards/${encodeURIComponent(cardRecord.slug)}/capsule${
          cardRecord.isDemo && payload.presetId ? `?role=${encodeURIComponent(payload.presetId)}` : ""
        }`
      : "#";

  const photoTrackClass = photos.length === 1 ? "pm-single-mode" : "";

  // Compute which chapters are initially unlocked based on the exact sequential chain
  const orderedKeys = [
    "candle",
    ...(photos.length > 0 ? ["polaroid"] : []),
    ...(video ? ["video"] : []),
    "letter",
    ...(hasAnyGift ? ["gift"] : []),
    "keepsake"
  ];
  const chapterInitiallyVisible = {};
  orderedKeys.forEach((k, idx) => {
    if (idx === 0) {
      chapterInitiallyVisible[k] = true;
    } else {
      const prevKey = orderedKeys[idx - 1];
      chapterInitiallyVisible[k] = Boolean(chapterInitiallyVisible[prevKey] && unlockState[prevKey]);
    }
  });

  stage.innerHTML = `
    <canvas class="pm-particles-canvas"></canvas>

    ${
      previewMode
        ? `<div class="pm-preview-banner" data-role="preview-banner">
             <span class="pm-preview-label">👀 預覽模式<span class="pm-preview-detail">・你的操作不會被對方看到</span></span>
             ${onReseal ? `<button type="button" data-role="preview-restart-btn">從頭再看一次</button>` : ""}
           </div>`
        : ""
    }

    <!-- Floating Audio Toggle -->
    <div class="pm-floating-bar">
      ${
        onReseal
          ? `<button type="button" class="pm-pill-btn ${skipEnvelope ? "" : "pm-hidden"}" data-role="reseal-btn" aria-label="重新封上信封，從頭再拆一次">
               <span>✉️</span><span>重新封上</span>
             </button>`
          : ""
      }
      ${
        payload.musicStyle !== "silent"
          ? `<button type="button" class="pm-pill-btn" data-role="music-btn" aria-label="切換背景音樂">
               <span class="pm-music-disc ${skipEnvelope ? "paused" : ""}" data-role="music-disc">🎵</span>
               <span data-role="music-label">${skipEnvelope ? "點此播放配樂" : "八音盒配樂"}</span>
             </button>`
          : ""
      }
    </div>

    <!-- ACT I: 3D Envelope Opening Stage -->
    <section class="pm-envelope-screen ${skipEnvelope ? "pm-hidden" : ""}" data-role="envelope-screen">
      <div class="pm-pre-kicker">SPECIAL BIRTHDAY DELIVERY · ${escapeHtml(celebrationDate)}</div>
      <div class="pm-envelope-wrap" data-role="envelope-wrap">
        <div class="pm-envelope-box">
          <div class="pm-envelope-letter-peek">
            <div style="font-size:12px;color:var(--c-accent);letter-spacing:0.15em;">FOR YOU</div>
            <div style="font-size:18px;font-weight:700;margin-top:4px;">${escapeHtml(headline)}</div>
          </div>
          <div class="pm-envelope-pocket"></div>
          <div class="pm-envelope-flap"></div>
          <button type="button" class="pm-wax-seal-btn" data-role="seal-btn" aria-label="開啟生日卡片">
            <span class="pm-wax-seal-inner">
              <img src="${escapeHtml(screenUrl(theme.assets.seal))}" alt="Wax Seal" fetchpriority="high" />
            </span>
          </button>
          <div class="pm-envelope-recipient">
            <span class="pm-to-label">To: ${escapeHtml(recipient)}</span>
            <span class="pm-postmark">${escapeHtml(celebrationDate)}</span>
          </div>
        </div>
      </div>

      ${
        cardRecord.requiresPasscode && !cardRecord.passcodeUnlocked
          ? `<div class="pm-passcode-box">
               <span style="font-size:12px;color:var(--c-muted);">🔒 提示：${escapeHtml(payload.passcodeHint || "專屬密碼")}</span>
               <input type="password" class="pm-passcode-input" data-role="passcode-input" placeholder="輸入密碼後點封蠟" />
               <span style="font-size:12px;color:#d9534f;display:none;" data-role="passcode-err">密碼不對喔，再試一次～</span>
             </div>`
          : ""
      }

      <div class="pm-seal-caption" data-role="seal-caption">${escapeHtml(theme.sealPrompt)}</div>
    </section>

    <!-- MAIN STORYBOOK CONTENT -->
    <main class="pm-card-content ${skipEnvelope ? "" : "pm-hidden"}" data-role="card-main">
      <!-- ACT II: Hero Illustration & Interactive Candle (No outside arrow; must blow out candle!) -->
      <div class="pm-chapter" data-chapter="candle">
        <section class="pm-section-card" data-animate data-role="hero-section">
          <div class="pm-eyebrow">✦ ${escapeHtml(celebrationDate)} · HAPPY BIRTHDAY ✦</div>
          <h1 class="pm-hero-title">${escapeHtml(headline)}</h1>
          <p class="pm-hero-subtitle">${escapeHtml(subtitle)}</p>

          <div class="pm-hero-art-wrap" data-role="hero-art" title="點我有小彩蛋！">
            <img src="${escapeHtml(screenUrl(theme.assets.hero))}" alt="Birthday Illustration" fetchpriority="low" />
            <div class="pm-easter-toast" data-role="easter-toast">${escapeHtml(theme.easterEggToast)}</div>
          </div>

          <div class="pm-candle-box ${unlockState.candle ? "blown" : ""}" data-role="candle-box">
            <button type="button" class="pm-candle-btn" data-role="candle-btn" aria-label="吹熄生日蠟燭">
              <div class="pm-flame"></div>
              <div class="pm-wick"></div>
              <div class="pm-candle-stick"></div>
            </button>
            <div class="pm-candle-hint" data-role="candle-text">
              ${
                unlockState.candle
                  ? `<div class="pm-wish-reveal">✨ <strong>${escapeHtml(
                      payload.candleWishText || "願你今年所有的願望都一一實現，健康快樂每一天！"
                    )}</strong></div>`
                  : "🕯️ 許個願，點一下燭火吹熄蠟燭吧！"
              }
            </div>
          </div>
        </section>
      </div>

      <!-- ACT III: Polaroid Photo Memories -->
      ${
        photos.length > 0
          ? `<div class="pm-chapter ${chapterInitiallyVisible.polaroid ? "" : "pm-chapter-locked"}" data-chapter="polaroid">
               <section class="pm-section-card" data-animate data-role="polaroid-section">
                 <div class="pm-eyebrow">✦ PRECIOUS MOMENTS · 珍藏瞬間 ✦</div>
                 <h2 style="font-size:24px;text-align:center;font-weight:700;margin:0 0 8px;">閃亮的回憶拍立得</h2>
                 <div style="text-align:center;">
                   ${
                     photos.length > 1
                       ? `<div class="pm-polaroid-swipe-badge">
                            <span class="pm-swipe-arrow-left">👈</span>
                            <span data-role="polaroid-counter">左右滑動翻看 · 1 / ${photos.length}</span>
                            <span class="pm-swipe-arrow-right">👉</span>
                          </div>`
                       : `<p style="font-size:13px;color:var(--c-muted);margin:0 0 12px;font-family:'PingFang TC',sans-serif;">點擊拍立得可放大檢視 📸</p>`
                   }
                 </div>

                 <div class="pm-polaroid-shell ${photos.length > 1 ? "has-multiple" : ""}">
                   ${
                     photos.length > 1
                       ? `<button type="button" class="pm-polaroid-nav-btn prev" data-role="polaroid-prev" aria-label="上一張照片">‹</button>
                          <button type="button" class="pm-polaroid-nav-btn next" data-role="polaroid-next" aria-label="下一張照片">›</button>`
                       : ""
                   }
                   <div class="pm-polaroid-track ${photoTrackClass}" data-role="polaroid-track">
                     ${photos
                       .map(
                         (p, idx) => `
                       <figure class="pm-polaroid-card" data-photo-idx="${idx}" style="margin:0;">
                         <div class="pm-polaroid-img-box">
                           <img src="${escapeHtml(screenUrl(p.url))}" alt="${escapeHtml(p.caption || `Memory ${idx + 1}`)}" loading="lazy" draggable="false" />
                         </div>
                         ${p.caption ? `<figcaption class="pm-polaroid-caption">${escapeHtml(p.caption)}</figcaption>` : ""}
                         ${p.dateTag ? `<div class="pm-polaroid-date">${escapeHtml(p.dateTag)}</div>` : ""}
                       </figure>`
                       )
                       .join("")}
                   </div>
                 </div>

                 ${
                   photos.length > 1
                     ? `<div class="pm-polaroid-dots" data-role="polaroid-dots">
                          ${photos
                            .map(
                              (_, idx) =>
                                `<button type="button" class="pm-polaroid-dot ${idx === 0 ? "active" : ""}" data-dot-idx="${idx}" aria-label="第 ${idx + 1} 張"></button>`
                            )
                            .join("")}
                        </div>`
                     : ""
                 }
               </section>
               ${renderOutsideArrowHtml("polaroid", unlockState.polaroid)}
             </div>`
          : ""
      }

      <!-- ACT IV: Cinema Video Reel -->
      ${
        video
          ? `<div class="pm-chapter ${chapterInitiallyVisible.video ? "" : "pm-chapter-locked"}" data-chapter="video">
               <section class="pm-section-card" data-animate data-role="video-section">
                 <div class="pm-eyebrow">✦ MEMORY REEL · 專屬短片 ✦</div>
                 <h2 style="font-size:24px;text-align:center;font-weight:700;margin:0 0 16px;">想給你看的一段畫面</h2>
                 <div class="pm-video-frame">
                   <video controls playsinline preload="metadata" data-role="card-video" src="${escapeHtml(resolveAssetUrl(video.url))}"></video>
                 </div>
                 ${video.caption ? `<p class="pm-video-caption">${escapeHtml(video.caption)}</p>` : ""}
                 <div class="pm-video-help" data-role="video-help" hidden>
                   <p data-role="video-help-text" role="status"></p>
                   <div class="pm-video-help-actions">
                     <button type="button" class="pm-pill-btn" data-role="video-skip">先看後面的信</button>
                     <button type="button" class="pm-pill-btn" data-role="video-retry">再試一次</button>
                     <a class="pm-pill-btn" data-role="video-download" href="${escapeHtml(resolveAssetUrl(video.url))}" download="${escapeHtml(`生日影片${/\.\w+$/.exec(video.url)?.[0] || ""}`)}">下載影片</a>
                   </div>
                 </div>
               </section>
               ${renderOutsideArrowHtml("video", unlockState.video)}
             </div>`
          : ""
      }

      <!-- ACT V: Heartfelt Letter -->
      <div class="pm-chapter ${chapterInitiallyVisible.letter ? "" : "pm-chapter-locked"}" data-chapter="letter">
        <section class="pm-section-card" data-animate data-role="letter-section">
          <div data-role="letter-focus-zone">
            <div class="pm-eyebrow">✦ HEARTFELT LETTER · 寫給你的話 ✦</div>
            <div style="display:flex;justify-content:flex-end;margin-bottom:10px;">
              <button type="button" class="pm-pill-btn" data-role="typewriter-btn" style="font-size:12.5px;padding:6px 14px;border-color:var(--c-accent);color:var(--c-accent);font-weight:600;">
                📖 直接顯示全部
              </button>
            </div>
          </div>
          <div class="pm-letter-paper">
            <div class="pm-letter-salutation">親愛的 ${escapeHtml(recipient)}：</div>
            <div class="pm-letter-body" data-role="letter-body"></div>
            <div class="pm-letter-footer is-waiting" data-role="letter-footer">
              <div class="pm-letter-sign">${escapeHtml(sender)} 敬上 · ${escapeHtml(celebrationDate)}</div>
              ${
                payload.letterPs
                  ? `<div class="pm-letter-ps"><strong>P.S. 悄悄話：</strong>${escapeHtml(payload.letterPs)}</div>`
                  : ""
              }
            </div>
          </div>
          <img class="pm-vignette-art" data-role="vignette-cat" loading="lazy" src="${escapeHtml(screenUrl(theme.assets.vignette))}" alt="Cozy Vignette" />
        </section>
        ${renderOutsideArrowHtml("letter", unlockState.letter)}
      </div>

      <!-- ACT VI: Interactive Gift & Vouchers -->
      ${
        hasAnyGift
          ? `<div class="pm-chapter ${chapterInitiallyVisible.gift ? "" : "pm-chapter-locked"}" data-chapter="gift">
               <section class="pm-section-card" data-animate data-role="gift-section">
                 <div class="pm-eyebrow">✦ SURPRISE GIFT · 生日禮物 ✦</div>
                 <h2 style="font-size:24px;text-align:center;font-weight:700;margin:0 0 10px;">專屬驚喜心意</h2>

                 ${
                   giftRevealStyle === "scratch"
                     ? `<!-- Metallic Cat-Paw Scratch Card -->
                        <p style="font-size:13px;text-align:center;color:var(--c-muted);margin:0 0 14px;font-family:'PingFang TC',sans-serif;" data-role="scratch-hint">
                          ${motif} 用手指或滑鼠刮開${foilName}，揭曉生日禮物！
                        </p>
                        <div class="pm-scratch-container" data-role="scratch-wrap">
                          <canvas class="pm-scratch-canvas ${hasExistingRedeemedVoucher || unlockState.gift ? "cleared" : ""}" data-role="scratch-canvas"></canvas>
                          <div data-role="gift-inner-slot"></div>
                        </div>
                        <div style="text-align:center;margin-top:10px;">
                          <button type="button" class="pm-pill-btn" data-role="instant-reveal-btn" style="font-size:12px;${hasExistingRedeemedVoucher || unlockState.gift ? "display:none;" : ""}">✨ 直接揭曉禮物</button>
                        </div>`
                     : `<!-- 3-Stage Progressive Ribbon & Wrapping Unbox -->
                        <div class="pm-gift-unbox-stage" data-role="unbox-stage" style="${hasExistingRedeemedVoucher || unlockState.gift ? "display:none;" : ""}">
                          <div class="pm-unbox-steps" data-role="unbox-dots">
                            <span class="pm-unbox-step-dot"></span>
                            <span class="pm-unbox-step-dot"></span>
                            <span class="pm-unbox-step-dot"></span>
                          </div>
                          <p style="font-size:14px;color:var(--c-muted);margin:0 0 6px;font-family:'PingFang TC',sans-serif;font-weight:500;" data-role="unbox-status">
                            🎀 點擊禮盒拆開蝴蝶結！（0 / 3）
                          </p>
                          <button type="button" class="pm-gift-art-btn" data-role="unbox-btn" data-unbox-step="0" aria-label="拆開生日禮物">
                            <div class="pm-unbox-visual">
                              <img class="pm-gift-base-img" loading="lazy" src="${escapeHtml(screenUrl(theme.assets.gift))}" alt="Gift Box" />
                              <div class="pm-wrap-left"></div>
                              <div class="pm-wrap-right"></div>
                              <div class="pm-ribbon-v"></div>
                              <div class="pm-ribbon-h"></div>
                              <div class="pm-ribbon-bow">
                                <span class="pm-bow-emoji">🎀</span>
                                <span class="pm-gift-tag">FOR YOU</span>
                              </div>
                              <div class="pm-unbox-glow"></div>
                              <div class="pm-unbox-sparkles">✨ 🎁 ✨</div>
                            </div>
                          </button>
                        </div>
                        <div data-role="gift-unboxed-slot" style="${hasExistingRedeemedVoucher || unlockState.gift ? "display:block;" : "display:none;"}"></div>`
                 }
               </section>
               ${renderOutsideArrowHtml("gift", hasExistingRedeemedVoucher || unlockState.gift)}
             </div>`
          : ""
      }

      <!-- ACT VII: Simplified Preservation Vault -->
      <div class="pm-chapter ${chapterInitiallyVisible.keepsake ? "" : "pm-chapter-locked"}" data-chapter="keepsake">
        <section class="pm-section-card" data-animate data-role="keepsake-section">
        <div class="pm-eyebrow">✦ KEEPSAKE · 收藏這份祝福 ✦</div>
        <div style="text-align:center;">
          <div style="display:inline-block;padding:5px 14px;border-radius:999px;background:var(--c-accent-soft);color:var(--c-ink);font-size:12.5px;font-family:'PingFang TC',sans-serif;font-weight:600;" data-role="retention-pill">
            ${escapeHtml(retentionBadgeText)}
          </div>
        </div>

        <div class="pm-vault-grid">
          ${
            !offlineCapsule && cardRecord.slug && !embedded
              ? `<a class="pm-vault-btn" data-role="capsule-download-link" href="${escapeHtml(capsuleHref)}" download>
                   <span style="font-size:24px;">📦</span>
                   <strong>下載離線收藏檔</strong>
                   <span>單檔保存・無網路也能開</span>
                 </a>`
              : `<button type="button" class="pm-vault-btn" data-role="capsule-preview-tip">
                   <span style="font-size:24px;">📦</span>
                   <strong>${offlineCapsule ? "離線珍藏版" : "下載離線收藏檔"}</strong>
                   <span>${offlineCapsule ? "此檔案可永久離線開啟" : "發佈後即可下載保存"}</span>
                 </button>`
          }

          <button type="button" class="pm-vault-btn" data-role="poster-btn">
            <span style="font-size:24px;">📸</span>
            <strong data-role="poster-btn-label">儲存紀念海報</strong>
            <span>產生長圖存入手機相簿</span>
          </button>

          ${
            !offlineCapsule && !cardRecord.isPermanent && !embedded
              ? `<button type="button" class="pm-vault-btn" data-role="forever-btn">
                   <span style="font-size:24px;">♾️</span>
                   <strong>設為永久保存</strong>
                   <span>輸入密語解除 30 天期限</span>
                 </button>`
              : `<div class="pm-vault-btn" style="opacity:0.88;cursor:default;">
                   <span style="font-size:24px;">♾️</span>
                   <strong>${cardRecord.isPermanent || offlineCapsule ? "已永久保存" : "支援永久保存"}</strong>
                   <span>${cardRecord.isPermanent || offlineCapsule ? "不受 30 天期限限制" : "發佈後可設為不過期"}</span>
                 </div>`
          }
        </div>

        <div data-role="forever-drawer" style="display:none;margin-top:14px;padding:14px;border-radius:14px;background:var(--c-bg);border:1px solid var(--c-border);text-align:center;font-family:'PingFang TC',sans-serif;">
          <div style="font-size:13px;margin-bottom:8px;">輸入永久保存密語：</div>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            <input type="text" data-role="forever-input" placeholder="輸入密語" style="padding:8px 12px;border-radius:8px;border:1px solid var(--c-border);background:var(--c-surface);color:var(--c-ink);font-size:14px;text-transform:uppercase;" />
            <button type="button" class="pm-pill-btn" data-role="forever-submit" style="background:var(--c-accent);color:var(--c-on-accent);border-color:var(--c-accent);">確認解鎖 ✨</button>
          </div>
          <div data-role="forever-msg" style="font-size:12px;margin-top:8px;"></div>
        </div>
        </section>
      </div>
    </main>
  `;

  container.appendChild(stage);

  // Mobile iOS/Android Audio Gesture Unlock: unlock Web Audio synchronously on first touch/click anywhere in stage
  const onFirstStageGesture = () => {
    musicBox.unlockFromGesture();
  };
  stage.addEventListener("touchstart", onFirstStageGesture, { passive: true, capture: true });
  stage.addEventListener("pointerdown", onFirstStageGesture, { passive: true, capture: true });
  stage.addEventListener("click", onFirstStageGesture, { passive: true, capture: true });

  // Helper: locate scroll container (phone preview frame vs main window)
  function getScrollContainer() {
    let el = stage.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = window.getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY)) return el;
      el = el.parentElement;
    }
    return null;
  }

  let activeGlideRaf = null;
  let cancelGlideCleanup = null;

  function stopActiveGlide() {
    if (activeGlideRaf) {
      cancelAnimationFrame(activeGlideRaf);
      activeGlideRaf = null;
    }
    if (cancelGlideCleanup) {
      cancelGlideCleanup();
      cancelGlideCleanup = null;
    }
  }

  // Custom silky cubic-in-out glide that compensates for unrevealed translateY(44px) and yields immediately to user touch/wheel
  function gentleGlideToElement(targetEl, { duration = 1280, topOffset = 38 } = {}) {
    if (!targetEl) return;
    stopActiveGlide();

    const scrollBox = getScrollContainer();
    const startScroll = scrollBox ? scrollBox.scrollTop : window.scrollY;
    const unrevealedShift = targetEl.classList.contains("pm-visible") ? 0 : 28;

    let rawTargetTop = 0;
    if (scrollBox) {
      const boxRect = scrollBox.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      rawTargetTop = startScroll + (targetRect.top - unrevealedShift - boxRect.top) - topOffset;
      const maxScroll = Math.max(0, scrollBox.scrollHeight - scrollBox.clientHeight);
      rawTargetTop = Math.max(0, Math.min(maxScroll, rawTargetTop));
    } else {
      const targetRect = targetEl.getBoundingClientRect();
      rawTargetTop = startScroll + (targetRect.top - unrevealedShift) - topOffset;
      const docEl = document.scrollingElement || document.documentElement;
      const maxScroll = Math.max(0, docEl.scrollHeight - window.innerHeight);
      rawTargetTop = Math.max(0, Math.min(maxScroll, rawTargetTop));
    }

    const distance = rawTargetTop - startScroll;
    if (Math.abs(distance) < 8) {
      targetEl.classList.add("pm-visible");
      return;
    }

    const interruptTarget = scrollBox || window;
    const onUserInterrupt = () => stopActiveGlide();
    interruptTarget.addEventListener("wheel", onUserInterrupt, { passive: true, once: true });
    interruptTarget.addEventListener("touchstart", onUserInterrupt, { passive: true, once: true });
    window.addEventListener("keydown", onUserInterrupt, { passive: true, once: true });
    cancelGlideCleanup = () => {
      interruptTarget.removeEventListener("wheel", onUserInterrupt);
      interruptTarget.removeEventListener("touchstart", onUserInterrupt);
      window.removeEventListener("keydown", onUserInterrupt);
    };

    const startTime = performance.now();
    const easeInOutCubic = (t) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const tickGlide = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = easeInOutCubic(t);
      const nextY = startScroll + distance * eased;

      if (t >= 0.26 && !targetEl.classList.contains("pm-visible")) {
        targetEl.classList.add("pm-visible");
      }

      if (scrollBox) {
        scrollBox.scrollTop = nextY;
      } else {
        window.scrollTo(0, nextY);
      }

      if (t < 1) {
        activeGlideRaf = requestAnimationFrame(tickGlide);
      } else {
        targetEl.classList.add("pm-visible");
        stopActiveGlide();
      }
    };

    activeGlideRaf = requestAnimationFrame(tickGlide);
  }

  // Build Gift Inner Markup helper
  function buildGiftInnerHtml() {
    return `
      <div class="pm-gift-revealed-card">
        <div style="font-size:12px;letter-spacing:0.15em;color:var(--c-accent);font-family:'PingFang TC',sans-serif;font-weight:600;">
          ${escapeHtml(mainGift.badgeText || "🎁 BIRTHDAY SURPRISE")}
        </div>
        ${
          mainGift.title
            ? `<h3 style="font-size:23px;font-weight:700;margin:8px 0;">${escapeHtml(mainGift.title)}</h3>`
            : ""
        }
        ${
          mainGift.imageUrl
            ? `<img src="${escapeHtml(resolveAssetUrl(mainGift.imageUrl))}" alt="Gift" style="max-width:240px;width:100%;border-radius:14px;margin:10px auto;display:block;border:1px solid var(--c-border);" />`
            : ""
        }
        ${
          mainGift.description
            ? `<p style="font-size:15.5px;line-height:1.7;color:var(--c-ink);max-width:480px;margin:8px auto;">${escapeHtml(mainGift.description)}</p>`
            : ""
        }
        ${
          mainGift.clueOrUrl
            ? /^https?:\/\//i.test(mainGift.clueOrUrl.trim())
              ? `<a href="${escapeHtml(mainGift.clueOrUrl.trim())}" target="_blank" rel="noopener noreferrer" class="pm-pill-btn" style="margin-top:10px;background:var(--c-accent);color:var(--c-on-accent);border:none;text-decoration:none;">🔗 開啟專屬禮物連結</a>`
              : `<div style="margin-top:12px;padding:10px 14px;border-radius:12px;background:var(--c-bg);border:1px solid var(--c-border);font-size:14px;font-family:'PingFang TC',sans-serif;">
                   🔍 <strong>禮物線索：</strong>${escapeHtml(mainGift.clueOrUrl)}
                 </div>`
            : ""
        }

        ${
          vouchers.length > 0
            ? `<div style="margin-top:20px;text-align:left;">
                 <div style="font-size:13px;font-family:'PingFang TC',sans-serif;color:var(--c-muted);text-align:center;margin-bottom:8px;">
                   🎟️ 點擊兌換券確認後即可蓋章並記錄兌換時間：
                 </div>
                 <div class="pm-voucher-grid">
                   ${vouchers
                     .map((v, idx) => {
                       const claim = voucherClaims[String(idx)];
                       const isClaimed = Boolean(claim && claim.claimedAt);
                       return `
                       <button type="button" class="pm-voucher-item ${isClaimed ? "claimed" : ""}" data-voucher-idx="${idx}">
                         <div style="min-width:0;">
                           <div style="font-size:15px;font-weight:700;color:var(--c-ink);">${escapeHtml(v.icon || motif)} ${escapeHtml(v.title)}</div>
                           ${v.note ? `<div style="font-size:12px;color:var(--c-muted);margin-top:3px;font-family:'PingFang TC',sans-serif;">${escapeHtml(v.note)}</div>` : ""}
                           <div class="pm-voucher-claimed-meta" data-voucher-meta style="${isClaimed ? "" : "display:none;"}">
                             ${isClaimed ? `✅ 已於 ${escapeHtml(formatDateTimeYmdHm(claim.claimedAt))} 兌換` : ""}
                           </div>
                         </div>
                         <span class="pm-voucher-stamp" data-voucher-stamp>${isClaimed ? `${motif} 已兌換` : "立即兌換"}</span>
                       </button>`;
                     })
                     .join("")}
                 </div>
               </div>`
            : ""
        }
      </div>
    `;
  }

  // Particles
  const particlesCanvas = stage.querySelector(".pm-particles-canvas");
  const particles = startAmbientParticles(particlesCanvas, theme);

  // Section & Chapter Gate References
  const polaroidSection = stage.querySelector('[data-role="polaroid-section"]');
  const videoSection = stage.querySelector('[data-role="video-section"]');
  const letterSection = stage.querySelector('[data-role="letter-section"]');
  const letterFocusZone = stage.querySelector('[data-role="letter-focus-zone"]');
  const giftSection = stage.querySelector('[data-role="gift-section"]');

  const typeBtn = stage.querySelector('[data-role="typewriter-btn"]');
  const letterBodyEl = stage.querySelector('[data-role="letter-body"]');
  const letterFooterEl = stage.querySelector('[data-role="letter-footer"]');
  const fullLetterText = payload.letterBody || "生日快樂！願你永遠快樂自在，被滿滿的愛包圍。";

  let typeTimer = null;
  let letterStartDelayTimer = null;
  let singlePhotoTimer = null;
  let letterState = unlockState.letter ? "done" : "idle"; // "idle" | "typing" | "done"
  let letterObserver = null;
  let sectionObserver = null;
  let focusCueObserver = null;
  let bottomScrollCleanup = null;
  let videoGate = null;

  function notifyUnlockChange() {
    if (onUnlockProgress) {
      try {
        onUnlockProgress({ ...unlockState });
      } catch (_) {}
    }
  }

  function isChapterUnlocked(secEl) {
    const ch = secEl?.closest(".pm-chapter");
    return Boolean(ch && !ch.classList.contains("pm-chapter-locked"));
  }

  function activateNextChapter(chapterEl) {
    if (!chapterEl || !chapterEl.classList.contains("pm-chapter-locked")) {
      return chapterEl?.querySelector(".pm-section-card") || null;
    }
    chapterEl.classList.remove("pm-chapter-locked");
    const secEl = chapterEl.querySelector(".pm-section-card");
    if (!secEl) return null;

    if (sectionObserver) {
      sectionObserver.observe(secEl);
    } else {
      secEl.classList.add("pm-visible");
    }

    const chKey = chapterEl.getAttribute("data-chapter");
    if (chKey === "polaroid") {
      if (focusCueObserver) focusCueObserver.observe(secEl);
      requestAnimationFrame(() => {
        const trk = stage.querySelector('[data-role="polaroid-track"]');
        const allVisibleAtOnce = !trk || trk.scrollWidth <= trk.clientWidth + 16;
        if ((photos.length === 1 || allVisibleAtOnce) && !unlockState.polaroid) {
          clearTimeout(singlePhotoTimer);
          singlePhotoTimer = setTimeout(() => completeChapter("polaroid"), 1600);
        }
      });
    } else if (chKey === "video") {
      if (focusCueObserver) focusCueObserver.observe(secEl);
      videoGate?.unlocked();
    } else if (chKey === "letter") {
      if (letterObserver && letterState === "idle") {
        letterObserver.observe(letterFocusZone || letterSection);
      }
    } else if (chKey === "gift") {
      if (focusCueObserver) focusCueObserver.observe(secEl);
      if (giftRevealStyle === "scratch") {
        requestAnimationFrame(initScratchCard);
      }
      if (hasExistingRedeemedVoucher || unlockState.gift) {
        completeChapter("gift");
      }
    }
    return secEl;
  }

  // Complete a chapter's task -> show outside floating arrow (except candle/keepsake) & unlock ONLY the single immediate next chapter!
  function completeChapter(chapterKey) {
    unlockState[chapterKey] = true;
    notifyUnlockChange();

    const currentChapter = stage.querySelector(`[data-chapter="${chapterKey}"]`);
    if (!currentChapter) return null;

    if (chapterKey !== "candle" && chapterKey !== "keepsake") {
      const arrowWrap = currentChapter.querySelector(`[data-arrow-wrap-for="${chapterKey}"]`);
      if (arrowWrap) arrowWrap.classList.remove("is-hidden");
    }

    const nextChapter = currentChapter.nextElementSibling;
    if (nextChapter && nextChapter.classList.contains("pm-chapter")) {
      return activateNextChapter(nextChapter);
    }
    return null;
  }

  function finishLetterImmediately() {
    clearTimeout(typeTimer);
    clearTimeout(letterStartDelayTimer);
    typeTimer = null;
    letterState = "done";
    emitEvent("letter_read");
    if (letterBodyEl) {
      letterBodyEl.textContent = fullLetterText;
      letterBodyEl.classList.remove("is-typing");
    }
    if (letterFooterEl) {
      letterFooterEl.classList.remove("is-waiting");
    }
    if (typeBtn) {
      typeBtn.textContent = "🖋️ 重新慢讀";
    }
    completeChapter("letter");
  }

  if (unlockState.letter) {
    if (letterBodyEl) letterBodyEl.textContent = fullLetterText;
    if (letterFooterEl) letterFooterEl.classList.remove("is-waiting");
    if (typeBtn) typeBtn.textContent = "🖋️ 重新慢讀";
  }

  function startLetterTypewriter() {
    if (!letterBodyEl) return;
    clearTimeout(typeTimer);
    clearTimeout(letterStartDelayTimer);
    letterState = "typing";
    emitEvent("letter_read");
    letterBodyEl.textContent = "";
    letterBodyEl.classList.add("is-typing");
    if (letterFooterEl) letterFooterEl.classList.add("is-waiting");
    if (typeBtn) typeBtn.textContent = "📖 直接顯示全部";

    let charIdx = 0;
    const stepChar = () => {
      if (letterState !== "typing") return;
      const ch = fullLetterText.charAt(charIdx);
      letterBodyEl.textContent += ch;
      charIdx += 1;
      if (charIdx >= fullLetterText.length) {
        finishLetterImmediately();
        return;
      }
      const isPausePunct = /[，。！？；\n]/.test(ch);
      typeTimer = setTimeout(stepChar, isPausePunct ? 145 : 50);
    };
    stepChar();
  }

  if (typeBtn) {
    typeBtn.addEventListener("click", () => {
      if (letterState === "done") {
        startLetterTypewriter();
      } else {
        finishLetterImmediately();
      }
    });
  }

  // Bind outside floating arrows so tapping an arrow smoothly glides to the unlocked next card
  stage.querySelectorAll(".pm-outside-arrow").forEach((arrowBtn) => {
    arrowBtn.addEventListener("click", () => {
      const ch = arrowBtn.closest(".pm-chapter");
      const nextCh = ch?.nextElementSibling;
      if (nextCh && !nextCh.classList.contains("pm-chapter-locked")) {
        const nextSec = nextCh.querySelector(".pm-section-card");
        if (nextSec) gentleGlideToElement(nextSec, { duration: 1020, topOffset: 28 });
      }
    });
  });

  // Progressive Section Reveal + Strict Active-Zone Triggers
  const activateContentObservers = () => {
    const cards = Array.from(stage.querySelectorAll("[data-animate]"));
    const scrollRoot = getScrollContainer();

    if (cards[0]) {
      cards[0].classList.add("pm-visible");
    }

    if (!("IntersectionObserver" in window)) {
      cards.filter((el) => isChapterUnlocked(el)).forEach((el) => el.classList.add("pm-visible"));
      if (isChapterUnlocked(letterSection) && letterState === "idle") startLetterTypewriter();
      return;
    }

    // 1. Smooth fade-up as soon as an unlocked next card enters the bottom of the screen (zero blank space!)
    sectionObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && isChapterUnlocked(entry.target)) {
            entry.target.classList.add("pm-visible");
            sectionObserver.unobserve(entry.target);
          }
        });
      },
      { root: scrollRoot, rootMargin: "0px 0px -5% 0px", threshold: 0.04 }
    );
    cards
      .slice(1)
      .filter((el) => isChapterUnlocked(el))
      .forEach((el) => sectionObserver.observe(el));

    // Safety net: ensure bottom-most unlocked card reveals & short letters trigger when scrolled to bottom
    const scrollListenerTarget = scrollRoot || window;
    const onScrollCheckBottom = () => {
      const remaining = scrollRoot
        ? scrollRoot.scrollHeight - scrollRoot.scrollTop - scrollRoot.clientHeight
        : (document.scrollingElement || document.documentElement).scrollHeight - window.scrollY - window.innerHeight;
      if (remaining < 48) {
        const unlockedCards = cards.filter((el) => isChapterUnlocked(el));
        const lastUnlocked = unlockedCards[unlockedCards.length - 1];
        if (lastUnlocked) {
          lastUnlocked.classList.add("pm-visible");
          if (lastUnlocked === letterSection && letterState === "idle") {
            if (letterObserver) letterObserver.disconnect();
            letterStartDelayTimer = setTimeout(() => {
              if (letterState === "idle") startLetterTypewriter();
            }, 380);
          }
        }
      }
    };
    scrollListenerTarget.addEventListener("scroll", onScrollCheckBottom, { passive: true });
    bottomScrollCleanup = () => scrollListenerTarget.removeEventListener("scroll", onScrollCheckBottom);

    // 2. Letter slow-read starts when user scrolls into the letter's reading area
    const letterAnchor = letterFocusZone || letterSection;
    if (letterAnchor) {
      letterObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting && letterState === "idle" && isChapterUnlocked(letterSection)) {
              letterSection.classList.add("pm-visible");
              letterObserver.disconnect();
              letterStartDelayTimer = setTimeout(() => {
                if (letterState === "idle") startLetterTypewriter();
              }, 420);
            }
          });
        },
        { root: scrollRoot, rootMargin: "-8% 0px -30% 0px", threshold: 0.45 }
      );
      if (isChapterUnlocked(letterSection) && letterState === "idle") {
        letterObserver.observe(letterAnchor);
      }
    }

    // 3. Subtle entrance cues when user focuses on Polaroids or Gift Box
    focusCueObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting || !isChapterUnlocked(entry.target)) return;
          focusCueObserver.unobserve(entry.target);
          const role = entry.target.getAttribute("data-role");
          if (role === "polaroid-section") {
            const trk = stage.querySelector('[data-role="polaroid-track"]');
            const allVisibleAtOnce = !trk || trk.scrollWidth <= trk.clientWidth + 16;
            if (photos.length > 1 && !allVisibleAtOnce) {
              if (trk) {
                setTimeout(() => trk.classList.add("pm-peek-nudge"), 450);
              }
            } else if (!unlockState.polaroid) {
              clearTimeout(singlePhotoTimer);
              singlePhotoTimer = setTimeout(() => completeChapter("polaroid"), 1600);
            }
          } else if (role === "video-section") {
            videoGate?.reached();
          } else if (role === "gift-section") {
            const uBtn = stage.querySelector('[data-role="unbox-btn"]');
            if (uBtn && uBtn.getAttribute("data-unbox-step") === "0") {
              setTimeout(() => uBtn.classList.add("wobble"), 500);
            }
          }
        });
      },
      { root: scrollRoot, rootMargin: "-8% 0px -30% 0px", threshold: 0.3 }
    );
    if (polaroidSection && isChapterUnlocked(polaroidSection)) {
      focusCueObserver.observe(polaroidSection);
    }
    if (videoSection && isChapterUnlocked(videoSection)) {
      focusCueObserver.observe(videoSection);
    }
    if (giftSection && isChapterUnlocked(giftSection)) {
      focusCueObserver.observe(giftSection);
    }
  };

  function notifyEnvelopeOpen() {
    if (!onEnvelopeOpen) return;
    try {
      onEnvelopeOpen();
    } catch (_) {}
  }

  if (skipEnvelope) {
    if (cardRecord.passcodeUnlocked && !resumed) {
      emitEvent("envelope_open");
      notifyEnvelopeOpen();
      if (payload.musicStyle !== "silent") {
        musicBox.start(payload.musicStyle || "music-box");
        const mDisc = stage.querySelector('[data-role="music-disc"]');
        const mLabel = stage.querySelector('[data-role="music-label"]');
        if (mDisc) {
          mDisc.dataset.started = "1";
          mDisc.classList.remove("paused");
        }
        if (mLabel) mLabel.textContent = "八音盒配樂";
      }
    }
    activateContentObservers();
  }

  // Music Button
  const musicBtn = stage.querySelector('[data-role="music-btn"]');
  const musicDisc = stage.querySelector('[data-role="music-disc"]');
  const musicLabel = stage.querySelector('[data-role="music-label"]');
  if (musicBtn) {
    musicBtn.addEventListener("click", () => {
      if (skipEnvelope && !musicDisc.dataset.started) {
        musicDisc.dataset.started = "1";
        musicBox.start(payload.musicStyle || "music-box");
        musicDisc.classList.remove("paused");
        musicLabel.textContent = "八音盒配樂";
        return;
      }
      const muted = musicBox.toggleMute();
      musicDisc.classList.toggle("paused", muted);
      musicLabel.textContent = muted ? "配樂已靜音" : "八音盒配樂";
    });
  }

  // Envelope Unsealing Ceremony
  const envScreen = stage.querySelector('[data-role="envelope-screen"]');
  const envWrap = stage.querySelector('[data-role="envelope-wrap"]');
  const sealBtn = stage.querySelector('[data-role="seal-btn"]');
  const sealCaption = stage.querySelector('[data-role="seal-caption"]');
  const cardMain = stage.querySelector('[data-role="card-main"]');
  const passcodeInput = stage.querySelector('[data-role="passcode-input"]');
  const passcodeErr = stage.querySelector('[data-role="passcode-err"]');

  let unsealing = false;
  async function handleOpenEnvelope() {
    if (unsealing) return;
    // Unlock mobile Web Audio synchronously inside user tap gesture BEFORE any async await or setTimeout!
    musicBox.unlockFromGesture();

    if (cardRecord.requiresPasscode && !cardRecord.passcodeUnlocked && options.onVerifyPasscode) {
      const val = passcodeInput ? passcodeInput.value : "";
      const ok = await options.onVerifyPasscode(val);
      if (ok !== true) {
        if (passcodeErr) {
          passcodeErr.textContent = ok?.error || "密碼不對喔，再試一次～";
          passcodeErr.style.display = "block";
        }
        return;
      }
      cardRecord.passcodeUnlocked = true;
      // The host may have remounted a fresh, unlocked card in our place: stop driving this detached one
      if (!stage.isConnected) return;
    }

    unsealing = true;
    emitEvent("envelope_open");
    notifyEnvelopeOpen();
    musicBox.playSealOpen();
    if (payload.musicStyle !== "silent") {
      setTimeout(() => musicBox.start(payload.musicStyle || "music-box"), 520);
    }

    const rect = sealBtn.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    particles.triggerBurst(
      rect.left - stageRect.left + rect.width / 2,
      rect.top - stageRect.top + rect.height / 2,
      40
    );

    envWrap.classList.add("is-unsealing");
    setTimeout(() => {
      envScreen.classList.add("pm-opening-fade");
    }, 780);
    setTimeout(() => {
      envScreen.classList.add("pm-hidden");
      cardMain.classList.remove("pm-hidden");
      if (resealBtn) resealBtn.classList.remove("pm-hidden");
      activateContentObservers();
      if (giftRevealStyle === "scratch" && hasAnyGift && isChapterUnlocked(giftSection)) {
        initScratchCard();
      }
    }, 1350);
  }

  if (sealBtn) sealBtn.addEventListener("click", handleOpenEnvelope);

  // Reseal: forget this device's progress and replay the whole unsealing ceremony
  const resealBtn = stage.querySelector('[data-role="reseal-btn"]');
  if (resealBtn) {
    resealBtn.addEventListener("click", () => {
      const ok = window.confirm("要重新封上信封、從頭再拆一次嗎？\n（已兌換的券不會受影響）");
      if (!ok) return;
      onReseal();
    });
  }

  const previewRestartBtn = stage.querySelector('[data-role="preview-restart-btn"]');
  if (previewRestartBtn) {
    previewRestartBtn.addEventListener("click", () => onReseal());
  }
  if (sealCaption) sealCaption.addEventListener("click", handleOpenEnvelope);

  // Hero Art & Vignette Cat Easter Egg
  const heroArt = stage.querySelector('[data-role="hero-art"]');
  const easterToast = stage.querySelector('[data-role="easter-toast"]');
  const vignetteCat = stage.querySelector('[data-role="vignette-cat"]');
  let toastTimer = null;
  function triggerCatEasterEgg(ev) {
    musicBox.playCatPurrBell();
    const stageRect = stage.getBoundingClientRect();
    const x = (ev.clientX || stageRect.width / 2) - stageRect.left;
    const y = (ev.clientY || 240) - stageRect.top;
    particles.triggerBurst(x, y, 18);
    if (easterToast) {
      easterToast.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => easterToast.classList.remove("show"), 2600);
    }
  }
  if (heroArt) heroArt.addEventListener("click", triggerCatEasterEgg);
  if (vignetteCat) {
    vignetteCat.style.cursor = "pointer";
    vignetteCat.addEventListener("click", triggerCatEasterEgg);
  }

  // Interactive Birthday Candle Blow-Out (No arrow on candle card; must blow out -> pause 2.4s -> unlock next & glide!)
  const candleBox = stage.querySelector('[data-role="candle-box"]');
  const candleBtn = stage.querySelector('[data-role="candle-btn"]');
  const candleText = stage.querySelector('[data-role="candle-text"]');
  let candleScrollTimer = null;

  function clearCandlePendingScroll() {
    clearTimeout(candleScrollTimer);
    candleScrollTimer = null;
  }

  if (candleBtn) {
    candleBtn.addEventListener("click", () => {
      musicBox.unlockFromGesture();
      clearCandlePendingScroll();
      stopActiveGlide();

      if (candleBox.classList.contains("blown")) {
        candleBox.classList.remove("blown");
        candleText.textContent = "🕯️ 許個願，點一下燭火吹熄蠟燭吧！";
        return;
      }

      candleBox.classList.add("blown");
      emitEvent("candle_blow");
      musicBox.playCandleWish();
      const r = candleBtn.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      particles.triggerBurst(r.left - sr.left + r.width / 2, r.top - sr.top + 18, 34);

      candleText.innerHTML = `
        <div class="pm-wish-reveal">
          ✨ <strong>${escapeHtml(
            payload.candleWishText || "願你今年所有的願望都一一實現，健康快樂每一天！"
          )}</strong>
        </div>
      `;

      // Pause 2.4s so there is zero empty space below while reading the wish, then unlock ONLY the next chapter & glide down!
      candleScrollTimer = setTimeout(() => {
        clearCandlePendingScroll();
        const nextCardEl = completeChapter("candle");
        if (nextCardEl) {
          requestAnimationFrame(() => {
            gentleGlideToElement(nextCardEl, { duration: 1160, topOffset: 28 });
          });
        }
      }, 2400);
    });
  }

  // Polaroid Horizontal Carousel Controls, Drag-to-Scroll & Lightbox
  const polaroidTrack = stage.querySelector('[data-role="polaroid-track"]');
  const polaroidPrev = stage.querySelector('[data-role="polaroid-prev"]');
  const polaroidNext = stage.querySelector('[data-role="polaroid-next"]');
  const polaroidCounter = stage.querySelector('[data-role="polaroid-counter"]');
  const polaroidDots = stage.querySelectorAll("[data-dot-idx]");
  let didDragPolaroid = false;

  if (polaroidTrack && photos.length > 1) {
    const cards = Array.from(polaroidTrack.querySelectorAll(".pm-polaroid-card"));

    const getActivePhotoIdx = () => {
      const trackCenter = polaroidTrack.scrollLeft + polaroidTrack.clientWidth / 2;
      let bestIdx = 0;
      let minDist = Infinity;
      cards.forEach((cEl, i) => {
        const cCenter = cEl.offsetLeft + cEl.offsetWidth / 2;
        const d = Math.abs(cCenter - trackCenter);
        if (d < minDist) {
          minDist = d;
          bestIdx = i;
        }
      });
      return bestIdx;
    };

    const scrollToPhotoIdx = (idx) => {
      const clamped = Math.max(0, Math.min(cards.length - 1, idx));
      const target = cards[clamped];
      if (!target) return;
      const left = target.offsetLeft - (polaroidTrack.clientWidth - target.offsetWidth) / 2;
      polaroidTrack.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
    };

    const syncCarouselUi = () => {
      const idx = getActivePhotoIdx();
      if (idx > 0) emitEvent("polaroid_interact");
      const reachedEnd =
        idx >= photos.length - 1 ||
        polaroidTrack.scrollLeft + polaroidTrack.clientWidth >= polaroidTrack.scrollWidth - 24;
      if (reachedEnd && !unlockState.polaroid) {
        completeChapter("polaroid");
      }
      if (polaroidCounter) {
        polaroidCounter.textContent = `左右滑動翻看 · ${idx + 1} / ${photos.length}`;
      }
      polaroidDots.forEach((dot, di) => {
        dot.classList.toggle("active", di === idx);
      });
    };

    polaroidTrack.addEventListener("scroll", syncCarouselUi, { passive: true });
    polaroidPrev?.addEventListener("click", () => scrollToPhotoIdx(getActivePhotoIdx() - 1));
    polaroidNext?.addEventListener("click", () => scrollToPhotoIdx(getActivePhotoIdx() + 1));
    polaroidDots.forEach((dot) => {
      dot.addEventListener("click", () => {
        scrollToPhotoIdx(Number(dot.getAttribute("data-dot-idx")));
      });
    });

    // Mouse drag-to-scroll for desktop
    let pointerDown = false;
    let startX = 0;
    let startScrollLeft = 0;
    polaroidTrack.addEventListener("mousedown", (e) => {
      pointerDown = true;
      didDragPolaroid = false;
      startX = e.pageX;
      startScrollLeft = polaroidTrack.scrollLeft;
    });
    window.addEventListener("mousemove", (e) => {
      if (!pointerDown) return;
      const dx = e.pageX - startX;
      if (Math.abs(dx) > 7) {
        didDragPolaroid = true;
        polaroidTrack.scrollLeft = startScrollLeft - dx;
      }
    });
    window.addEventListener("mouseup", () => {
      pointerDown = false;
    });
  }

  stage.querySelectorAll("[data-photo-idx]").forEach((cardEl) => {
    cardEl.addEventListener("click", () => {
      if (didDragPolaroid) {
        didDragPolaroid = false;
        return;
      }
      const idx = Number(cardEl.getAttribute("data-photo-idx"));
      const photo = photos[idx];
      if (!photo) return;
      emitEvent("polaroid_interact");
      const modal = document.createElement("div");
      modal.className = "pm-modal-backdrop";
      modal.innerHTML = `
        <img src="${escapeHtml(resolveAssetUrl(photo.url))}" alt="Memory" />
        ${photo.caption ? `<div style="color:#fff;margin-top:14px;font-size:16px;text-align:center;">${escapeHtml(photo.caption)}</div>` : ""}
        <button type="button" class="pm-pill-btn" style="margin-top:16px;">關閉預覽 ✕</button>
      `;
      modal.addEventListener("click", () => {
        modal.remove();
        if ((photos.length === 1 || idx >= photos.length - 1) && !unlockState.polaroid) {
          completeChapter("polaroid");
        }
      });
      stage.appendChild(modal);
    });
  });

  // Video Auto-Ducking Background Music + Completion Unlock
  const videoEl = stage.querySelector('[data-role="card-video"]');
  if (videoEl) {
    videoEl.addEventListener("play", () => {
      emitEvent("video_play");
      musicBox.pauseForVideo();
    });
    videoEl.addEventListener("timeupdate", () => {
      if (!unlockState.video && videoEl.duration > 0 && videoEl.currentTime / videoEl.duration >= 0.75) {
        completeChapter("video");
      }
    });
    videoEl.addEventListener("pause", () => {
      musicBox.resumeAfterVideo();
      if (!unlockState.video && videoEl.currentTime >= 2.5) {
        completeChapter("video");
      }
    });
    videoEl.addEventListener("ended", () => {
      musicBox.resumeAfterVideo();
      if (!unlockState.video) completeChapter("video");
    });
    videoGate = createVideoGate(videoEl);
  }

  // The letter and gift wait behind the video, so a video this device cannot play must never keep them locked:
  // a failed video opens the next chapter by itself, and one that never gets going offers a way past it.
  function createVideoGate(el) {
    const section = videoSection;
    const help = section.querySelector('[data-role="video-help"]');
    const helpText = section.querySelector('[data-role="video-help-text"]');
    const skipBtn = section.querySelector('[data-role="video-skip"]');
    const retryBtn = section.querySelector('[data-role="video-retry"]');
    const downloadLink = section.querySelector('[data-role="video-download"]');
    let failed = false;
    let stillTimer = null;

    const showHelp = (text) => {
      helpText.textContent = text;
      skipBtn.hidden = failed;
      retryBtn.hidden = !failed;
      downloadLink.hidden = !failed;
      help.hidden = false;
    };
    const openNext = () => {
      if (!unlockState.video && isChapterUnlocked(section)) completeChapter("video");
    };
    const fail = (text) => {
      failed = true;
      clearTimeout(stillTimer);
      showHelp(text);
      openNext();
    };
    // Starts once the viewer reaches the video and starts over whenever the picture moves,
    // so it only runs out while nothing is playing
    const waitForPicture = () => {
      clearTimeout(stillTimer);
      if (failed || unlockState.video || !isChapterUnlocked(section)) return;
      stillTimer = setTimeout(() => showHelp("影片播不出來，或想晚點再看？"), 10000);
    };

    el.addEventListener("error", () => {
      musicBox.resumeAfterVideo();
      fail("這支影片在這裡播不出來。可以先往下看信，或下載影片再看。");
    });
    el.addEventListener("timeupdate", () => {
      if (!failed && el.currentTime > 1 && el.videoWidth === 0) {
        fail("這支影片在這裡只有聲音、沒有畫面。可以先往下看信，或下載影片再看。");
      } else if (!failed) {
        if (el.currentTime > 0) help.hidden = true;
        waitForPicture();
      }
    });
    skipBtn.addEventListener("click", () => {
      help.hidden = true;
      openNext();
      section.closest(".pm-chapter").querySelector(".pm-outside-arrow")?.click();
    });
    retryBtn.addEventListener("click", () => {
      failed = false;
      help.hidden = true;
      el.load();
    });

    return {
      reached: waitForPicture,
      // The video may have failed while this chapter was still locked
      unlocked: () => {
        if (failed) openNext();
        else if (!focusCueObserver) waitForPicture();
      },
      stop: () => clearTimeout(stillTimer)
    };
  }

  // Voucher Redemption Confirmation Dialog & Persistence
  function openVoucherConfirmModal(voucher, idx, onConfirmed) {
    const modal = document.createElement("div");
    modal.className = "pm-modal-backdrop";
    modal.innerHTML = `
      <div class="pm-confirm-dialog" role="dialog" aria-modal="true">
        <div style="font-size:38px;line-height:1;margin-bottom:8px;">${escapeHtml(voucher.icon || motif)}</div>
        <h3 style="font-size:19px;margin:0 0 6px;color:var(--c-ink);">確定要兌換這張券嗎？</h3>
        <div style="font-size:15px;font-weight:700;color:var(--c-accent);margin-bottom:6px;">
          「${escapeHtml(voucher.title)}」
        </div>
        <p style="font-size:13px;line-height:1.6;color:var(--c-muted);margin:0 0 18px;font-family:'PingFang TC',sans-serif;">
          按下確定兌換後，系統會蓋上兌換印章並正式記錄兌換時間喔！
        </p>
        <div style="display:flex;gap:10px;justify-content:center;">
          <button type="button" class="pm-pill-btn" data-role="cancel-redeem" style="flex:1;justify-content:center;">先留著</button>
          <button type="button" class="pm-pill-btn" data-role="confirm-redeem" style="flex:1;justify-content:center;background:var(--c-accent);color:var(--c-on-accent);border-color:var(--c-accent);font-weight:700;">
            確定兌換 ${motif}
          </button>
        </div>
      </div>
    `;

    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.remove();
    });
    modal.querySelector('[data-role="cancel-redeem"]').addEventListener("click", () => modal.remove());

    const confirmBtn = modal.querySelector('[data-role="confirm-redeem"]');
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "記錄中…";
      try {
        await onConfirmed();
        modal.remove();
      } catch (err) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "重試兌換";
      }
    });

    stage.appendChild(modal);
  }

  function bindVoucherStamps(rootEl) {
    rootEl.querySelectorAll("[data-voucher-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-voucher-idx"));
        const voucher = vouchers[idx];
        if (!voucher) return;

        const existing = voucherClaims[String(idx)];
        if (existing && existing.claimedAt) {
          musicBox.playCatPurrBell();
          const metaEl = btn.querySelector("[data-voucher-meta]");
          if (metaEl) {
            metaEl.style.display = "block";
            metaEl.textContent = `✅ 已於 ${formatDateTimeYmdHm(existing.claimedAt)} 兌換（已記錄）`;
          }
          return;
        }

        openVoucherConfirmModal(voucher, idx, async () => {
          let claimedAt = Date.now();
          if (onRedeemVoucher) {
            const res = await onRedeemVoucher(idx);
            if (res && res.claimedAt) claimedAt = res.claimedAt;
          } else if (onClaimGift) {
            onClaimGift();
          }

          voucherClaims[String(idx)] = {
            claimedAt,
            title: voucher.title
          };
          persistLocalClaims();
          emitEvent("voucher_redeem", { voucherIndex: idx, title: voucher.title });

          btn.classList.add("claimed");
          const stamp = btn.querySelector("[data-voucher-stamp]");
          if (stamp) stamp.textContent = `${motif} 已兌換`;
          const metaEl = btn.querySelector("[data-voucher-meta]");
          if (metaEl) {
            metaEl.style.display = "block";
            metaEl.textContent = `✅ 已於 ${formatDateTimeYmdHm(claimedAt)} 兌換`;
          }

          musicBox.playGiftReveal();
          const r = btn.getBoundingClientRect();
          const sr = stage.getBoundingClientRect();
          particles.triggerBurst(r.left - sr.left + r.width / 2, r.top - sr.top + r.height / 2, 28);
        });
      });
    });
  }

  // Gift Mode 1: 3-Stage Progressive Ribbon & Wrapping Unbox
  const unboxBtn = stage.querySelector('[data-role="unbox-btn"]');
  const unboxStage = stage.querySelector('[data-role="unbox-stage"]');
  const unboxStatus = stage.querySelector('[data-role="unbox-status"]');
  const unboxDots = stage.querySelectorAll(".pm-unbox-step-dot");
  const unboxedSlot = stage.querySelector('[data-role="gift-unboxed-slot"]');

  if (unboxedSlot && (hasExistingRedeemedVoucher || unlockState.gift) && giftRevealStyle === "unbox") {
    unboxedSlot.innerHTML = buildGiftInnerHtml();
    bindVoucherStamps(unboxedSlot);
  }

  let tapCount = 0;
  if (unboxBtn && unboxedSlot) {
    unboxBtn.addEventListener("click", () => {
      if (tapCount >= 3) return;
      tapCount += 1;
      unboxBtn.setAttribute("data-unbox-step", String(tapCount));
      unboxDots.forEach((d, i) => d.classList.toggle("done", i < tapCount));

      unboxBtn.classList.remove("wobble");
      void unboxBtn.offsetWidth;
      unboxBtn.classList.add("wobble");

      const r = unboxBtn.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      const cx = r.left - sr.left + r.width / 2;
      const cy = r.top - sr.top + r.height / 2;

      if (tapCount === 1) {
        musicBox.playCatPurrBell();
        particles.triggerBurst(cx, cy - 16, 22);
        unboxStatus.textContent = "🎀 蝴蝶結解開了！再點一下撕開包裝紙！（1 / 3）";
      } else if (tapCount === 2) {
        musicBox.playCandleWish();
        particles.triggerBurst(cx, cy, 34);
        unboxStatus.textContent = "✨ 包裝紙撕開透出金光了！最後點 1 下打開禮盒！（2 / 3）";
      } else {
        emitEvent("gift_unbox");
        musicBox.playGiftReveal();
        particles.triggerBurst(cx, cy, 52);
        unboxStatus.textContent = "🎉 生日驚喜揭曉！";
        setTimeout(() => {
          unboxStage.style.display = "none";
          unboxedSlot.style.display = "block";
          unboxedSlot.innerHTML = buildGiftInnerHtml();
          bindVoucherStamps(unboxedSlot);
          completeChapter("gift");
          if (onClaimGift) onClaimGift();
        }, 290);
      }
    });
  }

  // Gift Mode 2: Metallic Cat-Paw Scratch Card
  let scratchInitialized = false;
  function initScratchCard() {
    if (scratchInitialized) return;
    const wrap = stage.querySelector('[data-role="scratch-wrap"]');
    const canvas = stage.querySelector('[data-role="scratch-canvas"]');
    const innerSlot = stage.querySelector('[data-role="gift-inner-slot"]');
    const instantBtn = stage.querySelector('[data-role="instant-reveal-btn"]');
    if (!wrap || !canvas || !innerSlot) return;

    scratchInitialized = true;
    innerSlot.innerHTML = buildGiftInnerHtml();
    bindVoucherStamps(innerSlot);

    if (hasExistingRedeemedVoucher || unlockState.gift) {
      canvas.classList.add("cleared");
      if (instantBtn) instantBtn.style.display = "none";
      completeChapter("gift");
      return;
    }

    const rect = wrap.getBoundingClientRect();
    const w = (canvas.width = Math.max(280, Math.floor(rect.width)));
    const h = (canvas.height = Math.max(280, Math.floor(rect.height)));
    const sctx = canvas.getContext("2d");

    const grad = sctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, theme.colors.foilStart);
    grad.addColorStop(0.5, "#F6E3BA");
    grad.addColorStop(1, theme.colors.foilEnd);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, w, h);

    sctx.fillStyle = "rgba(58, 45, 39, 0.22)";
    sctx.font = '600 18px "PingFang TC", sans-serif';
    sctx.textAlign = "center";
    sctx.fillText(`✦ 輕輕刮開${foilName} · 揭曉生日禮物 ✦`, w / 2, h / 2 - 8);
    sctx.font = '400 14px "PingFang TC", sans-serif';
    sctx.fillText(`${motif}  ${motif}  ${motif}`, w / 2, h / 2 + 24);

    let isDrawing = false;
    let revealed = false;

    function completeReveal() {
      if (revealed) return;
      revealed = true;
      emitEvent("gift_unbox");
      canvas.classList.add("cleared");
      musicBox.playGiftReveal();
      const sr = stage.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      particles.triggerBurst(wr.left - sr.left + wr.width / 2, wr.top - sr.top + wr.height / 2, 42);
      if (instantBtn) instantBtn.style.display = "none";
      completeChapter("gift");
      if (onClaimGift) onClaimGift();
    }

    function scratchAt(clientX, clientY) {
      if (revealed) return;
      const r = canvas.getBoundingClientRect();
      const x = ((clientX - r.left) / r.width) * canvas.width;
      const y = ((clientY - r.top) / r.height) * canvas.height;
      sctx.globalCompositeOperation = "destination-out";
      sctx.beginPath();
      sctx.arc(x, y, 28, 0, Math.PI * 2);
      sctx.fill();
    }

    function checkClearedRatio() {
      if (revealed) return;
      const data = sctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = 0;
      const step = 16;
      let total = 0;
      for (let i = 3; i < data.length; i += 4 * step) {
        total++;
        if (data[i] < 90) transparent++;
      }
      if (transparent / total > 0.4) {
        completeReveal();
      }
    }

    canvas.addEventListener("mousedown", (e) => {
      isDrawing = true;
      scratchAt(e.clientX, e.clientY);
    });
    window.addEventListener("mousemove", (e) => {
      if (isDrawing) scratchAt(e.clientX, e.clientY);
    });
    window.addEventListener("mouseup", () => {
      if (isDrawing) {
        isDrawing = false;
        checkClearedRatio();
      }
    });

    canvas.addEventListener(
      "touchstart",
      (e) => {
        isDrawing = true;
        const t = e.touches[0];
        if (t) scratchAt(t.clientX, t.clientY);
      },
      { passive: true }
    );
    canvas.addEventListener(
      "touchmove",
      (e) => {
        if (!isDrawing) return;
        e.preventDefault();
        const t = e.touches[0];
        if (t) scratchAt(t.clientX, t.clientY);
      },
      { passive: false }
    );
    canvas.addEventListener("touchend", () => {
      isDrawing = false;
      checkClearedRatio();
    });

    if (instantBtn) instantBtn.addEventListener("click", completeReveal);
  }

  if (skipEnvelope && giftRevealStyle === "scratch" && hasAnyGift && isChapterUnlocked(giftSection)) {
    requestAnimationFrame(initScratchCard);
  }

  // Keepsake Capsule & Poster Tracking + Export
  const capsuleLink = stage.querySelector('[data-role="capsule-download-link"]');
  if (capsuleLink) {
    capsuleLink.addEventListener("click", () => emitEvent("keepsake_save", { kind: "capsule" }));
  }

  const posterBtn = stage.querySelector('[data-role="poster-btn"]');
  const posterLabel = stage.querySelector('[data-role="poster-btn-label"]');
  if (posterBtn) {
    posterBtn.addEventListener("click", async () => {
      emitEvent("keepsake_save", { kind: "poster" });
      const orig = posterLabel.textContent;
      posterLabel.textContent = "產生中…";
      try {
        const blob = await generateKeepsakePosterBlob({ payload, theme, resolveAssetUrl });
        const blobUrl = URL.createObjectURL(blob);
        const filename = `${celebrationDate.replace(/[^0-9]/g, "") || "birthday"}-${recipient}-紀念海報.png`;

        const modal = document.createElement("div");
        modal.className = "pm-modal-backdrop";
        modal.innerHTML = `
          <img src="${blobUrl}" alt="Keepsake Poster" />
          <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;justify-content:center;">
            <a href="${blobUrl}" download="${escapeHtml(filename)}" class="pm-pill-btn" style="background:var(--c-accent);color:var(--c-on-accent);border:none;text-decoration:none;">
              💾 下載紀念海報 (.png)
            </a>
            <button type="button" class="pm-pill-btn" data-role="share-img-btn" style="display:none;">
              📲 分享／存入相簿
            </button>
            <button type="button" class="pm-pill-btn" data-role="close-poster-modal">關閉 ✕</button>
          </div>
          <div style="color:rgba(255,255,255,0.75);font-size:12px;margin-top:8px;font-family:'PingFang TC',sans-serif;">
            手機也可長按圖片儲存至相簿 ✨
          </div>
        `;
        const shareBtn = modal.querySelector('[data-role="share-img-btn"]');
        const fileObj = new File([blob], filename, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
          shareBtn.style.display = "inline-flex";
          shareBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            navigator.share({ files: [fileObj], title: headline }).catch(() => {});
          });
        }
        modal.querySelector('[data-role="close-poster-modal"]').addEventListener("click", () => {
          modal.remove();
        });
        stage.appendChild(modal);
      } finally {
        posterLabel.textContent = orig;
      }
    });
  }

  // Forever Wax Seal Drawer (Clean, no internal Nextcloud details exposed)
  const foreverBtn = stage.querySelector('[data-role="forever-btn"]');
  const foreverDrawer = stage.querySelector('[data-role="forever-drawer"]');
  const foreverInput = stage.querySelector('[data-role="forever-input"]');
  const foreverSubmit = stage.querySelector('[data-role="forever-submit"]');
  const foreverMsg = stage.querySelector('[data-role="forever-msg"]');
  const retentionPill = stage.querySelector('[data-role="retention-pill"]');

  if (foreverBtn && foreverDrawer) {
    foreverBtn.addEventListener("click", () => {
      foreverDrawer.style.display = foreverDrawer.style.display === "none" ? "block" : "none";
    });
  }

  if (foreverSubmit && onUnlockPermanent) {
    foreverSubmit.addEventListener("click", async () => {
      const code = foreverInput.value.trim();
      if (!code) return;
      const result = await onUnlockPermanent(code);
      if (result && result.ok) {
        musicBox.playGiftReveal();
        retentionPill.textContent = "♾️ 已設為永久保存";
        foreverDrawer.innerHTML = `<div style="color:var(--c-accent);font-weight:600;">🎉 已解鎖永久保存！這張卡片不會過期。</div>`;
        if (foreverBtn) foreverBtn.style.display = "none";
      } else {
        foreverMsg.style.color = "#d9534f";
        foreverMsg.textContent = "密語不正確，請再確認一次喔～";
      }
    });
  }

  return {
    destroy() {
      musicBox.stop();
      particles.destroy();
      clearTimeout(typeTimer);
      clearTimeout(letterStartDelayTimer);
      clearTimeout(singlePhotoTimer);
      clearCandlePendingScroll();
      stopActiveGlide();
      if (sectionObserver) sectionObserver.disconnect();
      if (letterObserver) letterObserver.disconnect();
      if (focusCueObserver) focusCueObserver.disconnect();
      if (bottomScrollCleanup) bottomScrollCleanup();
      if (videoGate) videoGate.stop();
    }
  };
}
