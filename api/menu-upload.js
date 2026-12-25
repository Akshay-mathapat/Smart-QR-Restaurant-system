const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const claims = requireHotelRole(req, ["owner"]);
  if (!claims) return res.status(401).json({ error: "Owner authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  const { itemId, fileName, base64Data, contentType } = req.body || {};
  if (!itemId || !base64Data) {
    return res.status(400).json({ error: "itemId and base64Data are required" });
  }

  const cleanBase64 = String(base64Data).replace(/^data:image\/\w+;base64,/, "");
  const buffer = Buffer.from(cleanBase64, "base64");
  if (buffer.length > 3 * 1024 * 1024) {
    return res.status(400).json({ error: "Image must be under 3MB" });
  }

  const ext = (fileName || "photo.jpg").split(".").pop().replace(/[^a-z0-9]/gi, "") || "jpg";
  const storagePath = `dishes/${claims.hid}/${itemId}-${Date.now()}.${ext}`;

  const { error: upErr } = await supabase.storage
    .from("menu-photos")
    .upload(storagePath, buffer, {
      contentType: contentType || "image/jpeg",
      upsert: true
    });

  if (upErr) return res.status(500).json({ error: upErr.message });

  const { data: pub } = supabase.storage.from("menu-photos").getPublicUrl(storagePath);
  const publicUrl = pub?.publicUrl || "";

  const { data: updated, error: updErr } = await supabase
    .from("menu_items")
    .update({ image_url: publicUrl, updated_at: new Date().toISOString() })
    .eq("id", itemId)
    .eq("hotel_id", claims.hid)
    .select("id")
    .maybeSingle();

  if (updErr) return res.status(500).json({ error: updErr.message });
  if (!updated) return res.status(404).json({ error: "Menu item not found" });

  return res.status(200).json({ image_url: publicUrl });
};
