const { getSupabaseAdmin } = require("../lib/supabase");
const { requireHotelRole } = require("../lib/security");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const claims = requireHotelRole(req, ["owner"]);
  if (!claims) return res.status(401).json({ error: "Owner authentication required" });

  const supabase = getSupabaseAdmin();
  if (!supabase) return res.status(200).json({ logs: [] });

  const { data, error } = await supabase
    .from("message_log")
    .select("*")
    .eq("hotel_id", claims.hid)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return res.status(500).json({ error: error.message });
  return res.status(200).json({ logs: data || [] });
};
