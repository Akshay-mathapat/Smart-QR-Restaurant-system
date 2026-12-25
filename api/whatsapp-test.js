const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");
const { getHotelById } = require("../lib/hotels");
const { sendTestWhatsApp } = require("../lib/whatsapp");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const claims = requireHotelRole(req, ["owner"]);
  if (!claims) return res.status(401).json({ error: "Owner authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  const hotel = await getHotelById(supabase, claims.hid);
  if (!hotel) return res.status(404).json({ error: "Hotel not found" });

  const result = await sendTestWhatsApp(hotel);
  return res.status(result.ok ? 200 : 502).json(result);
};
