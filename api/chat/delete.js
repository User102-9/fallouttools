const crypto = require("crypto");
let kv = null;
try { kv = require("@vercel/kv").kv; } catch {}

function parseCookies(header = "") {
  return Object.fromEntries(
    header.split(";").map((c) => c.trim().split("=")).filter(([k]) => k).map(([k, ...v]) => [k, v.join("=")])
  );
}
function verify(token, secret) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  if (!sig || sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try { return JSON.parse(Buffer.from(data, "base64url").toString()); } catch { return null; }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const me = verify(parseCookies(req.headers.cookie).ft_session, process.env.SESSION_SECRET);
  if (!me || !me.id) return res.status(401).json({ ok: false, message: "Not logged in" });
  if (!kv) return res.status(500).json({ ok: false, message: "KV not configured" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  let state = (await kv.get("chat:state")) || {
    messages: [],
    mod: { deleted: [], warnings: [], muted: {}, kicked: {}, banned: {}, alerts: [] },
    users: [],
    botDisabled: false,
  };
  if (!state.mod) state.mod = { deleted: [], warnings: [], muted: {}, kicked: {}, banned: {}, alerts: [] };
  if (!Array.isArray(state.mod.deleted)) state.mod.deleted = [];

  const actorName = me.global_name || me.username || "User";
  const actorId = String(me.id);
  const now = Date.now();

  const logDeleted = (msg) => {
    state.mod.deleted.push({
      id: msg.id || null,
      userId: msg.userId || null,
      name: msg.name || "User",
      text: msg.text || "",
      at: msg.at || now,
      deletedAt: now,
      deletedBy: actorName,
      deletedById: actorId,
      isBot: Boolean(msg.isBot),
    });
  };

  if (body.messageId) {
    const idx = state.messages.findIndex((m) => String(m.id) === String(body.messageId));
    if (idx === -1) return res.status(404).json({ ok: false, message: "Message not found" });
    const msg = state.messages[idx];
    const isOwner = String(msg.userId) === actorId;
    if (!isOwner && !me.isAdmin) return res.status(403).json({ ok: false, message: "Not allowed" });
    logDeleted(msg);
    state.messages.splice(idx, 1);
  } else if (body.own) {
    const keep = [];
    for (const m of state.messages) {
      if (String(m.userId) === actorId && !m.isBot) logDeleted(m);
      else keep.push(m);
    }
    state.messages = keep;
  } else if (body.onlyBot) {
    const keep = [];
    for (const m of state.messages) {
      if (m.isBot) logDeleted(m);
      else keep.push(m);
    }
    state.messages = keep;
  } else if (body.all) {
    if (!me.isAdmin) return res.status(403).json({ ok: false, message: "Admin only" });
    for (const m of state.messages) logDeleted(m);
    state.messages = [];
  } else {
    return res.status(400).json({ ok: false, message: "Invalid delete action" });
  }

  if (state.mod.deleted.length > 500) state.mod.deleted = state.mod.deleted.slice(-500);
  await kv.set("chat:state", state);

  return res.status(200).json({
    ok: true,
    me,
    messages: state.messages,
    mod: state.mod,
    users: state.users || [],
    botDisabled: Boolean(state.botDisabled),
    serverTime: now,
  });
};
