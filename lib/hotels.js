const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { hashSecret, verifyTableToken } = require("./security");
const { isPlaceholder } = require("./envCheck");

const CACHE_TTL_MS = 15 * 1000;
const slugCache = new Map(); // slug -> { row, expiresAt }
const idCache = new Map();   // id   -> { row, expiresAt }

function stripControlChars(str) {
  return String(str || "").replace(/[\x00-\x1F\x7F]/g, "").trim();
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UPI_RE = /^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/;

function validateHotelInput(input, { isCreate = false } = {}) {
  const out = {};

  if (isCreate || input.name !== undefined) {
    const name = stripControlChars(input.name);
    if (!name) return { error: "Hotel name cannot be empty" };
    if (name.length > 80) return { error: "Hotel name must be 80 characters or fewer" };
    out.name = name;
  }

  if (isCreate || input.slug !== undefined) {
    const slug = normalizeSlug(stripControlChars(input.slug));
    if (!SLUG_RE.test(slug) || slug.length < 3 || slug.length > 40) {
      return { error: "Slug must be 3-40 lowercase letters, digits, or hyphens" };
    }
    out.slug = slug;
  }

  const textLimits = [
    ["tagline", 120],
    ["address", 200],
    ["hours", 80],
    ["upi_payee_name", 80],
    ["wifi_ssid", 64],
    ["wifi_password", 64]
  ];
  for (const [field, max] of textLimits) {
    if (input[field] !== undefined) {
      const val = stripControlChars(input[field]);
      if (val.length > max) return { error: `${field} must be ${max} characters or fewer` };
      out[field] = val;
    }
  }

  if (input.upi_id !== undefined) {
    const upi = stripControlChars(input.upi_id);
    if (upi.length > 60) return { error: "upi_id must be 60 characters or fewer" };
    if (upi && !UPI_RE.test(upi)) return { error: "Invalid UPI ID format (expected name@bank)" };
    out.upi_id = upi;
  }

  if (input.owner_whatsapp !== undefined) {
    const rawWa = stripControlChars(input.owner_whatsapp);
    if (rawWa) {
      if (!/^\d{10,15}$/.test(rawWa)) {
        return { error: "owner_whatsapp must be 10 to 15 digits only (e.g. 9198XXXXXXXX)" };
      }
      out.owner_whatsapp = rawWa;
    } else {
      out.owner_whatsapp = "";
    }
  }

  if (input.google_review_url !== undefined) {
    const rawUrl = stripControlChars(input.google_review_url);
    if (rawUrl) {
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { error: "google_review_url must be a valid https:// URL" };
      }
      if (parsed.protocol !== "https:") {
        return { error: "google_review_url must use https:// protocol" };
      }
      out.google_review_url = parsed.toString();
    } else {
      out.google_review_url = "";
    }
  }

  if (input.tables_count !== undefined) {
    const tc = parseInt(input.tables_count, 10);
    if (!Number.isInteger(tc) || tc < 1 || tc > 200) {
      return { error: "tables_count must be between 1 and 200" };
    }
    out.tables_count = tc;
  }

  if (input.gst_rate !== undefined) {
    const gr = Number(input.gst_rate);
    if (!Number.isFinite(gr) || gr < 0 || gr > 0.28) {
      return { error: "gst_rate must be between 0 and 0.28" };
    }
    out.gst_rate = gr;
  }

  return { data: out };
}

function normalizeSlug(slug) {
  return String(slug || "").trim().toLowerCase();
}

function invalidateHotelCache(slug, id) {
  if (slug) slugCache.delete(normalizeSlug(slug));
  if (id) idCache.delete(id);
}

function setCache(row) {
  if (!row) return;
  const entry = { row, expiresAt: Date.now() + CACHE_TTL_MS };
  slugCache.set(normalizeSlug(row.slug), entry);
  idCache.set(row.id, entry);
}

async function getHotelBySlug(supabase, slug) {
  const s = normalizeSlug(slug);
  if (!s || !supabase) return null;
  const cached = slugCache.get(s);
  if (cached && cached.expiresAt > Date.now()) return cached.row;

  const { data, error } = await supabase
    .from("hotels")
    .select("*")
    .eq("slug", s)
    .maybeSingle();

  if (error || !data) return null;
  setCache(data);
  return data;
}

async function getHotelById(supabase, id) {
  if (!id || !supabase) return null;
  const cached = idCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.row;

  const { data, error } = await supabase
    .from("hotels")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error || !data) return null;
  setCache(data);
  return data;
}

function publicHotel(row) {
  if (!row) return null;
  return {
    slug: row.slug,
    name: row.name,
    tagline: row.tagline || "",
    address: row.address || "",
    hours: row.hours || "",
    gst_rate: Number(row.gst_rate ?? 0.05),
    tables_count: Number(row.tables_count ?? 8),
    upi_id: row.upi_id || "",
    upi_payee_name: row.upi_payee_name || row.name,
    google_review_url: row.google_review_url || ""
  };
}

function guestError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function resolveGuest(req, supabase, { h, t, k }) {
  const slug = normalizeSlug(h);
  if (!slug) {
    throw guestError(404, "HOTEL_NOT_FOUND", "Hotel not found. Please scan the QR code on your table.");
  }

  const hotel = await getHotelBySlug(supabase, slug);
  if (!hotel) {
    throw guestError(404, "HOTEL_NOT_FOUND", "This hotel was not found. Please scan a valid table QR.");
  }

  if (!hotel.active) {
    throw guestError(403, "HOTEL_INACTIVE", "This hotel's QR ordering is currently paused.");
  }

  const tableNum = Number(t);
  const maxTables = Number(hotel.tables_count || 8);
  if (!Number.isInteger(tableNum) || tableNum < 1 || tableNum > maxTables) {
    throw guestError(400, "TABLE_OUT_OF_RANGE", `Invalid table number. Valid tables are 1 to ${maxTables}.`);
  }

  let valid = false;
  try {
    valid = verifyTableToken(hotel, tableNum, k);
  } catch {
    throw guestError(500, "SERVER_CONFIG_ERROR", "Server signing configuration missing.");
  }

  if (!valid) {
    throw guestError(401, "BAD_TOKEN", "Invalid or expired table QR token. Please rescan the QR code on your table.");
  }

  return { hotel, table: tableNum };
}

