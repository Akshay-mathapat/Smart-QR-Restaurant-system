require("dotenv").config();
const express = require("express");
const path = require("path");
const { logEnvDiagnostics } = require("./lib/envCheck");
const { getSupabaseAdmin } = require("./lib/supabase");
const { ensureDemoHotel } = require("./lib/hotels");

// Startup check: log missing/placeholder env variables and refuse to start if invalid
const envDiag = logEnvDiagnostics();
if (!envDiag.ok && !process.env.VERCEL) {
  console.error("[STARTUP ABORTED] Fix the missing or placeholder environment variables in .env before starting the server.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "5mb" }));

// Serve static frontend from public/ (index: false so "/" hits menu.html below)
app.use(express.static(path.join(__dirname, "public"), { index: false }));
app.use("/public", express.static(path.join(__dirname, "public"), { index: false }));

// Route aliases matching vercel.json
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "public", "menu.html")));
app.get("/showcase", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.get("/kitchen", (req, res) => res.sendFile(path.join(__dirname, "public", "kitchen.html")));
app.get("/owner", (req, res) => res.sendFile(path.join(__dirname, "public", "owner.html")));
app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));

const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error("[API ERROR]", req.method, req.originalUrl, err);
    if (!res.headersSent) res.status(500).json({ error: err.message || "Internal server error" });
  });

// API routes (shared between local Express and Vercel serverless api/index.js)
app.all("/api/session", wrap(require("./routes/session")));
app.all("/api/config", wrap(require("./routes/config")));
app.all("/api/auth", wrap(require("./routes/auth")));
app.all("/api/hotels", wrap(require("./routes/hotels")));
app.all("/api/hotel", wrap(require("./routes/hotel")));
app.all("/api/menu", wrap(require("./routes/menu")));
app.all("/api/menu-upload", wrap(require("./routes/menu-upload")));
app.all("/api/orders", wrap(require("./routes/orders")));
app.all("/api/waiter-call", wrap(require("./routes/waiter-call")));
app.all("/api/payments", wrap(require("./routes/payments")));
app.all("/api/wifi", wrap(require("./routes/wifi")));
app.all("/api/tables-qr", wrap(require("./routes/tables-qr")));
app.all("/api/qr", wrap(require("./routes/qr")));
app.all("/api/demo-link", wrap(require("./routes/demo-link")));
app.all("/api/message-log", wrap(require("./routes/message-log")));
app.all("/api/ratings", wrap(require("./routes/ratings")));
app.all("/api/whatsapp-test", wrap(require("./routes/whatsapp-test")));
app.all("/api/webhooks/supabase-order", wrap(require("./routes/webhooks/supabase-order")));
app.all("/api/cron/daily-summary", wrap(require("./routes/cron/daily-summary")));

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, "0.0.0.0", async () => {
    console.log(`Smart QR Multi-Hotel System running at http://localhost:${PORT}`);
    try {
      const supabase = getSupabaseAdmin();
      if (supabase) await ensureDemoHotel(supabase);
    } catch (err) {
      console.warn("[SEED WARNING] Could not seed Demo Hotel on startup:", err.message);
    }
  });
}

module.exports = app;
