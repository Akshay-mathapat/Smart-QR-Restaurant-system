const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");
const { getHotelById, invalidateHotelCache, validateHotelInput } = require("../lib/hotels");

function ownerSafeHotel(h) {
  return {
    id: h.id,
    slug: h.slug,
    name: h.name,
    tagline: h.tagline,
    address: h.address,
    hours: h.hours,
    gst_rate: Number(h.gst_rate ?? 0.05),
    tables_count: Number(h.tables_count ?? 8),
    upi_id: h.upi_id,
    upi_payee_name: h.upi_payee_name,
    wifi_ssid: h.wifi_ssid,
    wifi_password: h.wifi_password,
    owner_whatsapp: h.owner_whatsapp,
    google_review_url: h.google_review_url
  };
}

module.exports = async function handler(req, res) {
  const claims = requireHotelRole(req, ["owner"]);
  if (!claims) return res.status(401).json({ error: "Owner authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  if (req.method === "GET") {
    const hotel = await getHotelById(supabase, claims.hid);
    if (!hotel) return res.status(404).json({ error: "Hotel not found" });
    return res.status(200).json({ hotel: ownerSafeHotel(hotel) });
  }

  if (req.method === "PATCH") {
    const b = req.body || {};
    const { data: validated, error: valErr } = validateHotelInput(b, { isCreate: false });
    if (valErr) return res.status(400).json({ error: valErr });

    const updates = { ...validated, updated_at: new Date().toISOString() };

    const { data, error } = await supabase
      .from("hotels")
      .update(updates)
      .eq("id", claims.hid)
      .select("*")
      .single();

    if (error) return res.status(500).json({ error: error.message });
    invalidateHotelCache(data.slug, data.id);
    return res.status(200).json({ hotel: ownerSafeHotel(data) });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
