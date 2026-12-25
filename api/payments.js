const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");
const { resolveGuest, getHotelById, ensureDemoHotel, normalizeSlug } = require("../lib/hotels");
const { notifyOwnerPaymentRequested, notifyOwnerOrderPaid } = require("../lib/whatsapp");

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  // POST: Guest requests bill / notifies "I have paid via UPI".
  // Guests CANNOT set paid = true; only Kitchen/Owner staff can confirm payment via PATCH.
  if (req.method === "POST") {
    const { h, table, token, paymentMethod } = req.body || {};
    const slug = normalizeSlug(h);
    if (slug === "demo-hotel") await ensureDemoHotel(supabase);

    let guest;
    try {
      guest = await resolveGuest(req, supabase, { h: slug, t: table, k: token });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.message, code: err.code });
    }

    const { hotel, table: tableNum } = guest;

    const { data: unpaid, error: fetchErr } = await supabase
      .from("orders")
      .select("id, total")
      .eq("hotel_id", hotel.id)
      .eq("table_num", tableNum)
      .eq("paid", false);

    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!unpaid || unpaid.length === 0) {
      return res.status(400).json({ error: "No unpaid orders for this table" });
    }

    const grandTotal = unpaid.reduce((s, o) => s + Number(o.total || 0), 0);
    const ids = unpaid.map((o) => o.id);

    const { error: updErr } = await supabase
      .from("orders")
      .update({
        payment_requested: true,
        payment_method: String(paymentMethod || "UPI").slice(0, 30),
        updated_at: new Date().toISOString()
      })
      .eq("hotel_id", hotel.id)
      .in("id", ids);

    if (updErr) return res.status(500).json({ error: updErr.message });

    try {
      await notifyOwnerPaymentRequested(tableNum, grandTotal, paymentMethod || "UPI", hotel);
    } catch (waErr) {
      console.error("[payments] WhatsApp request alert failed:", waErr.message);
    }

    return res.status(200).json({
      payment_requested: true,
      paid: false,
      total: grandTotal,
      ordersUpdated: ids.length
    });
  }

  // PATCH: Staff (Kitchen or Owner) confirms payment and sets paid = true
  if (req.method === "PATCH") {
    const claims = requireHotelRole(req, ["kitchen", "owner"]);
    if (!claims) {
      return res.status(401).json({ error: "Only Kitchen or Owner staff can confirm payment" });
    }

    const { table, orderId, paymentMethod } = req.body || {};
    let query = supabase
      .from("orders")
      .select("id, table_num, total")
      .eq("hotel_id", claims.hid)
      .eq("paid", false);

    if (orderId) {
      query = query.eq("id", orderId);
    } else if (table) {
      query = query.eq("table_num", parseInt(table, 10));
    } else {
      return res.status(400).json({ error: "table or orderId is required" });
    }

    const { data: unpaid, error: fetchErr } = await query;
    if (fetchErr) return res.status(500).json({ error: fetchErr.message });
    if (!unpaid || unpaid.length === 0) {
      return res.status(404).json({ error: "No unpaid orders found" });
    }

    const grandTotal = unpaid.reduce((s, o) => s + Number(o.total || 0), 0);
    const tableNum = unpaid[0].table_num;
    const ids = unpaid.map((o) => o.id);

    const { error: updErr } = await supabase
      .from("orders")
      .update({
        paid: true,
        payment_requested: false,
        status: "PAID",
        payment_method: String(paymentMethod || "UPI").slice(0, 30),
        updated_at: new Date().toISOString()
      })
      .eq("hotel_id", claims.hid)
      .in("id", ids);

    if (updErr) return res.status(500).json({ error: updErr.message });

    const hotel = await getHotelById(supabase, claims.hid);
    try {
      await notifyOwnerOrderPaid(tableNum, grandTotal, paymentMethod || "UPI", hotel);
    } catch (waErr) {
      console.error("[payments] WhatsApp paid alert failed:", waErr.message);
    }

    return res.status(200).json({ paid: true, table: tableNum, total: grandTotal, ordersUpdated: ids.length });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
