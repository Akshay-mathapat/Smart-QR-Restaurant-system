const { getSupabaseAdmin } = require("../../lib/supabase");
const { timingSafeEqualStr } = require("../../lib/security");
const { isPlaceholder } = require("../../lib/envCheck");
const { resolveHotelOwnerPhone, notifyOwnerDailySummary } = require("../../lib/whatsapp");

// Scheduled at 11:00 PM IST (17:30 UTC) via vercel.json crons
module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || isPlaceholder(cronSecret)) {
    return res.status(500).json({ error: "CRON_SECRET is not configured" });
  }

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !timingSafeEqualStr(token, cronSecret)) {
    return res.status(401).json({ error: "Unauthorized cron invocation" });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  // Compute start of today in IST (UTC+5:30)
  const now = new Date();
  const istOffsetMs = 5.5 * 3600 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const istStart = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - istOffsetMs);
  const dateLabel = istNow.toISOString().slice(0, 10);

  const { data: hotels, error: hErr } = await supabase
    .from("hotels")
    .select("*")
    .eq("active", true);

  if (hErr) return res.status(500).json({ error: hErr.message });

  const results = [];
  for (const hotel of hotels || []) {
    const ownerPhone = resolveHotelOwnerPhone(hotel);
    if (!ownerPhone) {
      results.push({ slug: hotel.slug, skipped: true, reason: "No owner WhatsApp number" });
      continue;
    }

    try {
      const { data: orders, error: ordErr } = await supabase
        .from("orders")
        .select("items, total")
        .eq("hotel_id", hotel.id)
        .gte("created_at", istStart.toISOString());

      if (ordErr) throw new Error(ordErr.message);

      const { data: ratings } = await supabase
        .from("ratings")
        .select("stars")
        .eq("hotel_id", hotel.id)
        .gte("created_at", istStart.toISOString());

      const orderCount = (orders || []).length;
      const revenue = (orders || []).reduce((s, o) => s + Number(o.total || 0), 0);

      const dishCounts = {};
      (orders || []).forEach((o) => {
        (o.items || []).forEach((i) => {
          dishCounts[i.name] = (dishCounts[i.name] || 0) + Number(i.qty || 1);
        });
      });

      const top5 = Object.entries(dishCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, qty]) => `${name} (${qty})`)
        .join(", ") || "No orders today";

      const avgRating = ratings && ratings.length
        ? (ratings.reduce((s, r) => s + r.stars, 0) / ratings.length).toFixed(1)
        : "N/A";

      const waRes = await notifyOwnerDailySummary(
        { dateLabel, orderCount, revenue, topDishesText: top5, avgRating },
        hotel
      );

      results.push({
        slug: hotel.slug,
        orderCount,
        revenue,
        top5,
        avgRating,
        whatsapp: waRes
      });
    } catch (err) {
      results.push({ slug: hotel.slug, error: err.message });
    }
  }

  return res.status(200).json({ dateLabel, summaries: results });
};