function loadSampleMenuTemplate() {
  const filePath = path.join(process.cwd(), "public", "menu-data.js");
  const code = fs.readFileSync(filePath, "utf8");
  const fn = new Function(`${code}; return MENU_ITEMS;`);
  return fn().map((m, idx) => ({
    id: m.id,
    name: m.name,
    category: m.category,
    veg: Boolean(m.veg),
    price: Number(m.price),
    description: String(m.desc || "").replace(/Belgaum's favorite/gi, "Our favorite"),
    image_url: m.image_url || "",
    popular: Boolean(m.popular),
    sold_out: false,
    sort_order: idx + 1
  }));
}

let demoSeeded = false;
let demoSeedPromise = null;

async function ensureDemoHotel(supabase) {
  if (!supabase) return null;
  if (demoSeeded) {
    const existing = await getHotelBySlug(supabase, "demo-hotel");
    if (existing && existing.kitchen_pin_hash && existing.owner_password_hash) return existing;
  }
  if (demoSeedPromise) return demoSeedPromise;

  demoSeedPromise = (async () => {
    try {
      let hotel = await getHotelBySlug(supabase, "demo-hotel");

      if (!hotel) {
        const { data: inserted, error: insErr } = await supabase
          .from("hotels")
          .insert({
            slug: "demo-hotel",
            name: "Demo Hotel",
            tagline: "Family Restaurant · Veg & Non-Veg",
            address: "123 Demo Street, Demo City",
            hours: "11:30 AM – 11:00 PM (Daily)",
            tables_count: 8,
            gst_rate: 0.05
          })
          .select("*")
          .single();
        if (insErr) throw insErr;
        hotel = inserted;
      }

      const updates = {};
      let generatedCreds = null;

      if (!hotel.kitchen_pin_hash || !hotel.owner_password_hash || !hotel.owner_username) {
        const envPin = String(process.env.KITCHEN_PIN || "").trim();
        const pin = /^\d{6,}$/.test(envPin) && !isPlaceholder(envPin)
          ? envPin
          : String(crypto.randomInt(100000, 999999));

        const envUser = String(process.env.OWNER_USERNAME || "").trim();
        const ownerUser = envUser && !isPlaceholder(envUser) ? envUser : "demo_owner";

        const envPass = String(process.env.OWNER_PASSWORD || "");
        const ownerPass = envPass.length >= 8 && !isPlaceholder(envPass)
          ? envPass
          : crypto.randomBytes(9).toString("base64url");

        updates.kitchen_pin_hash = hashSecret(pin);
        updates.owner_username = ownerUser;
        updates.owner_password_hash = hashSecret(ownerPass);

        if (
          pin !== envPin ||
          ownerUser !== envUser ||
          ownerPass !== envPass
        ) {
          generatedCreds = { pin, ownerUser, ownerPass };
        }
      }

      // Always use clearly fake demo values on initial seed (never copy real env UPI/Wi-Fi/WhatsApp)
      if (!hotel.upi_id) {
        updates.upi_id = "demo@upi";
      }
      if (!hotel.upi_payee_name) {
        updates.upi_payee_name = "Demo Hotel";
      }
      if (!hotel.wifi_ssid) {
        updates.wifi_ssid = "DemoHotel_Guest";
      }
      if (!hotel.wifi_password) {
        updates.wifi_password = "demoguest123";
      }

      if (Object.keys(updates).length > 0) {
        updates.updated_at = new Date().toISOString();
        const { data: updated, error: updErr } = await supabase
          .from("hotels")
          .update(updates)
          .eq("id", hotel.id)
          .select("*")
          .single();
        if (!updErr && updated) hotel = updated;
        invalidateHotelCache(hotel.slug, hotel.id);
      }

      if (generatedCreds) {
        console.log("=================================================================");
        console.log("[SEED] Initialized Demo Hotel (slug: demo-hotel) credentials:");
        console.log(`  Kitchen PIN:    ${generatedCreds.pin}`);
        console.log(`  Owner Username: ${generatedCreds.ownerUser}`);
        console.log(`  Owner Password: ${generatedCreds.ownerPass}`);
        console.log("  (Save these now — they are stored hashed and won't be shown again.)");
        console.log("=================================================================");
      }

      // Seed menu_items for demo-hotel if empty
      const { data: existingMenu } = await supabase
        .from("menu_items")
        .select("id")
        .eq("hotel_id", hotel.id)
        .limit(1);

      if (!existingMenu || existingMenu.length === 0) {
        const sample = loadSampleMenuTemplate().map((item) => ({
          ...item,
          hotel_id: hotel.id
        }));
        await supabase.from("menu_items").insert(sample);
      }

      setCache(hotel);
      demoSeeded = true;
      return hotel;
    } finally {
      demoSeedPromise = null;
    }
  })();

  return demoSeedPromise;
}

module.exports = {
  stripControlChars,
  validateHotelInput,
  normalizeSlug,
  invalidateHotelCache,
  getHotelBySlug,
  getHotelById,
  publicHotel,
  resolveGuest,
  loadSampleMenuTemplate,
  ensureDemoHotel
};
