const { getSession } = require("../_auth");
const { buildState } = require("../_chat");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }

  try {
    return res.status(200).json(await buildState(session));
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "server_error",
      message: String((err && err.message) || err)
    });
  }
};
