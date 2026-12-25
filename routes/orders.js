const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole, checkRateLimit } = require("../lib/security");
const { resolveGuest, ensureDemoHotel, normalizeSlug } = require("../lib/hotels");
const { notifyOwnerNewOrder } = require("../lib/whatsapp");

const GUEST_SAFE_COLUMNS =
  "id, hotel_id, order_num, table_num, items, subtotal, gst, total, note, status, payment_requested, paid, payment_method, created_at, updated_at";

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(503).json({ error: "Supabase not configured." });
  }

  if (req.method === "GET") {
    const claims = requireHotelRole(req, ["kitchen", "owner"]);
    if (claims) {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("hotel_id", claims.hid)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ orders: data || [] });
    }

    const h = normalizeSlug(req.query?.h);
    if (h === "demo-hotel") await ensureDemoHotel(supabase);

    let guest;
    try {
      guest = await resolveGuest(req, supabase, { h, t: req.query?.t, k: req.query?.k });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.message, code: err.code });
    }

    const { data, error } = await supabase
      .from("orders")
      .select(GUEST_SAFE_COLUMNS)
      .eq("hotel_id", guest.hotel.id)
      .eq("table_num", guest.table)
      .order("created_at", { ascending: false })
      .limit(15);

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ orders: data || [] });
  }

  if (req.method === "POST") {
    const { h, table, token, items, note, guestPhone, idempotencyKey } = req.body || {};
    const slug = normalizeSlug(h);
    if (slug === "demo-hotel") await ensureDemoHotel(supabase);

    let guest;
    try {
      guest = await resolveGuest(req, supabase, { h: slug, t: table, k: token });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.message, code: err.code });
    }

    const { hotel, table: tableNum } = guest;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Order must contain at least one item" });
    }

    // Idempotency check scoped to hotel_id AND table_num
    const cleanIdemKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : null;
    if (cleanIdemKey) {
      const { data: existingOrder } = await supabase
        .from("orders")
        .select(GUEST_SAFE_COLUMNS)
        .eq("hotel_id", hotel.id)
        .eq("table_num", tableNum)
        .eq("idempotency_key", cleanIdemKey)
        .maybeSingle();
      if (existingOrder) {
        return res.status(200).json({ order: existingOrder, deduplicated: true });
      }
    }

    // Atomic per-hotel, per-table rate limit (default 10 orders per 10 minutes)
    const maxReq = parseInt(process.env.ORDER_RATE_LIMIT_MAX || "10", 10);
    const winMin = parseInt(process.env.ORDER_RATE_LIMIT_WINDOW_MIN || "10", 10);
    const rl = await checkRateLimit(supabase, `order:${hotel.id}:table:${tableNum}`, maxReq, winMin);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Too many orders from Table ${tableNum}. Please wait a few minutes or call a waiter.`
      });
    }

    // Recalculate prices server-side from THIS hotel's menu_items
    const ids = items.map((i) => String(i.id));
    const { data: dbItems, error: menuErr } = await supabase
      .from("menu_items")
      .select("id, name, price, veg, sold_out")
      .eq("hotel_id", hotel.id)
      .in("id", ids);

    if (menuErr) return res.status(500).json({ error: menuErr.message });

    const dbMap = new Map((dbItems || []).map((m) => [m.id, m]));
    const cleanItems = [];
    let subtotal = 0;

    for (const reqItem of items) {
      const m = dbMap.get(String(reqItem.id));
      if (!m) return res.status(400).json({ error: `Unknown menu item: ${reqItem.id}` });
      if (m.sold_out) return res.status(409).json({ error: `${m.name} is currently SOLD OUT.` });
      const qty = Math.max(1, Math.min(25, parseInt(reqItem.qty, 10) || 1));
      subtotal += m.price * qty;
      cleanItems.push({ id: m.id, name: m.name, price: m.price, qty, veg: m.veg });
    }

    const gstRate = Number(hotel.gst_rate ?? 0.05);
    const gst = Math.round(subtotal * gstRate);
    const total = subtotal + gst;

    const { data: created, error: insErr } = await supabase
      .from("orders")
      .insert({
        hotel_id: hotel.id,
        table_num: tableNum,
        items: cleanItems,
        subtotal,
        gst,
        total,
        note: String(note || "").trim().slice(0, 300),
        guest_phone: String(guestPhone || "").replace(/\D/g, "").slice(0, 15),
        idempotency_key: cleanIdemKey,
        status: "NEW",
        payment_requested: false,
        paid: false
      })
      .select(GUEST_SAFE_COLUMNS)
      .single();

    if (insErr) {
      if (cleanIdemKey && insErr.code === "23505") {
        const { data: raced } = await supabase
          .from("orders")
          .select(GUEST_SAFE_COLUMNS)
          .eq("hotel_id", hotel.id)
          .eq("table_num", tableNum)
          .eq("idempotency_key", cleanIdemKey)
          .maybeSingle();
        if (raced) return res.status(200).json({ order: raced, deduplicated: true });
      }
      return res.status(500).json({ error: insErr.message });
    }

    if ((process.env.WHATSAPP_TRIGGER_MODE || "webhook") === "direct") {
      try {
        await notifyOwnerNewOrder(created, hotel);
      } catch (waErr) {
        console.error("[orders] WhatsApp direct notification failed:", waErr.message);
      }
    }

    return res.status(201).json({ order: created });
  }

  if (req.method === "PATCH") {
    const claims = requireHotelRole(req, ["kitchen", "owner"]);
    if (!claims) return res.status(401).json({ error: "Kitchen or Owner authentication required" });

    const { id, status } = req.body || {};
    const allowed = ["NEW", "COOKING", "READY", "SERVED", "PAID"];
    if (!id || !allowed.includes(status)) {
      return res.status(400).json({ error: "Valid order id and status required" });
    }

    const updates = { status, updated_at: new Date().toISOString() };
    if (status === "PAID") {
      updates.paid = true;
      updates.payment_requested = false;
    }

    const { data, error } = await supabase
      .from("orders")
      .update(updates)
      .eq("id", id)
      .eq("hotel_id", claims.hid)
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Order not found" });
    return res.status(200).json({ order: data });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
