const crypto = require("crypto");

function parseCookies(header = "") {
  return Object.fromEntries(
    String(header || "").split(";").map((c) => c.trim().split("=")).filter(([k]) => k).map(([k, ...v]) => [k, v.join("=")])
  );
}
function verify(token, secret) {
  if (!token || !token.includes(".") || !secret) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  if (!sig || sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try { return JSON.parse(Buffer.from(data, "base64url").toString()); } catch { return null; }
}
module.exports = (req, res) => {
  const route = String((req.query && req.query.route) || "");
  if (route === "logout") {
    res.setHeader("Set-Cookie", "ft_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax");
    return res.redirect(302, "/");
  }
  if (route === "me") {
    const cookies = parseCookies(req.headers.cookie);
    const user = verify(cookies.ft_session, process.env.SESSION_SECRET);
    res.setHeader("Cache-Control", "no-store");
    if (!user) return res.status(200).json({ authenticated: false });
    return res.status(200).json({ authenticated: true, user });
  }
  return res.status(404).json({ error: "Not found" });
};
