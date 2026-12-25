const { getSupabaseAdmin } = require("../lib/supabase");
const { signTableToken, checkRateLimit } = require("../lib/security");
const { ensureDemoHotel } = require("../lib/hotels");
const { isPlaceholder } = require("../lib/envCheck");

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return req.socket?.remoteAddress || req.ip || "unknown";
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const defaultDemoQr = process.env.NODE_ENV === "production" ? "false" : "true";
  const demoPublicQr = process.env.DEMO_PUBLIC_QR !== undefined ? process.env.DEMO_PUBLIC_QR : defaultDemoQr;
  if (demoPublicQr !== "true") {
    return res.status(403).json({ error: "Public demo QR is disabled" });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  const ip = getClientIp(req);
  const rl = await checkRateLimit(supabase, `demo-link:${ip}`, 30, 5);
  if (!rl.allowed) {
    return res.status(429).json({ error: "Rate limit exceeded" });
  }

  const demo = await ensureDemoHotel(supabase);
  if (!demo || !demo.active) {
    return res.status(404).json({ error: "Demo hotel unavailable" });
  }

  const rawBase = process.env.APP_BASE_URL || "";
  const hasAppBase = Boolean(rawBase && !isPlaceholder(rawBase));
  const base = (
    hasAppBase
      ? rawBase
      : `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host || "localhost:3000"}`
  ).replace(/\/$/, "");

  const token = signTableToken(demo, 1);
  return res.status(200).json({
    url: `${base}/?h=demo-hotel&t=1&k=${token}`,
    hotel: { slug: demo.slug, name: demo.name }
  });
};
