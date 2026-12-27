const crypto = require("crypto");

const ADMIN_IDS = new Set([
  "1584851881987932201",
  "1585494002826870786",
  "1557084487849091115"
]);

const ADMIN_USERNAMES = new Set(["immoxshock"]);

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
  const expected = crypto
    .createHmac("sha256", secret)
    .update(data)
    .digest("base64url");
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString());
  } catch {
    return null;
  }
}

function isAdminId(id) {
  return ADMIN_IDS.has(String(id || ""));
}

function isAdminUser(user) {
  if (!user) return false;
  const id = String(user.id || "");
  const username = String(user.username || "").toLowerCase();
  return Boolean(user.isAdmin) || ADMIN_IDS.has(id) || ADMIN_USERNAMES.has(username);
}

function displayName(user) {
  if (!user) return "User";
  return user.global_name || user.username || "User";
}

function avatarUrl(user) {
  if (!user || !user.avatar || !user.id) return null;
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`;
}

function getSession(req) {
  try {
    const cookies = parseCookies((req.headers && req.headers.cookie) || "");
    const payload = verify(cookies.ft_session, process.env.SESSION_SECRET);
    if (!payload || !payload.id) return null;

    return {
      id: String(payload.id),
      username: payload.username || "User",
      global_name: payload.global_name || payload.username || "User",
      avatar: payload.avatar || null,
      isAdmin: isAdminUser(payload)
    };
  } catch {
    return null;
  }
}

module.exports = {
  getSession,
  isAdminId,
  isAdminUser,
  displayName,
  avatarUrl,
  ADMIN_IDS,
  ADMIN_USERNAMES
};
