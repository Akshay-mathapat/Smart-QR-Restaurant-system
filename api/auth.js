const { getSupabaseAdmin } = require("../lib/supabase");
const {
  signAuthToken,
  timingSafeEqualStr,
  verifySecret,
  verifyDummySecret,
  checkRateLimit
} = require("../lib/security");
const { ensureDemoHotel, getHotelBySlug, publicHotel, normalizeSlug } = require("../lib/hotels");
const { isPlaceholder } = require("../lib/envCheck");

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return req.socket?.remoteAddress || req.ip || "unknown";
}

const GENERIC_ERR = "Invalid hotel, username or PIN";

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const role = (req.query?.role || req.body?.role || "").toLowerCase();
  if (role !== "kitchen" && role !== "owner" && role !== "admin") {
    return res.status(400).json({ error: "Specify role=kitchen, role=owner, or role=admin" });
  }

  if (!process.env.AUTH_TOKEN_SECRET || isPlaceholder(process.env.AUTH_TOKEN_SECRET)) {
    return res.status(500).json({ error: "Server auth configuration missing (AUTH_TOKEN_SECRET)" });
  }

  const supabase = getSupabaseAdmin();
  const ip = getClientIp(req);

  // Platform Admin Login (env-based)
  if (role === "admin") {
    const expUser = process.env.ADMIN_USERNAME;
    const expPass = process.env.ADMIN_PASSWORD;
    if (!expUser || !expPass || isPlaceholder(expUser) || isPlaceholder(expPass)) {
      return res.status(500).json({ error: "ADMIN_USERNAME or ADMIN_PASSWORD is not configured" });
    }
    const rlKey = `auth:fail:admin:${ip}`;
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");

    const userOk = timingSafeEqualStr(username, expUser.trim());
    const passOk = timingSafeEqualStr(password, expPass);
    if (!userOk || !passOk) {
      const rl = await checkRateLimit(supabase, rlKey, 5, 15);
      if (!rl.allowed) {
        return res.status(429).json({ error: "Too many failed login attempts. Try again in 15 minutes." });
      }
      return res.status(401).json({ error: "Invalid admin username or password" });
    }
    return res.status(200).json({ token: signAuthToken("admin"), role: "admin" });
  }

  if (!supabase) {
    return res.status(503).json({ error: "Supabase not configured" });
  }

  const slug = normalizeSlug(req.body?.hotel || req.query?.h || process.env.DEFAULT_HOTEL_SLUG || "demo-hotel");
  if (slug === "demo-hotel") {
    await ensureDemoHotel(supabase);
  }

  const hotel = await getHotelBySlug(supabase, slug);
  const rlKey = `auth:fail:${slug || "none"}:${role}:${ip}`;

  if (role === "kitchen") {
    const pin = String(req.body?.pin || "").trim();
    const pinFormatOk = /^\d{6,}$/.test(pin);
    let ok = false;

    if (!hotel || !hotel.active || !hotel.kitchen_pin_hash || !pinFormatOk) {
      verifyDummySecret(pin);
    } else {
      ok = verifySecret(pin, hotel.kitchen_pin_hash);
    }

    if (!ok) {
      const rl = await checkRateLimit(supabase, rlKey, 5, 15);
      if (!rl.allowed) {
        return res.status(429).json({ error: "Too many failed login attempts. Try again in 15 minutes." });
      }
      return res.status(401).json({ error: GENERIC_ERR });
    }

    return res.status(200).json({
      token: signAuthToken("kitchen", { hid: hotel.id, slug: hotel.slug }),
      role: "kitchen",
      hotel: publicHotel(hotel)
    });
  }

  // role === "owner"
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  let ok = false;

  if (!hotel || !hotel.active || !hotel.owner_username || !hotel.owner_password_hash) {
    verifyDummySecret(password);
  } else {
    const userOk = timingSafeEqualStr(username, hotel.owner_username);
    const passOk = verifySecret(password, hotel.owner_password_hash);
    ok = userOk && passOk;
  }

  if (!ok) {
    const rl = await checkRateLimit(supabase, rlKey, 5, 15);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Too many failed login attempts. Try again in 15 minutes." });
    }
    return res.status(401).json({ error: GENERIC_ERR });
  }

  return res.status(200).json({
    token: signAuthToken("owner", { hid: hotel.id, slug: hotel.slug }),
    role: "owner",
    hotel: publicHotel(hotel)
  });
};
