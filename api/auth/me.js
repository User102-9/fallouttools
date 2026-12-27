const crypto = require("crypto");

const ADMIN_IDS = new Set([
  "1584851881987932201",
  "1585494002826870786",
  "1557084487849091115",
]);

const ADMIN_USERNAMES = new Set([
  "immoxshock",
]);

function checkAdmin(user) {
  const id = String(user.id || "");
  const username = String(user.username || "").toLowerCase();
  return ADMIN_IDS.has(id) || ADMIN_USERNAMES.has(username);
}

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

module.exports = (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const user = verify(cookies.ft_session, process.env.SESSION_SECRET);

  res.setHeader("Cache-Control", "no-store");

  if (!user) {
    res.status(200).json({ authenticated: false });
    return;
  }

  // Re-check admin status on every /me call as a safety net
  user.isAdmin = Boolean(user.isAdmin) || checkAdmin(user);

  res.status(200).json({ authenticated: true, user });
};
