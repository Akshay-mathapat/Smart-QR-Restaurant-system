const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");
const { resolveGuest, ensureDemoHotel, normalizeSlug } = require("../lib/hotels");

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(200).json({ ratings: [] });

  if (req.method === "GET") {
    const claims = requireHotelRole(req, ["owner"]);
    if (!claims) return res.status(401).json({ error: "Owner authentication required" });

    const { data, error } = await supabase
      .from("ratings")
      .select("*")
      .eq("hotel_id", claims.hid)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ratings: data || [] });
  }

  if (req.method === "POST") {
    const { h, table, token, stars, comment } = req.body || {};
    const slug = normalizeSlug(h);
    if (slug === "demo-hotel") await ensureDemoHotel(supabase);

    let guest;
    try {
      guest = await resolveGuest(req, supabase, { h: slug, t: table, k: token });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.message, code: err.code });
    }

    const { hotel, table: tableNum } = guest;

    const starVal = parseInt(stars, 10);
    if (!starVal || starVal < 1 || starVal > 5) {
      return res.status(400).json({ error: "stars must be between 1 and 5" });
    }

    const sixHoursAgo = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
    const { data: paidOrders } = await supabase
      .from("orders")
      .select("id")
      .eq("hotel_id", hotel.id)
      .eq("table_num", tableNum)
      .eq("paid", true)
      .gte("created_at", sixHoursAgo)
      .order("created_at", { ascending: false })
      .limit(1);

    if (!paidOrders || paidOrders.length === 0) {
      return res.status(403).json({ error: "Ratings are enabled once staff confirms your payment." });
    }

    const { data, error } = await supabase
      .from("ratings")
      .insert({
        hotel_id: hotel.id,
        table_num: tableNum,
        order_id: paidOrders[0].id,
        stars: starVal,
        comment: String(comment || "").trim().slice(0, 500)
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ rating: data });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
