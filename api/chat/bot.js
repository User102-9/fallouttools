let kv = null;
try { kv = require("@vercel/kv").kv; } catch {}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  if (!kv) return res.status(500).json({ ok: false, message: "KV not configured" });
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const disabled = Boolean(body.disabled);

  let state = (await kv.get("chat:state")) || {
    messages: [],
    mod: { deleted: [], warnings: [], muted: {}, kicked: {}, banned: {}, alerts: [] },
    users: [],
    botDisabled: false,
  };
  state.botDisabled = disabled;
  await kv.set("chat:state", state);
  res.status(200).json({ ok: true, botDisabled: disabled });
};
