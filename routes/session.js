const { getSupabaseAdmin } = require("../lib/supabase");
const { ensureDemoHotel, resolveGuest, publicHotel, normalizeSlug } = require("../lib/hotels");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(503).json({ error: "Supabase not configured", code: "DB_UNAVAILABLE" });
  }

  const h = normalizeSlug(req.query?.h);
  if (h === "demo-hotel") {
    await ensureDemoHotel(supabase);
  }

  try {
    const { hotel, table } = await resolveGuest(req, supabase, {
      h,
      t: req.query?.t,
      k: req.query?.k
    });
    return res.status(200).json({
      valid: true,
      hotel: publicHotel(hotel),
      table
    });
  } catch (err) {
    return res.status(err.status || 401).json({
      valid: false,
      code: err.code || "BAD_TOKEN",
      error: err.message || "Invalid QR code"
    });
  }
};
