const { getSupabaseAdmin } = require("../lib/supabase");
const { signTableToken, requireRole } = require("../lib/security");
const { getHotelById, getHotelBySlug, normalizeSlug } = require("../lib/hotels");
const { isPlaceholder, isPrivateOrHttpUrl } = require("../lib/envCheck");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const claims = requireRole(req, ["owner", "admin"]);
  if (!claims) return res.status(401).json({ error: "Owner or Admin authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  let hotel = null;
  if (claims.role === "admin") {
    const slug = normalizeSlug(req.query?.h);
    if (!slug) return res.status(400).json({ error: "Query ?h=<slug> is required for admin" });
    hotel = await getHotelBySlug(supabase, slug);
  } else {
    if (!claims.hid) return res.status(401).json({ error: "Missing hotel claim" });
    hotel = await getHotelById(supabase, claims.hid);
  }

  if (!hotel) return res.status(404).json({ error: "Hotel not found" });

  const rawBase = process.env.APP_BASE_URL || "";
  const hasAppBase = Boolean(rawBase && !isPlaceholder(rawBase));
  const base = (
    hasAppBase
      ? rawBase
      : `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host || "localhost:3000"}`
  ).replace(/\/$/, "");

  const baseUrlWarning = isPrivateOrHttpUrl(base)
    ? "These QR codes point to a private or non-HTTPS address. Phones outside your Wi-Fi cannot open them. Set APP_BASE_URL to your public https:// domain."
    : null;

  const count = Number(hotel.tables_count || 8);
  const tables = [];
  for (let t = 1; t <= count; t++) {
    const token = signTableToken(hotel, t);
    tables.push({
      table: t,
      token,
      url: `${base}/?h=${encodeURIComponent(hotel.slug)}&t=${t}&k=${token}`
    });
  }

  return res.status(200).json({
    hotel: { slug: hotel.slug, name: hotel.name, tables_count: count, qr_version: hotel.qr_version },
    baseUrl: base,
    baseUrlWarning,
    tables
  });
};
