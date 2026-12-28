const crypto = require("crypto");
const { kv } = require("@vercel/kv");
const { getSession, displayName, avatarUrl, isAdminId, isAdminUser } = require("../_auth");
const chatLib = require("../_chat");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method_not_allowed" });

  const session = getSession(req);
  if (!session) return res.status(401).json({ ok: false, message: "Not logged in" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const text = String(body.text || "").trim();
  if (!text) return res.status(400).json({ ok: false, message: "Empty message" });
  if (text.length > 300) return res.status(413).json({ ok: false, message: "Messages are limited to 300 characters." });

  try {
    const now = Date.now();
    const userId = String(session.id);
    const [chat, mod] = await Promise.all([chatLib.loadChat(), chatLib.loadMod()]);
    chatLib.pruneExpired(mod, now);

    if (mod.banned[userId]) return res.status(403).json({ ok: false, message: "You are banned from chat." });
    if (mod.kicked[userId] && mod.kicked[userId].until > now) {
      return res.status(403).json({ ok: false, message: "You are temporarily blocked from chat.", until: mod.kicked[userId].until });
    }
    if (mod.muted[userId] && mod.muted[userId].until > now) {
      return res.status(429).json({ ok: false, message: "You are temporarily muted.", until: mod.muted[userId].until });
    }

    if (!isAdminUser(session) && !isAdminId(userId)) {
      const rateKey = "fallout:chat:send-rate:" + userId;
      const count = await kv.incr(rateKey);
      if (count === 1) await kv.expire(rateKey, 10);
      if (count > 12) {
        chatLib.addAlert(mod, "spam", "high", "Message rate limit reached for " + displayName(session) + ".", { userId, name: displayName(session) });
        await chatLib.saveMod(mod);
        return res.status(429).json({ ok: false, message: "You're sending messages too quickly. Please wait a few seconds." });
      }
    }

    const msg = {
      id: crypto.randomBytes(8).toString("hex"),
      userId,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      text,
      at: now,
      isBot: false,
      isAdmin: isAdminUser(session) || isAdminId(userId)
    };

    chat.messages.push(msg);
    const botSetting = await kv.get("chat:state");
    const botDisabled = Boolean(botSetting && botSetting.botDisabled);
    if (!botDisabled) chatLib.runBot(chat, mod, msg);

    await Promise.all([chatLib.saveChat(chat), chatLib.saveMod(mod)]);

    const users = await chatLib.loadUsers();
    const existing = users[userId] || {};
    users[userId] = {
      ...existing,
      id: userId,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      isAdmin: msg.isAdmin,
      firstSeen: existing.firstSeen || now,
      lastSeen: now,
      messages: (existing.messages || 0) + 1
    };
    await chatLib.saveUsers(users);

    return res.status(200).json(await chatLib.buildState(session));
  } catch (err) {
    return res.status(500).json({ ok: false, error: "server_error", message: String(err && err.message || err) });
  }
};
