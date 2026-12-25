const crypto = require("crypto");
const { isPlaceholder } = require("./envCheck");

const SCRYPT_N = 16384;

function getTableSecret() {
  const s = process.env.TABLE_SIGNING_SECRET;
  if (!s || isPlaceholder(s)) {
    throw new Error("TABLE_SIGNING_SECRET is missing or contains a placeholder");
  }
  return s;
}

function getAuthSecret() {
  const s = process.env.AUTH_TOKEN_SECRET;
  if (!s || isPlaceholder(s)) {
    throw new Error("AUTH_TOKEN_SECRET is missing or contains a placeholder");
  }
  return s;
}

function timingSafeEqualStr(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a || "")).digest();
  const hashB = crypto.createHash("sha256").update(String(b || "")).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// scrypt$<N>$<saltB64>$<hashB64>
function hashSecret(plain) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(plain), salt, 32, { N: SCRYPT_N });
  return `scrypt$${SCRYPT_N}$${salt.toString("base64")}$${derived.toString("base64")}`;
}

const DUMMY_HASH = hashSecret("dummy-timing-equal-secret-value");

function verifySecret(plain, stored) {
  if (!plain || !stored || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const N = parseInt(parts[1], 10);
  if (!N || N < 1024) return false;
  try {
    const salt = Buffer.from(parts[2], "base64");
    const expected = Buffer.from(parts[3], "base64");
    const actual = crypto.scryptSync(String(plain), salt, expected.length, { N });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function verifyDummySecret(plain) {
  verifySecret(plain || "x", DUMMY_HASH);
  return false;
}

// Hotel-bound, revocable table token:
// HMAC_SHA256(TABLE_SIGNING_SECRET, "v{qr_version}|{slug}|table|{n}").slice(0, 20)
function signTableToken(hotel, tableNum) {
  if (!hotel || !hotel.slug) throw new Error("Hotel object with slug is required");
  const ver = hotel.qr_version || 1;
  const msg = `v${ver}|${hotel.slug}|table|${Number(tableNum)}`;
  const hmac = crypto.createHmac("sha256", getTableSecret()).update(msg).digest("hex");
  return hmac.slice(0, 20);
}

function verifyTableToken(hotel, tableNum, token) {
  if (!hotel || !token || typeof token !== "string") return false;
  const expected = signTableToken(hotel, tableNum);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// HMAC-signed session token: { role, hid, slug, exp }
function signAuthToken(role, { hid = null, slug = null } = {}, ttlSeconds = 12 * 3600) {
  const payload = {
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  if (hid) payload.hid = hid;
  if (slug) payload.slug = slug;
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  let secret;
  try {
    secret = getAuthSecret();
  } catch {
    return null;
  }
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractBearer(req) {
  const hdr = req.headers.authorization || "";
  if (hdr.startsWith("Bearer ")) return hdr.slice(7).trim();
  return null;
}

function requireRole(req, allowedRoles) {
  const token = extractBearer(req);
  const claims = verifyAuthToken(token);
  if (!claims || !allowedRoles.includes(claims.role)) {
    return null;
  }
  return claims;
}

function requireHotelRole(req, allowedRoles) {
  const claims = requireRole(req, allowedRoles);
  if (!claims || !claims.hid) return null;
  return claims;
}

// Atomic rate limiter using Postgres RPC increment_rate_limit (with in-memory fallback)
const memLimits = new Map();

async function checkRateLimit(supabase, key, maxRequests, windowMinutes) {
  const windowSeconds = Math.max(1, Math.round(windowMinutes * 60));

  if (!supabase) {
    const now = Date.now();
    const windowMs = windowSeconds * 1000;
    const entry = memLimits.get(key);
    if (!entry || now - entry.start > windowMs) {
      memLimits.set(key, { count: 1, start: now });
      return { allowed: true, count: 1, remaining: maxRequests - 1 };
    }
    entry.count += 1;
    return {
      allowed: entry.count <= maxRequests,
      count: entry.count,
      remaining: Math.max(0, maxRequests - entry.count)
    };
  }

  const { data: count, error } = await supabase.rpc("increment_rate_limit", {
    p_key: key,
    p_window_seconds: windowSeconds
  });

  if (error) {
    throw new Error(`Rate limit RPC failed: ${error.message}`);
  }

  const currentCount = Number(count || 1);
  return {
    allowed: currentCount <= maxRequests,
    count: currentCount,
    remaining: Math.max(0, maxRequests - currentCount)
  };
}

module.exports = {
  timingSafeEqualStr,
  hashSecret,
  verifySecret,
  verifyDummySecret,
  signTableToken,
  verifyTableToken,
  signAuthToken,
  verifyAuthToken,
  requireRole,
  requireHotelRole,
  checkRateLimit
};
