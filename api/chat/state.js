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
  const me = verify(parseCookies(req.headers.cookie).ft_session, process.env.SESSION_SECRET);
  if (!me || !me.id) return res.status(401).json({ ok: false });

  let state = await kv.get("chat:state");
  if (!state) {
    state = {
      messages: [],
      mod: { deleted: [], warnings: [], muted: {}, kicked: {}, banned: {}, alerts: [] },
      users: [],
      botDisabled: false,
    };
  }

  if (!Array.isArray(state.users)) state.users = [];
  const profile = (await kv.get(`user:profile:${me.id}`)) || {};
  const ip = getClientIp(req);
  const vercelCountry = (req.headers["x-vercel-ip-country"] || "").toUpperCase();
  const vercelCity = req.headers["x-vercel-ip-city"] || "";
  const country = profile.country || vercelCountry || "Unknown";

  const idx = state.users.findIndex((u) => String(u.id) === String(me.id));
  const userEntry = {
    id: me.id,
    username: me.username,
    name: me.global_name || me.username || "User",
    avatar: me.avatar || null,
    isAdmin: Boolean(me.isAdmin),
    country,
    countryCode: profile.countryCode || vercelCountry || "",
    city: profile.city || vercelCity || "",
    ip,
    locale: profile.locale || "Unknown",
    joinedAt: profile.joinedAt || Date.now(),
    lastSeen: Date.now(),
  };

  if (idx === -1) state.users.push(userEntry);
  else state.users[idx] = { ...state.users[idx], ...userEntry };

  if (state.users.length > 100) state.users = state.users.slice(-100);
  await kv.set("chat:state", state);

  return res.status(200).json({
    ok: true,
    me,
    messages: state.messages || [],
    mod: state.mod,
    users: state.users,
    botDisabled: Boolean(state.botDisabled),
    serverTime: Date.now(),
  });
};
