const kv = require("../_kv");
const { getSession, isAdminId, isAdminUser } = require("../_auth");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const session = getSession(req);
  if (!session || !(isAdminUser(session) || isAdminId(session.id))) {
    return res.status(403).json({ ok: false, message: "Admin only" });
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const disabled = Boolean(body.disabled);
  await kv.setJSON("fallout:chat:botDisabled", disabled);
  return res.status(200).json({ ok: true, botDisabled: disabled });
};
