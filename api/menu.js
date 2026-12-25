const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");
const { ensureDemoHotel, getHotelBySlug, loadSampleMenuTemplate, normalizeSlug, stripControlChars } = require("../lib/hotels");

module.exports = async function handler(req, res) {
  const supabase = getSupabaseAdmin();

  if (req.method === "GET") {
    if (!supabase) {
      return res.status(200).json({ items: loadSampleMenuTemplate(), source: "fallback" });
    }

    const slug = normalizeSlug(req.query?.h || process.env.DEFAULT_HOTEL_SLUG || "demo-hotel");
    if (slug === "demo-hotel") {
      await ensureDemoHotel(supabase);
    }

    const hotel = await getHotelBySlug(supabase, slug);
    if (!hotel) {
      return res.status(404).json({ error: "Hotel not found", code: "HOTEL_NOT_FOUND" });
    }

    const { data, error } = await supabase
      .from("menu_items")
      .select("*")
      .eq("hotel_id", hotel.id)
      .order("sort_order", { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ items: data || [], source: "supabase" });
  }

  // Mutations require Owner login and are strictly scoped to claims.hid
  const claims = requireHotelRole(req, ["owner"]);
  if (!claims) return res.status(401).json({ error: "Owner authentication required" });
  if (!supabase) return res.status(503).json({ error: "Supabase not configured" });

  if (req.method === "POST") {
    const { name, category, veg, price, description, image_url, popular } = req.body || {};
    const cleanName = stripControlChars(name);
    const cleanDesc = stripControlChars(description || "");
    if (!cleanName || !category || price === undefined) {
      return res.status(400).json({ error: "name, category, and price are required" });
    }
    if (cleanName.length > 100) return res.status(400).json({ error: "Dish name must be 100 characters or fewer" });
    if (cleanDesc.length > 300) return res.status(400).json({ error: "Description must be 300 characters or fewer" });
    const id = "item-" + Date.now().toString(36);
    const { data, error } = await supabase
      .from("menu_items")
      .insert({
        hotel_id: claims.hid,
        id,
        name: cleanName,
        category: stripControlChars(category),
        veg: Boolean(veg),
        price: Math.max(0, parseInt(price, 10) || 0),
        description: cleanDesc,
        image_url: stripControlChars(image_url || ""),
        popular: Boolean(popular),
        sold_out: false,
        sort_order: 500
      })
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ item: data });
  }

  if (req.method === "PATCH") {
    const { id, price, sold_out, name, description, image_url, popular } = req.body || {};
    if (!id) return res.status(400).json({ error: "id is required" });

    const updates = { updated_at: new Date().toISOString() };
    if (price !== undefined) updates.price = Math.max(0, parseInt(price, 10) || 0);
    if (sold_out !== undefined) updates.sold_out = Boolean(sold_out);
    if (name !== undefined) {
      const cleanName = stripControlChars(name);
      if (!cleanName) return res.status(400).json({ error: "Dish name cannot be empty" });
      if (cleanName.length > 100) return res.status(400).json({ error: "Dish name must be 100 characters or fewer" });
      updates.name = cleanName;
    }
    if (description !== undefined) {
      const cleanDesc = stripControlChars(description);
      if (cleanDesc.length > 300) return res.status(400).json({ error: "Description must be 300 characters or fewer" });
      updates.description = cleanDesc;
    }
    if (image_url !== undefined) updates.image_url = stripControlChars(image_url);
    if (popular !== undefined) updates.popular = Boolean(popular);

    const { data, error } = await supabase
      .from("menu_items")
      .update(updates)
      .eq("id", id)
      .eq("hotel_id", claims.hid)
      .select()
      .maybeSingle();

    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Menu item not found" });
    return res.status(200).json({ item: data });
  }

  if (req.method === "DELETE") {
    const id = req.query?.id || req.body?.id;
    if (!id) return res.status(400).json({ error: "id is required" });
    const { data, error } = await supabase
      .from("menu_items")
      .delete()
      .eq("id", id)
      .eq("hotel_id", claims.hid)
      .select("id")
      .maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: "Menu item not found" });
    return res.status(200).json({ deleted: id });
  }

  return res.status(405).json({ error: "Method not allowed" });
};
