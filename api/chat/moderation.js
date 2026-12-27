const { getSession, isAdminId, isAdminUser, displayName } = require("../_auth");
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
  if (!(isAdminUser(session) || isAdminId(session.id))) {
    return res.status(403).json({ ok: false, error: "admin_only" });
  }

  const body = req.body || {};
  const action = String(body.action || "");
  const msgId = body.msgId ? String(body.msgId) : "";
  let userId = body.userId ? String(body.userId) : "";
  const reason = String(body.reason || "").trim().slice(0, 200);
  const minutes = Number(body.minutes) > 0 ? Number(body.minutes) : null;

  const adminName = displayName(session);
  const adminId = String(session.id);
  const now = Date.now();

  try {
    const chat = await chatLib.loadChat();
    const mod = await chatLib.loadMod();
    chatLib.pruneExpired(mod, now);
    const users = await chatLib.loadUsers();

    let targetName = body.name ? String(body.name).slice(0, 60) : "";

    if (msgId) {
      const msg = chat.messages.find((m) => m.id === msgId);
      if (msg) {
        userId = String(msg.userId);
        targetName = targetName || msg.name || "User";
      }
    }

    if (userId && !targetName) {
      targetName = (users[userId] && users[userId].name) || "User";
    }

    if (action === "delete") {
      if (!msgId) {
        return res.status(400).json({ ok: false, error: "missing_message" });
      }
      const idx = chat.messages.findIndex((m) => m.id === msgId);
      if (idx === -1) {
        return res.status(404).json({ ok: false, error: "message_not_found" });
      }
      const [removed] = chat.messages.splice(idx, 1);
      chatLib.addDeleted(mod, removed, adminName, adminId, reason || "Deleted by admin");
      chatLib.addAlert(
        mod,
        "delete",
        "medium",
        `${adminName} deleted message from ${removed.name || "User"}: "${(removed.text || "").slice(0, 100)}"`,
        { userId: removed.userId, name: removed.name }
      );
      await chatLib.saveChat(chat);
      await chatLib.saveMod(mod);
      return res.status(200).json(await chatLib.buildState(session));
    }

    if (!userId) {
      return res.status(400).json({ ok: false, error: "missing_user" });
    }

    const targetIsAdmin = isAdminId(userId);
    if (targetIsAdmin && ["warn", "mute", "kick", "ban"].includes(action)) {
      return res.status(403).json({
        ok: false,
        error: "Admins cannot kick/ban/mute/warn each other."
      });
    }

    if (action === "warn") {
      const rec = chatLib.addWarningRecord(
        mod,
        { userId, name: targetName },
        reason || "Manual warning by admin",
        adminName,
        adminId
      );
      chatLib.addAlert(
        mod,
        "warn",
        "medium",
        `${adminName} warned ${targetName} (total ${rec.count})`,
        { userId, name: targetName }
      );
      chat.messages.push(
        chatLib.makeBotMessage(
          `⚠️ ${targetName} was warned by ${adminName} (${rec.count} total warnings).`
        )
      );
    } else if (action === "mute") {
      const mins = minutes || chatLib.MUTE_MINUTES;
      chatLib.setMute(mod, { userId, name: targetName }, mins, reason || "Muted by admin", adminName, adminId);
      chatLib.addAlert(
        mod,
        "mute",
        "high",
        `${adminName} muted ${targetName} for ${mins} minutes`,
        { userId, name: targetName }
      );
      chat.messages.push(
        chatLib.makeBotMessage(`🔇 ${targetName} was muted for ${mins} minutes by ${adminName}.`)
      );
    } else if (action === "unmute") {
      chatLib.removeMute(mod, userId);
      chatLib.addAlert(mod, "unmute", "low", `${adminName} unmuted ${targetName}`, { userId, name: targetName });
      chat.messages.push(
        chatLib.makeBotMessage(`🔊 ${targetName} was unmuted by ${adminName}.`)
      );
    } else if (action === "kick") {
      const mins = minutes || chatLib.KICK_MINUTES;
      const r = chatLib.setKick(mod, { userId, name: targetName }, mins, reason || "Kicked by admin", adminName, adminId);
      if (r.error) return res.status(403).json({ ok: false, error: r.error });
      chatLib.addAlert(
        mod,
        "kick",
        "high",
        `${adminName} kicked ${targetName} for ${mins} minutes`,
        { userId, name: targetName }
      );
      chat.messages.push(
        chatLib.makeBotMessage(
          `👢 ${targetName} was kicked from the site for ${mins} minutes by ${adminName}.`
        )
      );
    } else if (action === "unkick") {
      chatLib.removeKick(mod, userId);
      chatLib.addAlert(mod, "unkick", "low", `${adminName} cleared kick for ${targetName}`, { userId, name: targetName });
    } else if (action === "ban") {
      const r = chatLib.setBan(mod, { userId, name: targetName }, reason || "Banned by admin", adminName, adminId);
      if (r.error) return res.status(403).json({ ok: false, error: r.error });
      chatLib.addAlert(
        mod,
        "ban",
        "high",
        `${adminName} banned ${targetName} (${userId}) from the site`,
        { userId, name: targetName }
      );
      chat.messages.push(
        chatLib.makeBotMessage(`⛔ ${targetName} was banned from the site by ${adminName}.`)
      );
    } else if (action === "unban") {
      chatLib.removeBan(mod, userId);
      chatLib.addAlert(
        mod,
        "unban",
        "low",
        `${adminName} unbanned ${targetName} (${userId})`,
        { userId, name: targetName }
      );
      chat.messages.push(
        chatLib.makeBotMessage(`✅ ${targetName} was unbanned by ${adminName}.`)
      );
    } else {
      return res.status(400).json({ ok: false, error: "unknown_action" });
    }

    await chatLib.saveChat(chat);
    await chatLib.saveMod(mod);

    return res.status(200).json(await chatLib.buildState(session));
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "server_error",
      message: String((err && err.message) || err)
    });
  }
};
