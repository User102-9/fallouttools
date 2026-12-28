const { getSession } = require("../_auth");
const chatLib = require("../_chat");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }
  const session = getSession(req);
  if (!session) return res.status(401).json({ ok: false, error: "unauthorized" });
  try {
    return res.status(200).json(await chatLib.buildState(session));
  } catch (err) {
    return res.status(500).json({ ok: false, error: "server_error", message: String(err && err.message || err) });
  }
};
