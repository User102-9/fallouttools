const crypto = require("crypto");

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

module.exports = (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const user = verify(cookies.ft_session, process.env.SESSION_SECRET);
  res.setHeader("Cache-Control", "no-store");
  if (!user) return res.status(200).json({ authenticated: false });
  res.status(200).json({ authenticated: true, user });
};
