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
    const isAdmin = isAdminUser(session) || isAdminId(userId);

    if (text.startsWith("/")) {
      if (!isAdmin) return res.status(403).json({ ok: false, message: "Bot commands are admin-only." });
      const parts = text.trim().split(/\s+/);
      const command = (parts[0] || "").toLowerCase();
      const targetId = String(parts[1] || "");
      const users = await chatLib.loadUsers();
      const targetName = mod.names[targetId] || (users[targetId] && users[targetId].name) || "User";
      const rest = parts.slice(2);
      const say = (message) => chat.messages.push(chatLib.makeBotMessage(message));
      const validId = /^\d{5,25}$/.test(targetId);
      const cannotModerateAdmin = isAdminId(targetId);

      if (command === "/help") {
        say("Admin commands: /name <userId> <new name> | /warn <userId> [reason] | /mute <userId> [minutes] [reason] | /unmute <userId> | /kick <userId> [minutes] [reason] | /unkick <userId> | /ban <userId> [reason] | /unban <userId> | /userinfo <userId> | /warnings <userId> | /showstats <userId> | /clearchat | /delete <messageId>.");
      } else if (command === "/name") {
        const newName = text.trim().split(/\s+/).slice(2).join(" ").trim().slice(0, 40);
        if (!validId || !newName) return res.status(400).json({ ok: false, message: "Usage: /name <userId> <new name>" });
        mod.names[targetId] = newName;
        if (users[targetId]) { users[targetId].name = newName; await chatLib.saveUsers(users); }
        chatLib.addAlert(mod, "rename", "low", displayName(session) + " changed " + targetId + "'s display name to " + newName, { userId: targetId, name: newName });
        say("✅ Display name for " + targetId + " is now " + newName + ".");
      } else if (command === "/clearchat") {
        for (const msg of chat.messages) chatLib.addDeleted(mod, msg, displayName(session), userId, "All chat cleared by admin command");
        const cleared = chat.messages.length;
        chat.messages = [];
        chatLib.addAlert(mod, "admin-command", "medium", displayName(session) + " cleared chat (" + cleared + " messages).", { userId });
        say("🗑️ Chat cleared. " + cleared + " message(s) removed and logged.");
      } else if (command === "/delete") {
        const messageId = String(parts[1] || "");
        const index = chat.messages.findIndex((m) => String(m.id) === messageId);
        if (!messageId || index < 0) return res.status(404).json({ ok: false, message: "Message not found. Usage: /delete <messageId>" });
        const [removed] = chat.messages.splice(index, 1);
        chatLib.addDeleted(mod, removed, displayName(session), userId, "Deleted by admin command");
        say("🗑️ Message deleted.");
      } else if (["/warn", "/mute", "/unmute", "/kick", "/unkick", "/ban", "/unban", "/userinfo", "/warnings", "/showstats"].includes(command)) {
        if (!validId) return res.status(400).json({ ok: false, message: "Enter a valid user ID. Usage: " + command + " <userId>" });
        if (cannotModerateAdmin && ["/warn", "/mute", "/kick", "/ban"].includes(command)) {
          return res.status(403).json({ ok: false, message: "You cannot warn, mute, kick, or ban another admin." });
        }
        const reason = rest.join(" ").slice(0, 200);
        if (command === "/userinfo" || command === "/showstats") {
          const profile = users[targetId] || {};
          const status = mod.banned[targetId] ? "banned" : mod.kicked[targetId] && mod.kicked[targetId].until > now ? "kicked" : mod.muted[targetId] && mod.muted[targetId].until > now ? "muted" : "normal";
          const totalMessages = chat.messages.filter((m) => String(m.userId) === targetId && !m.isBot).length;
          const warningCount = mod.warnings.filter((w) => String(w.userId) === targetId).length;
          const firstSeen = profile.firstSeen ? new Date(profile.firstSeen).toISOString() : "unknown";
          const lastSeen = profile.lastSeen ? new Date(profile.lastSeen).toISOString() : "unknown";
          if (command === "/showstats") {
            say("📊 Stats for " + targetName + " (" + targetId + ") — lifetime messages: " + (profile.messages || 0) + ", currently stored messages: " + totalMessages + ", warnings: " + warningCount + ", status: " + status + ", first seen: " + firstSeen + ", last seen: " + lastSeen + ". Private network details are not collected or shown.");
          } else {
            say("ℹ️ " + targetName + " (" + targetId + ") — messages: " + (profile.messages || 0) + ", status: " + status + ".");
          }
        } else if (command === "/warnings") {
          const records = mod.warnings.filter((w) => String(w.userId) === targetId);
          const latest = records[0];
          say("⚠️ " + targetName + " has " + records.length + " warning(s)." + (latest ? " Latest: " + String(latest.reason || "No reason") : ""));
        } else if (command === "/warn") {
          const warning = chatLib.addWarningRecord(mod, { userId: targetId, name: targetName }, reason || "Warning issued by admin", displayName(session), userId);
          chatLib.addAlert(mod, "warn", "medium", displayName(session) + " warned " + targetName, { userId: targetId, name: targetName });
          say("⚠️ Warning issued to " + targetName + " (warning " + warning.count + ").");
        } else if (command === "/mute") {
          const requested = Number(rest[0]);
          const mins = Number.isFinite(requested) && requested > 0 ? Math.min(10080, requested) : 15;
          const muteReason = (Number.isFinite(requested) && requested > 0 ? rest.slice(1) : rest).join(" ") || "Muted by admin";
          chatLib.setMute(mod, { userId: targetId, name: targetName }, mins, muteReason, displayName(session), userId);
          chatLib.addAlert(mod, "mute", "high", displayName(session) + " muted " + targetName + " for " + mins + " minutes", { userId: targetId, name: targetName });
          say("🔇 " + targetName + " muted for " + mins + " minutes.");
        } else if (command === "/unmute") {
          chatLib.removeMute(mod, targetId); say("🔊 " + targetName + " unmuted.");
        } else if (command === "/kick") {
          const requested = Number(rest[0]);
          const mins = Number.isFinite(requested) && requested > 0 ? Math.min(10080, requested) : chatLib.KICK_MINUTES;
          const kickReason = (Number.isFinite(requested) && requested > 0 ? rest.slice(1) : rest).join(" ") || "Kicked by admin";
          const result = chatLib.setKick(mod, { userId: targetId, name: targetName }, mins, kickReason, displayName(session), userId);
          if (result.error) return res.status(403).json({ ok: false, message: result.error });
          say("👢 " + targetName + " kicked for " + mins + " minutes.");
        } else if (command === "/unkick") {
          chatLib.removeKick(mod, targetId); say("✅ Kick cleared for " + targetName + ".");
        } else if (command === "/ban") {
          const result = chatLib.setBan(mod, { userId: targetId, name: targetName }, reason || "Banned by admin", displayName(session), userId);
          if (result.error) return res.status(403).json({ ok: false, message: result.error });
          say("⛔ " + targetName + " banned.");
        } else if (command === "/unban") {
          chatLib.removeBan(mod, targetId); say("✅ " + targetName + " unbanned.");
        }
        chatLib.addAlert(mod, "admin-command", "low", displayName(session) + " used " + command + " on " + targetName, { userId: targetId, name: targetName });
      } else {
        return res.status(400).json({ ok: false, message: "Unknown command. Type /help for the admin command list." });
      }

      await Promise.all([chatLib.saveChat(chat), chatLib.saveMod(mod)]);
      return res.status(200).json(await chatLib.buildState(session));
    }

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
      name: mod.names[userId] || displayName(session),
      avatarUrl: avatarUrl(session),
      text,
      at: now,
      isBot: false,
      isAdmin: isAdminUser(session) || isAdminId(userId)
    };

    chat.messages.push(msg);
    const botDisabled = Boolean(await kv.get("fallout:chat:botDisabled"));
    if (!botDisabled) chatLib.runBot(chat, mod, msg);

    await Promise.all([chatLib.saveChat(chat), chatLib.saveMod(mod)]);

    const users = await chatLib.loadUsers();
    const existing = users[userId] || {};
    users[userId] = {
      ...existing,
      id: userId,
      name: mod.names[userId] || displayName(session),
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
