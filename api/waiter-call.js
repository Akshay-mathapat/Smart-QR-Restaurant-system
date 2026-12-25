const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole, checkRateLimit } = require("../lib/security");
const { resolveGuest, ensureDemoHotel, normalizeSlug } = require("../lib/hotels");
const { notifyOwnerWaiterCall } = require("../lib/whatsapp");

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  if (req.method === "GET") {
    const claims = requireHotelRole(req, ["kitchen", "owner"]);
    if (!claims) return res.status(401).json({ error: "Auth required" });
    const { data, error } = await supabase
      .from("waiter_calls")
      .select("*")
      .eq("hotel_id", claims.hid)
      .eq("resolved", false)
      .order("created_at", { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ calls: data || [] });
  }

  if (req.method === "POST") {
    const { h, table, token, reason } = req.body || {};
    const slug = normalizeSlug(h);
    if (slug === "demo-hotel") await ensureDemoHotel(supabase);

    let guest;
    try {
      guest = await resolveGuest(req, supabase, { h: slug, t: table, k: token });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.message, code: err.code });
    }

    const { hotel, table: tableNum } = guest;
    const rl = await checkRateLimit(supabase, `waiter:${hotel.id}:table:${tableNum}`, 4, 5);
    if (!rl.allowed) {
      return res.status(429).json({ error: "Waiter already notified. Please wait a moment." });
    }

    const cleanReason = String(reason || "Need assistance").trim().slice(0, 150);
    const { data, error } = await supabase
      .from("waiter_calls")
      .insert({ hotel_id: hotel.id, table_num: tableNum, reason: cleanReason })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    try {
      await notifyOwnerWaiterCall(tableNum, cleanReason, hotel);
    } catch (waErr) {
      console.error("[waiter-call] WhatsApp failed:", waErr.message);
    }

    return res.status(201).json({ call: data });
  }

  if (req.method === "PATCH") {
    const claims = requireHotelRole(req, ["kitchen", "owner"]);
    if (!claims) return res.status(401).json({ error: "Auth required" });
    const { id } = req.body || {};
    if (!id) return res.status(400).json({ error: "id required" });

    const { data, error } = await supabase
      .from("waiter_calls")
      .update({ resolved: true })
      .eq("id", id)
      .eq("hotel_id", claims.hid)
      .select("id")
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Waiter call not found" });
    return res.status(200).json({ resolved: id });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
