const crypto = require("crypto");
const { getSupabaseAdmin } = require("../lib/supabase");
const { requireRole, hashSecret } = require("../lib/security");
const {
  validateHotelInput,
  invalidateHotelCache,
  loadSampleMenuTemplate,
  ensureDemoHotel
} = require("../lib/hotels");

function sanitizeHotelForAdmin(h) {
  return {
    id: h.id,
    slug: h.slug,
    name: h.name,
    tagline: h.tagline,
    address: h.address,
    hours: h.hours,
    gst_rate: Number(h.gst_rate ?? 0.05),
    tables_count: Number(h.tables_count ?? 10),
    upi_id: h.upi_id,
    upi_payee_name: h.upi_payee_name,
    wifi_ssid: h.wifi_ssid,
    owner_whatsapp: h.owner_whatsapp,
    google_review_url: h.google_review_url,
    owner_username: h.owner_username,
    qr_version: h.qr_version,
    active: h.active,
    created_at: h.created_at,
    updated_at: h.updated_at
  };
}

module.exports = async function handler(req, res) {
  const claims = requireRole(req, ["admin"]);
  if (!claims) return res.status(401).json({ error: "Platform admin authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  if (req.method === "GET") {
    await ensureDemoHotel(supabase);
    const { data, error } = await supabase
      .from("hotels")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ hotels: (data || []).map(sanitizeHotelForAdmin) });
  }

  if (req.method === "POST") {
    const b = req.body || {};
    const { data: v, error: valErr } = validateHotelInput(b, { isCreate: true });
    if (valErr) return res.status(400).json({ error: valErr });

    const { name, slug } = v;
    const tablesCount = v.tables_count ?? 10;
    const gstRate = v.gst_rate ?? 0.05;

    const kitchenPin = b.kitchen_pin && /^\d{6,}$/.test(String(b.kitchen_pin).trim())
      ? String(b.kitchen_pin).trim()
      : String(crypto.randomInt(100000, 999999));

    const ownerUsername = String(b.owner_username || `${slug.replace(/-/g, "_")}_owner`).trim().slice(0, 60);
    const ownerPassword = b.owner_password && String(b.owner_password).length >= 8
      ? String(b.owner_password)
      : crypto.randomBytes(9).toString("base64url");

    const { data: created, error } = await supabase
      .from("hotels")
      .insert({
        slug,
        name,
        tagline: v.tagline ?? "Family Restaurant",
        address: v.address ?? "",
        hours: v.hours ?? "11:00 AM – 11:00 PM",
        gst_rate: gstRate,
        tables_count: tablesCount,
        upi_id: v.upi_id ?? "",
        upi_payee_name: v.upi_payee_name ?? name,
        wifi_ssid: v.wifi_ssid ?? "",
        wifi_password: v.wifi_password ?? "",
        owner_whatsapp: v.owner_whatsapp ?? "",
        google_review_url: v.google_review_url ?? "",
        kitchen_pin_hash: hashSecret(kitchenPin),
        owner_username: ownerUsername,
        owner_password_hash: hashSecret(ownerPassword),
        qr_version: 1,
        active: true
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: `Slug "${slug}" is already taken` });
      }
      return res.status(500).json({ error: error.message });
    }

    const seedMenu = b.seedMenu !== false;
    if (seedMenu) {
      const sample = loadSampleMenuTemplate().map((item) => ({
        ...item,
        hotel_id: created.id
      }));
      await supabase.from("menu_items").insert(sample);
    }

    invalidateHotelCache(created.slug, created.id);

    return res.status(201).json({
      hotel: sanitizeHotelForAdmin(created),
      credentials: {
        kitchen_pin: kitchenPin,
        owner_username: ownerUsername,
        owner_password: ownerPassword
      }
    });
  }

  if (req.method === "PATCH") {
    const b = req.body || {};
    const id = b.id;
    if (!id) return res.status(400).json({ error: "Hotel id is required" });

    const { data: existing, error: findErr } = await supabase
      .from("hotels")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (findErr) return res.status(500).json({ error: findErr.message });
    if (!existing) return res.status(404).json({ error: "Hotel not found" });

    const { data: validated, error: valErr } = validateHotelInput(b, { isCreate: false });
    if (valErr) return res.status(400).json({ error: valErr });

    const updates = { ...validated, updated_at: new Date().toISOString() };
    const returnedCreds = {};

    if (b.owner_username !== undefined) updates.owner_username = String(b.owner_username).trim().slice(0, 60);
    if (b.active !== undefined) updates.active = Boolean(b.active);

    if (b.rotateKitchenPin) {
      const newPin = String(crypto.randomInt(100000, 999999));
      updates.kitchen_pin_hash = hashSecret(newPin);
      returnedCreds.kitchen_pin = newPin;
    }

    if (b.resetOwnerPassword) {
      const newPass = crypto.randomBytes(9).toString("base64url");
      updates.owner_password_hash = hashSecret(newPass);
      returnedCreds.owner_password = newPass;
    }

    if (b.bumpQrVersion) {
      updates.qr_version = Number(existing.qr_version || 1) + 1;
    }

    const { data: updated, error: updErr } = await supabase
      .from("hotels")
      .update(updates)
      .eq("id", id)
      .select("*")
      .single();

    if (updErr) return res.status(500).json({ error: updErr.message });
    invalidateHotelCache(updated.slug, updated.id);

    return res.status(200).json({
      hotel: sanitizeHotelForAdmin(updated),
      ...(Object.keys(returnedCreds).length ? { credentials: returnedCreds } : {})
    });
  }

  return res.status(405).json({ error: "Method not allowed (use PATCH active:false to deactivate)" });
};
