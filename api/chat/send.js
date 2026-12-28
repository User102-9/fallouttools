const crypto = require("crypto");
const { kv } = require("@vercel/kv");

function parseCookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((c) => c.trim().split("="))
      .filter(([k]) => k)
      .map(([k, ...v]) => [k, v.join("=")])
  );
}
function verify(token, secret) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  if (!sig || sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString());
  } catch {
    return null;
  }
}
function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length) return fwd.split(",")[0].trim();
  return (
    req.headers["x-real-ip"] ||
    req.headers["x-vercel-forwarded-for"] ||
    req.socket?.remoteAddress ||
    "Unknown"
  );
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const me = verify(parseCookies(req.headers.cookie).ft_session, process.env.SESSION_SECRET);
  if (!me || !me.id) return res.status(401).json({ ok: false, message: "Not logged in" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const text = String(body.text || "").trim().slice(0, 300);
  if (!text) return res.status(400).json({ ok: false, message: "Empty message" });

  let state = (await kv.get("chat:state")) || {
    messages: [],
    mod: { deleted: [], warnings: [], muted: {}, kicked: {}, banned: {}, alerts: [] },
    users: [],
    botDisabled: false,
  };

  const ip = getClientIp(req);
  const msg = {
    id: crypto.randomBytes(8).toString("hex"),
    userId: me.id,
    name: me.global_name || me.username || "User",
    avatarUrl: me.avatar
      ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=64`
      : null,
    text,
    at: Date.now(),
    isBot: false,
    isAdmin: Boolean(me.isAdmin),
  };

  state.messages.push(msg);
  if (state.messages.length > 200) state.messages = state.messages.slice(-200);

  // Update user's IP / profile entry
  if (!Array.isArray(state.users)) state.users = [];
  const idx = state.users.findIndex((u) => String(u.id) === String(me.id));
  if (idx !== -1) {
    state.users[idx].ip = ip;
    state.users[idx].lastSeen = Date.now();
  }

  await kv.set("chat:state", state);

  return res.status(200).json({
    ok: true,
    me,
    messages: state.messages,
    mod: state.mod,
    users: state.users,
    botDisabled: Boolean(state.botDisabled),
    serverTime: Date.now(),
  });
};
