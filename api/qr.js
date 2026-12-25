const QRCode = require("qrcode");
const { isPlaceholder } = require("../lib/envCheck");

function getAllowedOrigin(req) {
  const rawBase = process.env.APP_BASE_URL || "";
  if (rawBase && !isPlaceholder(rawBase)) {
    try {
      return new URL(rawBase).origin;
    } catch {}
  }
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers.host || "localhost:3000";
  return `${proto}://${host}`;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const text = String(req.query?.text || "").trim();
  if (!text || text.length > 1000) {
    return res.status(400).json({ error: "Valid text query parameter required" });
  }

  // Allow upi:// deep links (for Bill & Pay QR) OR URLs matching the configured public origin
  const allowedOrigin = getAllowedOrigin(req);
  const isUpi = text.startsWith("upi://pay?");
  const isAllowedUrl = text.startsWith(allowedOrigin + "/") || text === allowedOrigin;

  if (!isUpi && !isAllowedUrl) {
    return res.status(403).json({
      error: "QR generation is restricted to this platform's origin or UPI payment links."
    });
  }

  const size = Math.max(128, Math.min(1024, parseInt(req.query?.size || "300", 10) || 300));
  const format = String(req.query?.format || "svg").toLowerCase();

  try {
    if (format === "png") {
      const buf = await QRCode.toBuffer(text, {
        type: "png",
        errorCorrectionLevel: "Q",
        margin: 4,
        width: size,
        color: { dark: "#111111", light: "#ffffff" }
      });
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=3600");
      return res.status(200).send(buf);
    }

    const svg = await QRCode.toString(text, {
      type: "svg",
      errorCorrectionLevel: "Q",
      margin: 4,
      width: size,
      color: { dark: "#111111", light: "#ffffff" }
    });
    res.setHeader("Content-Type", "image/svg+xml");
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.status(200).send(svg);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
