const { getSession, isAdminId, isAdminUser, displayName } = require("../_auth");
const chatLib = require("../_chat");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, message: "Method not allowed" });
  const session = getSession(req);
  if (!session) return res.status(401).json({ ok: false, message: "Not logged in" });
  const admin = isAdminUser(session) || isAdminId(session.id);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const actorId = String(session.id);
  const actorName = displayName(session);

  try {
    const [chat, mod] = await Promise.all([chatLib.loadChat(), chatLib.loadMod()]);
    const logDeleted = (msg, reason) => chatLib.addDeleted(mod, msg, actorName, actorId, reason || "Deleted");

    if (body.messageId) {
      const idx = chat.messages.findIndex((m) => String(m.id) === String(body.messageId));
      if (idx < 0) return res.status(404).json({ ok: false, message: "Message not found" });
      const msg = chat.messages[idx];
      if (String(msg.userId) !== actorId && !admin) return res.status(403).json({ ok: false, message: "You can only delete your own messages" });
      logDeleted(msg, admin ? "Deleted by admin" : "Deleted by author");
      chat.messages.splice(idx, 1);
    } else if (body.own) {
      const keep = [];
      for (const msg of chat.messages) {
        if (String(msg.userId) === actorId && !msg.isBot) logDeleted(msg, "Deleted by author");
        else keep.push(msg);
      }
      chat.messages = keep;
    } else if (body.onlyBot) {
      if (!admin) return res.status(403).json({ ok: false, message: "Admin only" });
      const keep = [];
      for (const msg of chat.messages) {
        if (msg.isBot) logDeleted(msg, "Bot messages cleared by admin");
        else keep.push(msg);
      }
      chat.messages = keep;
    } else if (body.all) {
      if (!admin) return res.status(403).json({ ok: false, message: "Admin only" });
      for (const msg of chat.messages) logDeleted(msg, "All chat cleared by admin");
      chat.messages = [];
    } else {
      return res.status(400).json({ ok: false, message: "Invalid delete action" });
    }

    await Promise.all([chatLib.saveChat(chat), chatLib.saveMod(mod)]);
    return res.status(200).json(await chatLib.buildState(session));
  } catch (err) {
    return res.status(500).json({ ok: false, message: String(err && err.message || err) });
  }
};
