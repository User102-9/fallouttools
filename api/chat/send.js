const { getSession, isAdminId, isAdminUser, displayName, avatarUrl } = require("../_auth");
const chatLib = require("../_chat");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const session = getSession(req);
  if (!session) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }

  const rawText = req.body && typeof req.body.text === "string" ? req.body.text : "";
  const text = rawText.trim().slice(0, 300);
  if (!text) {
    return res.status(400).json({ ok: false, error: "empty" });
  }

  try {
    const now = Date.now();
    const mod = await chatLib.loadMod();
    chatLib.pruneExpired(mod, now);

    const chat = await chatLib.loadChat();
    const id = String(session.id);

    if (mod.banned[id]) {
      await chatLib.saveMod(mod);
      return res.status(403).json({ ok: false, error: "banned", banned: mod.banned[id] });
    }

    const kick = mod.kicked[id];
    if (kick && kick.until > now) {
      await chatLib.saveMod(mod);
      return res.status(403).json({ ok: false, error: "kicked", kick });
    }

    const mute = mod.muted[id];
    if (mute && mute.until > now) {
      chatLib.addAlert(
        mod,
        "muted-attempt",
        "medium",
        `Muted user ${displayName(session)} attempted to send: "${text.slice(0, 80)}"`,
        { userId: id, name: displayName(session), messageText: text }
      );
      await chatLib.saveMod(mod);
      return res.status(403).json({ ok: false, error: "muted", mute });
    }

    const msg = {
      id: chatLib.uid("msg"),
      userId: id,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      isAdmin: isAdminUser(session) || isAdminId(id),
      isBot: false,
      text,
      at: now
    };

    chat.messages.push(msg);
    chatLib.runBot(chat, mod, msg);

    await chatLib.saveChat(chat);
    await chatLib.saveMod(mod);

    const users = await chatLib.loadUsers();
    const u = users[id] || { id, firstSeen: now, messages: 0 };
    users[id] = {
      ...u,
      id,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      isAdmin: isAdminUser(session) || isAdminId(id),
      firstSeen: u.firstSeen || now,
      lastSeen: now,
      messages: (u.messages || 0) + 1
    };
    await chatLib.saveUsers(users);

    return res.status(200).json(await chatLib.buildState(session));
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "server_error",
      message: String((err && err.message) || err)
    });
  }
};
