const { getSupabaseAdmin } = require("../../lib/supabase");
const { timingSafeEqualStr } = require("../../lib/security");
const { isPlaceholder } = require("../../lib/envCheck");
const { getHotelById } = require("../../lib/hotels");
const { notifyOwnerNewOrder } = require("../../lib/whatsapp");

// Called by Supabase Database Webhook on INSERT into public.orders
module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const expected = process.env.WEBHOOK_SECRET;
  if (!expected || isPlaceholder(expected)) {
    return res.status(500).json({ error: "WEBHOOK_SECRET is not configured" });
  }

  const received = req.headers["x-webhook-secret"];
  if (!received || !timingSafeEqualStr(received, expected)) {
    return res.status(401).json({ error: "Invalid webhook secret" });
  }

  const body = req.body || {};
  if (body.type !== "INSERT" || body.table !== "orders" || !body.record) {
    return res.status(200).json({ ignored: true });
  }

  const record = body.record;
  if (!record.hotel_id) {
    return res.status(400).json({ error: "Missing hotel_id on order record" });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  const hotel = await getHotelById(supabase, record.hotel_id);
  if (!hotel) {
    return res.status(404).json({ error: "Hotel not found for order" });
  }

  const result = await notifyOwnerNewOrder(record, hotel);
  return res.status(200).json({ ok: true, hotel: hotel.slug, whatsapp: result });
};
