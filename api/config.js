const { getSupabaseAdmin, isSupabaseConfigured } = require("../lib/supabase");
const { logEnvDiagnostics } = require("../lib/envCheck");
const { ensureDemoHotel, getHotelBySlug, publicHotel, normalizeSlug } = require("../lib/hotels");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const diag = logEnvDiagnostics();
  const supabase = getSupabaseAdmin();
  const slug = normalizeSlug(req.query?.h || process.env.DEFAULT_HOTEL_SLUG || "demo-hotel");

  if (!supabase) {
    return res.status(200).json({
      hotel: null,
      supabaseConfigured: false,
      envOk: diag.ok
    });
  }

  if (slug === "demo-hotel") {
    await ensureDemoHotel(supabase);
  }

  const hotel = await getHotelBySlug(supabase, slug);
  if (!hotel) {
    return res.status(404).json({
      code: "HOTEL_NOT_FOUND",
      error: "Hotel not found",
      supabaseConfigured: isSupabaseConfigured(),
      envOk: diag.ok
    });
  }

  return res.status(200).json({
    hotel: publicHotel(hotel),
    supabaseConfigured: isSupabaseConfigured(),
    envOk: diag.ok
  });
};
