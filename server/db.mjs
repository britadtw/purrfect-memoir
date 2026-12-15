import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const EVENT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

const ALLOWED_EVENT_TYPES = new Set([
  "studio_visit",
  "demo_view",
  "card_create",
  "card_view",
  "envelope_open",
  "candle_blow",
  "polaroid_interact",
  "video_play",
  "letter_read",
  "gift_unbox",
  "voucher_redeem",
  "keepsake_save",
  "permanent_seal"
]);

function getTaipeiDayKey(ts) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(ts));
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {}
  return new Date(ts).toISOString().slice(0, 10);
}

function measureDirBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += measureDirBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    }
  } catch (_) {}
  return total;
}

export function createCardStore({ dataDir }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const uploadsDir = path.join(dataDir, "uploads");
  const stagingDir = path.join(uploadsDir, "_staging");
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  const dbPath = path.join(dataDir, "cards.sqlite");
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      payload_json TEXT NOT NULL,
      passcode_hash TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      is_permanent INTEGER NOT NULL DEFAULT 0,
      forever_code TEXT NOT NULL,
      manage_token TEXT NOT NULL,
      views_count INTEGER NOT NULL DEFAULT 0,
      gift_claimed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_cards_slug ON cards(slug);
    CREATE INDEX IF NOT EXISTS idx_cards_expires ON cards(is_permanent, expires_at);

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      slug TEXT,
      visitor_hash TEXT,
      device_type TEXT,
      meta_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_created ON analytics_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_events_type_slug ON analytics_events(event_type, slug);
  `);

  // Safe schema migrations
  const existingCols = new Set(
    db.prepare(`PRAGMA table_info(cards)`).all().map((c) => c.name)
  );
  if (!existingCols.has("nextcloud_folder")) {
    db.exec(`ALTER TABLE cards ADD COLUMN nextcloud_folder TEXT`);
  }
  if (!existingCols.has("nextcloud_archived_at")) {
    db.exec(`ALTER TABLE cards ADD COLUMN nextcloud_archived_at INTEGER`);
  }
  if (!existingCols.has("voucher_claims_json")) {
    db.exec(`ALTER TABLE cards ADD COLUMN voucher_claims_json TEXT NOT NULL DEFAULT '{}'`);
  }
  if (!existingCols.has("last_viewed_at")) {
    db.exec(`ALTER TABLE cards ADD COLUMN last_viewed_at INTEGER`);
  }

  const insertStmt = db.prepare(`
    INSERT INTO cards (
      id, slug, payload_json, passcode_hash, created_at, expires_at,
      is_permanent, forever_code, manage_token, views_count, gift_claimed_at, voucher_claims_json, last_viewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, '{}', NULL)
  `);

  const getBySlugStmt = db.prepare(`SELECT * FROM cards WHERE slug = ?`);
  const incrementViewsStmt = db.prepare(`UPDATE cards SET views_count = views_count + 1, last_viewed_at = ? WHERE id = ?`);
  const markPermanentStmt = db.prepare(`UPDATE cards SET is_permanent = 1 WHERE id = ?`);
  const markNextcloudStmt = db.prepare(`UPDATE cards SET nextcloud_folder = ?, nextcloud_archived_at = ? WHERE id = ?`);
  const markGiftClaimedStmt = db.prepare(`UPDATE cards SET gift_claimed_at = ? WHERE id = ? AND gift_claimed_at IS NULL`);
  const updateVoucherClaimsStmt = db.prepare(`UPDATE cards SET voucher_claims_json = ? WHERE id = ?`);
  const findExpiredStmt = db.prepare(`SELECT id, slug FROM cards WHERE is_permanent = 0 AND expires_at < ?`);
  const deleteByIdStmt = db.prepare(`DELETE FROM cards WHERE id = ?`);

  const insertEventStmt = db.prepare(`
    INSERT INTO analytics_events (event_type, slug, visitor_hash, device_type, meta_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const pruneOldEventsStmt = db.prepare(`DELETE FROM analytics_events WHERE created_at < ?`);
  const detachEventsStmt = db.prepare(`UPDATE analytics_events SET slug = NULL WHERE slug = ?`);

  // secure_delete zeroes freed space in the database file; the write-ahead log still holds old copies
  // of every changed page until it is checkpointed and truncated.
  function eraseOldPages() {
    db.exec(`PRAGMA wal_checkpoint(TRUNCATE)`);
  }

  function hashPasscode(code) {
    if (!code || !String(code).trim()) return null;
    return crypto.createHash("sha256").update(String(code).trim()).digest("hex");
  }

  function sanitizeSlug(raw) {
    if (!raw) return "";
    return String(raw)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
  }

  function generateUniqueSlug(preferredSlug) {
    const base = sanitizeSlug(preferredSlug);
    if (base && base.length >= 3 && base !== "demo" && base !== "admin") {
      const existing = getBySlugStmt.get(base);
      if (!existing) return base;
      const suffixed = `${base}-${crypto.randomBytes(2).toString("hex")}`;
      if (!getBySlugStmt.get(suffixed)) return suffixed;
    }
    while (true) {
      const candidate = `wish-${crypto.randomBytes(4).toString("hex")}`;
      if (!getBySlugStmt.get(candidate)) return candidate;
    }
  }

  function generateForeverCode(customCode) {
    const cleaned = String(customCode || "").trim().toUpperCase().slice(0, 24);
    if (cleaned.length >= 4) return cleaned;
    return `MEOW-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  }

  function recordEvent({ eventType, slug = null, visitorHash = null, deviceType = "other", meta = null }) {
    if (!ALLOWED_EVENT_TYPES.has(eventType)) return false;
    if (deviceType === "bot") return false;
    try {
      const safeMeta = meta ? JSON.stringify(meta).slice(0, 500) : null;
      insertEventStmt.run(
        eventType,
        slug ? String(slug).slice(0, 64) : null,
        visitorHash ? String(visitorHash).slice(0, 32) : null,
        String(deviceType || "other").slice(0, 16),
        safeMeta,
        Date.now()
      );
      return true;
    } catch (_) {
      return false;
    }
  }

  function createCard({ preferredSlug, payload, passcode, customForeverCode, retentionDays = 30, isPermanent = false }) {
    const id = crypto.randomUUID();
    const slug = generateUniqueSlug(preferredSlug);
    const now = Date.now();
    const days = Math.max(1, Math.min(365, Number(retentionDays) || 30));
    const expiresAt = now + days * 24 * 60 * 60 * 1000;
    const foreverCode = generateForeverCode(customForeverCode);
    const manageToken = crypto.randomBytes(18).toString("hex");
    const passcodeHash = hashPasscode(passcode);

    const cardMediaDir = path.join(uploadsDir, id);
    fs.mkdirSync(cardMediaDir, { recursive: true });

    insertStmt.run(
      id,
      slug,
      JSON.stringify(payload),
      passcodeHash,
      now,
      expiresAt,
      isPermanent ? 1 : 0,
      foreverCode,
      manageToken
    );

    return {
      id,
      slug,
      createdAt: now,
      expiresAt,
      isPermanent: Boolean(isPermanent),
      foreverCode,
      manageToken,
      cardMediaDir
    };
  }

  function updateCardPayload(id, payload) {
    db.prepare(`UPDATE cards SET payload_json = ? WHERE id = ?`).run(JSON.stringify(payload), id);
  }

  function recordCardView(card) {
    const now = Date.now();
    incrementViewsStmt.run(now, card.id);
    card.viewsCount += 1;
    card.lastViewedAt = now;
  }

  function getCardBySlug(slug, { incrementView = false } = {}) {
    const row = getBySlugStmt.get(slug);
    if (!row) return { status: "not_found" };

    const now = Date.now();
    if (!row.is_permanent && now > row.expires_at) {
      removeCardCompletely(row);
      eraseOldPages();
      return { status: "expired", expiredAt: row.expires_at };
    }

    if (incrementView) {
      incrementViewsStmt.run(now, row.id);
      row.views_count += 1;
      row.last_viewed_at = now;
    }

    let voucherClaims = {};
    try {
      voucherClaims = row.voucher_claims_json ? JSON.parse(row.voucher_claims_json) : {};
    } catch (_) {
      voucherClaims = {};
    }

    return {
      status: "ok",
      card: {
        id: row.id,
        slug: row.slug,
        payload: JSON.parse(row.payload_json),
        requiresPasscode: Boolean(row.passcode_hash),
        passcodeHash: row.passcode_hash,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        isPermanent: Boolean(row.is_permanent),
        foreverCode: row.forever_code,
        manageToken: row.manage_token,
        viewsCount: row.views_count,
        lastViewedAt: row.last_viewed_at || null,
        giftClaimedAt: row.gift_claimed_at,
        voucherClaims,
        nextcloudFolder: row.nextcloud_folder || null,
        nextcloudArchivedAt: row.nextcloud_archived_at || null
      }
    };
  }

  function verifyCardPasscode(card, inputCode) {
    if (!card.requiresPasscode) return true;
    return hashPasscode(inputCode) === card.passcodeHash;
  }

  function safeEqualText(a, b) {
    const bufA = Buffer.from(String(a || ""), "utf8");
    const bufB = Buffer.from(String(b || ""), "utf8");
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  // Remembers "this device already typed the right passcode" without storing the passcode itself.
  // Keyed by the card's secret manage token and bound to the current passcode hash.
  function issueUnlockToken(card) {
    if (!card.requiresPasscode) return null;
    return crypto
      .createHmac("sha256", String(card.manageToken))
      .update(`unlock:${card.slug}:${card.passcodeHash}`)
      .digest("base64url");
  }

  function verifyUnlockToken(card, token) {
    if (!card.requiresPasscode) return true;
    return safeEqualText(token, issueUnlockToken(card));
  }

  function isCardOwner(card, manageToken) {
    return safeEqualText(manageToken, card.manageToken);
  }

  function unlockPermanent(slug, { foreverCode, manageToken, adminOverride = false } = {}) {
    const res = getCardBySlug(slug);
    if (res.status !== "ok") return res;
    const { card } = res;

    if (!adminOverride) {
      const codeMatch =
        foreverCode &&
        String(foreverCode).trim().toUpperCase() === String(card.foreverCode).trim().toUpperCase();
      const tokenMatch = manageToken && String(manageToken).trim() === card.manageToken;

      if (!codeMatch && !tokenMatch) {
        return { status: "forbidden" };
      }
    }

    markPermanentStmt.run(card.id);
    return {
      status: "ok",
      isPermanent: true,
      slug: card.slug
    };
  }

  function claimGift(slug) {
    const res = getCardBySlug(slug);
    if (res.status !== "ok") return res;
    const now = Date.now();
    markGiftClaimedStmt.run(now, res.card.id);
    return { status: "ok", giftClaimedAt: res.card.giftClaimedAt || now };
  }

  function claimVoucher(slug, voucherIndex) {
    const res = getCardBySlug(slug);
    if (res.status !== "ok") return res;
    const idx = Number(voucherIndex);
    const vouchers = Array.isArray(res.card.payload?.vouchers) ? res.card.payload.vouchers : [];
    if (!Number.isInteger(idx) || idx < 0 || idx >= Math.max(vouchers.length, 12)) {
      return { status: "invalid_voucher" };
    }

    const now = Date.now();
    const claims = { ...(res.card.voucherClaims || {}) };
    const key = String(idx);
    if (!claims[key]) {
      claims[key] = {
        claimedAt: now,
        title: String(vouchers[idx]?.title || "").slice(0, 80)
      };
      updateVoucherClaimsStmt.run(JSON.stringify(claims), res.card.id);
    }
    markGiftClaimedStmt.run(now, res.card.id);

    return {
      status: "ok",
      voucherIndex: idx,
      claimedAt: claims[key].claimedAt,
      voucherClaims: claims
    };
  }

  function removeCardCompletely({ id, slug }) {
    deleteByIdStmt.run(id);
    // Keep the funnel counts, but not the card's link code: creators may have typed a name into it.
    detachEventsStmt.run(slug);
    const dir = path.join(uploadsDir, id);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {}
  }

  function adminDeleteCard(slug) {
    if (slug === "demo-cat-1207") return { status: "protected" };
    const row = getBySlugStmt.get(slug);
    if (!row) return { status: "not_found" };
    removeCardCompletely(row);
    eraseOldPages();
    return { status: "ok", slug };
  }

  function sweepExpiredCards() {
    const now = Date.now();
    const expiredRows = findExpiredStmt.all(now);
    for (const row of expiredRows) {
      removeCardCompletely(row);
    }
    try {
      pruneOldEventsStmt.run(now - EVENT_RETENTION_MS);
    } catch (_) {}
    eraseOldPages();
    try {
      const files = fs.readdirSync(stagingDir);
      for (const f of files) {
        const fp = path.join(stagingDir, f);
        const st = fs.statSync(fp);
        if (now - st.mtimeMs > 2 * 60 * 60 * 1000) {
          fs.rmSync(fp, { force: true });
        }
      }
    } catch (_) {}
    return expiredRows.length;
  }

  function markNextcloudArchived(id, folderPath) {
    const now = Date.now();
    markNextcloudStmt.run(folderPath, now, id);
    return now;
  }

  function getAdminDashboardStats() {
    sweepExpiredCards();
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
    const fourteenDaysAgo = now - 14 * 24 * 60 * 60 * 1000;

    // 1. Load all real user cards (exclude internal demo seed row)
    const allRows = db
      .prepare(`SELECT * FROM cards WHERE slug != 'demo-cat-1207' ORDER BY created_at DESC`)
      .all();

    // Per-card milestone flags from analytics_events
    const cardEventRows = db
      .prepare(
        `SELECT slug, event_type, COUNT(*) AS cnt
         FROM analytics_events
         WHERE slug IS NOT NULL AND slug != 'demo' AND slug != 'demo-cat-1207'
         GROUP BY slug, event_type`
      )
      .all();

    const perCardEvents = new Map();
    for (const r of cardEventRows) {
      if (!perCardEvents.has(r.slug)) perCardEvents.set(r.slug, {});
      perCardEvents.get(r.slug)[r.event_type] = Number(r.cnt);
    }

    const themesDist = {};
    const presetsDist = {};
    const musicDist = {};
    const giftStyleDist = {};

    let permanentCards = 0;
    let expiringSoonCards = 0;
    let nextcloudArchivedCards = 0;
    let totalViews = 0;
    let totalPhotos = 0;
    let totalVideos = 0;
    let totalVouchersIssued = 0;
    let totalVouchersRedeemed = 0;

    const funnelCardCounts = {
      viewed: 0,
      envelopeOpened: 0,
      candleBlown: 0,
      letterRead: 0,
      giftUnboxed: 0,
      voucherRedeemed: 0,
      keepsakeSaved: 0
    };

    const cardsList = allRows.map((row) => {
      let payload = {};
      let claims = {};
      try {
        payload = JSON.parse(row.payload_json || "{}");
      } catch (_) {}
      try {
        claims = JSON.parse(row.voucher_claims_json || "{}");
      } catch (_) {}

      const isPerm = Boolean(row.is_permanent);
      if (isPerm) permanentCards += 1;
      else if (row.expires_at - now <= 7 * 24 * 60 * 60 * 1000) expiringSoonCards += 1;

      if (row.nextcloud_archived_at) nextcloudArchivedCards += 1;

      const views = Number(row.views_count || 0);
      totalViews += views;

      const photosArr = Array.isArray(payload.photos) ? payload.photos : [];
      const hasVideo = Boolean(payload.video && payload.video.url);
      totalPhotos += photosArr.length;
      if (hasVideo) totalVideos += 1;

      const vouchersArr = Array.isArray(payload.vouchers) ? payload.vouchers.filter((v) => v && v.title) : [];
      const vouchersDetail = vouchersArr.map((v, idx) => {
        const c = claims[String(idx)];
        return {
          icon: v.icon || "🐾",
          title: v.title,
          claimedAt: c?.claimedAt || null
        };
      });
      const redeemedCount = vouchersDetail.filter((v) => v.claimedAt).length;
      totalVouchersIssued += vouchersArr.length;
      totalVouchersRedeemed += redeemedCount;

      const themeKey = payload.themeId || "cat-atelier";
      themesDist[themeKey] = (themesDist[themeKey] || 0) + 1;

      const presetKey = payload.presetId || "custom";
      presetsDist[presetKey] = (presetsDist[presetKey] || 0) + 1;

      const musicKey = payload.musicStyle || "music-box";
      musicDist[musicKey] = (musicDist[musicKey] || 0) + 1;

      const giftKey = payload.giftRevealStyle || "unbox";
      giftStyleDist[giftKey] = (giftStyleDist[giftKey] || 0) + 1;

      const evMap = perCardEvents.get(row.slug) || {};
      const openedEnvelope = Boolean(evMap.envelope_open || row.gift_claimed_at || redeemedCount > 0);
      const blewCandle = Boolean(evMap.candle_blow);
      const readLetter = Boolean(evMap.letter_read);
      const unboxedGift = Boolean(evMap.gift_unbox || row.gift_claimed_at || redeemedCount > 0);
      const savedKeepsake = Boolean(evMap.keepsake_save);

      if (views > 0 || evMap.card_view) funnelCardCounts.viewed += 1;
      if (openedEnvelope) funnelCardCounts.envelopeOpened += 1;
      if (blewCandle) funnelCardCounts.candleBlown += 1;
      if (readLetter) funnelCardCounts.letterRead += 1;
      if (unboxedGift) funnelCardCounts.giftUnboxed += 1;
      if (redeemedCount > 0 || evMap.voucher_redeem) funnelCardCounts.voucherRedeemed += 1;
      if (savedKeepsake) funnelCardCounts.keepsakeSaved += 1;

      const mediaBytes = measureDirBytes(path.join(uploadsDir, row.id));

      return {
        id: row.id,
        slug: row.slug,
        recipientName: payload.recipientName || "未命名",
        senderName: payload.senderName || "",
        celebrationDate: payload.celebrationDate || "",
        themeId: themeKey,
        presetId: presetKey,
        giftRevealStyle: giftKey,
        requiresPasscode: Boolean(row.passcode_hash),
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        isPermanent: isPerm,
        nextcloudArchivedAt: row.nextcloud_archived_at || null,
        nextcloudFolder: row.nextcloud_folder || null,
        viewsCount: views,
        lastViewedAt: row.last_viewed_at || null,
        giftClaimedAt: row.gift_claimed_at || null,
        photosCount: photosArr.length,
        hasVideo,
        mediaBytes,
        vouchersTotal: vouchersArr.length,
        vouchersRedeemedCount: redeemedCount,
        vouchersDetail,
        milestones: {
          openedEnvelope,
          blewCandle,
          readLetter,
          unboxedGift,
          savedKeepsake
        }
      };
    });

    // 2. Visitor & Traffic Stats from analytics_events
    const uv7dRow = db
      .prepare(`SELECT COUNT(DISTINCT visitor_hash) AS cnt FROM analytics_events WHERE visitor_hash IS NOT NULL AND created_at >= ?`)
      .get(sevenDaysAgo);
    const uv30dRow = db
      .prepare(`SELECT COUNT(DISTINCT visitor_hash) AS cnt FROM analytics_events WHERE visitor_hash IS NOT NULL AND created_at >= ?`)
      .get(thirtyDaysAgo);
    const studio30dRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM analytics_events WHERE event_type = 'studio_visit' AND created_at >= ?`)
      .get(thirtyDaysAgo);
    const demo30dRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM analytics_events WHERE event_type = 'demo_view' AND created_at >= ?`)
      .get(thirtyDaysAgo);

    const deviceRows = db
      .prepare(
        `SELECT device_type, COUNT(*) AS cnt
         FROM analytics_events
         WHERE created_at >= ? AND device_type IS NOT NULL AND device_type != 'bot'
         GROUP BY device_type`
      )
      .all(thirtyDaysAgo);
    const devicesDist = { ios: 0, android: 0, desktop: 0, other: 0 };
    for (const r of deviceRows) {
      const k = devicesDist[r.device_type] !== undefined ? r.device_type : "other";
      devicesDist[k] += Number(r.cnt);
    }

    // Total raw event counts for funnel badges
    const eventTotalsRows = db
      .prepare(
        `SELECT event_type, COUNT(*) AS cnt
         FROM analytics_events
         WHERE slug IS NULL OR (slug != 'demo' AND slug != 'demo-cat-1207')
         GROUP BY event_type`
      )
      .all();
    const eventTotals = {};
    for (const r of eventTotalsRows) {
      eventTotals[r.event_type] = Number(r.cnt);
    }

    // 3. Build 14-day daily trend (Taipei timezone)
    const trendMap = new Map();
    for (let i = 13; i >= 0; i--) {
      const dayTs = now - i * 24 * 60 * 60 * 1000;
      const key = getTaipeiDayKey(dayTs);
      trendMap.set(key, {
        date: key.slice(5).replace("-", "/"),
        fullDate: key,
        cardsCreated: 0,
        cardViews: 0,
        interactions: 0,
        studioVisits: 0
      });
    }

    for (const c of allRows) {
      if (c.created_at >= fourteenDaysAgo) {
        const key = getTaipeiDayKey(c.created_at);
        if (trendMap.has(key)) trendMap.get(key).cardsCreated += 1;
      }
    }

    const recentEvents14d = db
      .prepare(`SELECT event_type, slug, created_at FROM analytics_events WHERE created_at >= ?`)
      .all(fourteenDaysAgo);
    for (const ev of recentEvents14d) {
      const key = getTaipeiDayKey(ev.created_at);
      const bucket = trendMap.get(key);
      if (!bucket) continue;
      if (ev.event_type === "studio_visit") {
        bucket.studioVisits += 1;
      } else if (ev.event_type === "card_view" && ev.slug !== "demo" && ev.slug !== "demo-cat-1207") {
        bucket.cardViews += 1;
      } else if (
        ["envelope_open", "candle_blow", "letter_read", "gift_unbox", "voucher_redeem", "keepsake_save"].includes(
          ev.event_type
        )
      ) {
        bucket.interactions += 1;
      }
    }

    // 4. Recent 25 live activity log
    const cardRecipientMap = new Map(cardsList.map((c) => [c.slug, c.recipientName]));
    const latestLogs = db
      .prepare(
        `SELECT id, event_type, slug, device_type, meta_json, created_at
         FROM analytics_events
         WHERE event_type != 'studio_visit'
         ORDER BY id DESC
         LIMIT 25`
      )
      .all()
      .map((r) => {
        let meta = null;
        try {
          meta = r.meta_json ? JSON.parse(r.meta_json) : null;
        } catch (_) {}
        return {
          id: r.id,
          eventType: r.event_type,
          slug: r.slug,
          recipientName: r.slug ? cardRecipientMap.get(r.slug) || (r.slug.startsWith("demo") ? "範例體驗" : r.slug) : "",
          deviceType: r.device_type || "other",
          meta,
          createdAt: r.created_at
        };
      });

    // 5. Storage disk metrics
    let dbBytes = 0;
    try {
      dbBytes = fs.statSync(dbPath).size;
    } catch (_) {}
    let stagingFilesCount = 0;
    try {
      stagingFilesCount = fs.readdirSync(stagingDir).length;
    } catch (_) {}
    const totalUploadsBytes = cardsList.reduce((sum, c) => sum + c.mediaBytes, 0);

    return {
      generatedAt: now,
      overview: {
        totalCards: cardsList.length,
        permanentCards,
        temporaryCards: cardsList.length - permanentCards,
        expiringSoonCards,
        nextcloudArchivedCards,
        totalViews,
        uniqueVisitors7d: Number(uv7dRow?.cnt || 0),
        uniqueVisitors30d: Number(uv30dRow?.cnt || 0),
        studioVisits30d: Number(studio30dRow?.cnt || 0),
        demoViews30d: Number(demo30dRow?.cnt || 0),
        totalPhotos,
        totalVideos,
        totalVouchersIssued,
        totalVouchersRedeemed,
        voucherRedeemRate:
          totalVouchersIssued > 0 ? Math.round((totalVouchersRedeemed / totalVouchersIssued) * 100) : 0,
        storage: {
          uploadsBytes: totalUploadsBytes,
          dbBytes,
          stagingFilesCount
        }
      },
      funnel: [
        { key: "viewed", label: "👁️ 開啟卡片頁", cardsCount: funnelCardCounts.viewed, eventsCount: Math.max(totalViews, eventTotals.card_view || 0) },
        { key: "envelopeOpened", label: "✉️ 點開封蠟開信", cardsCount: funnelCardCounts.envelopeOpened, eventsCount: eventTotals.envelope_open || 0 },
        { key: "candleBlown", label: "🕯️ 吹熄生日蠟燭", cardsCount: funnelCardCounts.candleBlown, eventsCount: eventTotals.candle_blow || 0 },
        { key: "letterRead", label: "🖋️ 閱讀祝福信件", cardsCount: funnelCardCounts.letterRead, eventsCount: eventTotals.letter_read || 0 },
        { key: "giftUnboxed", label: "🎁 拆開驚喜禮物", cardsCount: funnelCardCounts.giftUnboxed, eventsCount: eventTotals.gift_unbox || 0 },
        { key: "voucherRedeemed", label: "🎟️ 兌換心意券", cardsCount: funnelCardCounts.voucherRedeemed, eventsCount: Math.max(totalVouchersRedeemed, eventTotals.voucher_redeem || 0) },
        { key: "keepsakeSaved", label: "📦 儲存收藏／海報", cardsCount: funnelCardCounts.keepsakeSaved, eventsCount: eventTotals.keepsake_save || 0 }
      ],
      dailyTrend: Array.from(trendMap.values()),
      distributions: {
        themes: themesDist,
        presets: presetsDist,
        musicStyles: musicDist,
        giftStyles: giftStyleDist,
        devices: devicesDist
      },
      cards: cardsList,
      recentActivity: latestLogs
    };
  }

  return {
    db,
    uploadsDir,
    stagingDir,
    THIRTY_DAYS_MS,
    createCard,
    updateCardPayload,
    getCardBySlug,
    verifyCardPasscode,
    issueUnlockToken,
    verifyUnlockToken,
    isCardOwner,
    recordCardView,
    unlockPermanent,
    markNextcloudArchived,
    claimGift,
    claimVoucher,
    recordEvent,
    getAdminDashboardStats,
    adminDeleteCard,
    sweepExpiredCards
  };
}
