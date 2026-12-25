const { getSupabaseAdmin } = require("../lib/supabase");
const { resolveGuest, ensureDemoHotel, normalizeSlug } = require("../lib/hotels");

// Wi-Fi details shown ONLY after an order has been placed at that table in this hotel
module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  const h = normalizeSlug(req.query?.h);
  if (h === "demo-hotel") await ensureDemoHotel(supabase);

  let guest;
  try {
    guest = await resolveGuest(req, supabase, { h, t: req.query?.t, k: req.query?.k });
  } catch (err) {
    return res.status(err.status || 401).json({ error: err.message, code: err.code });
  }

  const { hotel, table: tableNum } = guest;

  const threeHoursAgo = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from("orders")
    .select("id")
    .eq("hotel_id", hotel.id)
    .eq("table_num", tableNum)
    .gte("created_at", threeHoursAgo)
    .limit(1);

  if (error) return res.status(500).json({ error: error.message });

  if (!data || data.length === 0) {
    return res.status(403).json({
      locked: true,
      error: "Place your order first to unlock Free Guest Wi-Fi!"
    });
  }

  return res.status(200).json({
    locked: false,
    ssid: hotel.wifi_ssid || "Guest_WiFi",
    password: hotel.wifi_password || ""
  });
};
