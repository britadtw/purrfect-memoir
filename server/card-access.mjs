import net from "node:net";

const COOKIE_NAME = "pm_unlock";
const COOKIE_DAYS = 365;
const MAX_MISSES = 10;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_TRACKED = 20000;

// One visitor = one IPv4 address, or one IPv6 /64 (a single home can use every address inside it).
export function visitorNetwork(address) {
  const ip = String(address || "").trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return mapped[1];
  if (!net.isIPv6(ip)) return ip || "unknown";
  const [head, tail] = ip.split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":");
}

export function visitorOf(req) {
  return visitorNetwork(
    req.headers["cf-connecting-ip"] ||
      String(req.headers["x-forwarded-for"] || "").split(",")[0] ||
      req.socket?.remoteAddress
  );
}

// Remembers who has unlocked a passcode card, and slows down passcode guessing.
export function createCardAccess({ store }) {
  const misses = new Map(); // "slug|network" -> { count, resetAt }

  const keyFor = (req, card) => `${card.slug}|${visitorOf(req)}`;

  // The cookie lets plain links (the capsule download) work without putting a secret in the address.
  // It is only sent to this card's own API routes.
  function unlockCookie(req, card) {
    if (!card.requiresPasscode) return {};
    const isHttps = req.headers["x-forwarded-proto"] === "https" || Boolean(req.headers["cf-connecting-ip"]);
    return {
      "Set-Cookie": `${COOKIE_NAME}=${store.issueUnlockToken(card)}; Path=/api/cards/${encodeURIComponent(card.slug)}; Max-Age=${
        COOKIE_DAYS * 24 * 60 * 60
      }; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`
    };
  }

  function isUnlocked(req, card) {
    if (!card.requiresPasscode) return true;
    const match = /(?:^|;\s*)pm_unlock=([^;]*)/.exec(String(req.headers.cookie || ""));
    return Boolean(match) && store.verifyUnlockToken(card, match[1]);
  }

  // Returns { granted } or { granted: false, waitMinutes } once a visitor has guessed too often.
  function checkPasscode(req, card, passcode) {
    const guess = String(passcode ?? "").trim();
    if (!guess) return { granted: false };

    const now = Date.now();
    const key = keyFor(req, card);
    const record = misses.get(key);
    const active = record && now < record.resetAt ? record : null;
    if (active && active.count >= MAX_MISSES) {
      return { granted: false, waitMinutes: Math.ceil((active.resetAt - now) / 60000) };
    }
    if (store.verifyCardPasscode(card, guess)) {
      misses.delete(key);
      return { granted: true };
    }
    if (active) {
      active.count += 1;
    } else {
      if (misses.size >= MAX_TRACKED) {
        for (const [k, r] of misses) if (now >= r.resetAt) misses.delete(k);
        if (misses.size >= MAX_TRACKED) misses.delete(misses.keys().next().value);
      }
      misses.set(key, { count: 1, resetAt: now + WINDOW_MS });
    }
    return { granted: false };
  }

  return { unlockCookie, isUnlocked, checkPasscode };
}
