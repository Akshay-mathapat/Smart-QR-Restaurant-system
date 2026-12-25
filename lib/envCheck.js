const fs = require("fs");
const path = require("path");

const PLACEHOLDER_PATTERNS = ["YOUR_PROJECT_REF", "replace_with_", "your_", "your-project"];

const REQUIRED_ENV_VARS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TABLE_SIGNING_SECRET",
  "AUTH_TOKEN_SECRET",
  "WEBHOOK_SECRET",
  "CRON_SECRET",
  "ADMIN_USERNAME",
  "ADMIN_PASSWORD",
  "APP_BASE_URL"
];

function isPlaceholder(val) {
  if (!val) return true;
  const s = String(val).trim();
  if (!s) return true;
  return PLACEHOLDER_PATTERNS.some((p) => s.includes(p));
}

function isPrivateOrHttpUrl(rawUrl) {
  if (!rawUrl || isPlaceholder(rawUrl)) return true;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return true;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.")) {
      return true;
    }
    const m = h.match(/^172\.(\d+)\./);
    if (m) {
      const second = parseInt(m[1], 10);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function findDuplicateEnvKeys(envPath = path.join(process.cwd(), ".env")) {
  try {
    if (!fs.existsSync(envPath)) return [];
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    const seen = new Set();
    const dupes = new Set();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (seen.has(key)) dupes.add(key);
      else seen.add(key);
    }
    return [...dupes];
  } catch {
    return [];
  }
}

function validateEnv() {
  const missing = [];
  const placeholder = [];

  for (const name of REQUIRED_ENV_VARS) {
    const val = process.env[name];
    if (!val || !String(val).trim()) {
      missing.push(name);
    } else if (isPlaceholder(val)) {
      placeholder.push(name);
    }
  }

  const adminPass = String(process.env.ADMIN_PASSWORD || "");
  const invalidAdminPass = Boolean(adminPass && adminPass.length < 12);
  const privateBaseUrl = isPrivateOrHttpUrl(process.env.APP_BASE_URL);
  const duplicateKeys = findDuplicateEnvKeys();
  const isProd = process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";
  const demoPublicInProd = isProd && process.env.DEMO_PUBLIC_QR === "true";

  // privateBaseUrl, duplicateKeys, and demoPublicInProd are warnings, not startup crashes
  const ok = missing.length === 0 && placeholder.length === 0 && !invalidAdminPass;

  return {
    ok,
    missing,
    placeholder,
    invalidAdminPass,
    privateBaseUrl,
    duplicateKeys,
    demoPublicInProd,
    isProd
  };
}

function logEnvDiagnostics() {
  const res = validateEnv();
  if (res.missing.length > 0) {
    console.error(`[ENV ERROR] Missing required env variables: ${res.missing.join(", ")}`);
  }
  if (res.placeholder.length > 0) {
    console.error(`[ENV ERROR] Env variables still contain placeholders: ${res.placeholder.join(", ")}`);
  }
  if (res.invalidAdminPass) {
    console.error("[ENV ERROR] ADMIN_PASSWORD must be at least 12 characters.");
  }
  if (res.privateBaseUrl) {
    console.warn("[APP_BASE_URL WARNING] QR codes printed now will not work for guests outside this network.");
  }
  if (res.duplicateKeys.length > 0) {
    console.warn(`[ENV WARNING] Duplicate keys found in .env: ${res.duplicateKeys.join(", ")}`);
  }
  if (res.demoPublicInProd) {
    console.warn("[ENV WARNING] NODE_ENV=production with DEMO_PUBLIC_QR=true. Set DEMO_PUBLIC_QR=false in production if public demo QR is not intended.");
  }
  return res;
}

module.exports = {
  validateEnv,
  logEnvDiagnostics,
  isPlaceholder,
  isPrivateOrHttpUrl,
  findDuplicateEnvKeys,
  REQUIRED_ENV_VARS
};
