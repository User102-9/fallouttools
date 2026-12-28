const kv = require("./_kv");
const { isAdminId, isAdminUser, displayName, avatarUrl } = require("./_auth");

const CHAT_KEY = "fallout:chat:messages";
const MOD_KEY = "fallout:chat:mod";
const USERS_KEY = "fallout:chat:users";

const BOT_ID = "fallout-anti-raid-bot";
const BOT_NAME = "Fallout Anti raid bot";
const MUTE_MINUTES = 10;
const KICK_MINUTES = 5;
const MAX_MESSAGES = 300;
const ONLINE_WINDOW_MS = 30000;
const PRESENCE_HEARTBEAT_MS = 8000;

function defaultMod() {
  return {
    deleted: [],
    warnings: [],
    muted: {},
    kicked: {},
    banned: {},
    alerts: [],
    kickLog: []
  };
}

function normalizeMod(raw) {
  const base = defaultMod();
  if (!raw || typeof raw !== "object") return base;
  return {
    deleted: Array.isArray(raw.deleted) ? raw.deleted : [],
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    muted: raw.muted && typeof raw.muted === "object" ? raw.muted : {},
    kicked: raw.kicked && typeof raw.kicked === "object" ? raw.kicked : {},
    banned: raw.banned && typeof raw.banned === "object" ? raw.banned : {},
    alerts: Array.isArray(raw.alerts) ? raw.alerts : [],
    kickLog: Array.isArray(raw.kickLog) ? raw.kickLog : []
  };
}

function normalizeChat(raw) {
  if (!raw || typeof raw !== "object") return { messages: [] };
  return { messages: Array.isArray(raw.messages) ? raw.messages : [] };
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function pruneExpired(mod, now = Date.now()) {
  let changed = false;
  for (const [id, m] of Object.entries(mod.muted)) {
    if (!m || m.until <= now) {
      delete mod.muted[id];
      changed = true;
    }
  }
  for (const [id, k] of Object.entries(mod.kicked)) {
    if (!k || k.until <= now) {
      delete mod.kicked[id];
      changed = true;
    }
  }
  return changed;
}

async function loadChat() {
  return normalizeChat(await kv.getJSON(CHAT_KEY, null));
}

async function saveChat(chat) {
  if (chat.messages.length > MAX_MESSAGES) {
    chat.messages = chat.messages.slice(-MAX_MESSAGES);
  }
  await kv.setJSON(CHAT_KEY, chat);
}

async function loadMod() {
  return normalizeMod(await kv.getJSON(MOD_KEY, null));
}

async function saveMod(mod) {
  await kv.setJSON(MOD_KEY, mod);
}

async function loadUsers() {
  const raw = await kv.getJSON(USERS_KEY, null);
  return raw && typeof raw === "object" ? raw : {};
}

async function saveUsers(users) {
  await kv.setJSON(USERS_KEY, users);
}

function makeBotMessage(text) {
  return {
    id: uid("bot"),
    userId: BOT_ID,
    name: BOT_NAME,
    avatarUrl: null,
    isAdmin: false,
    isBot: true,
    text,
    at: Date.now()
  };
}

function addAlert(mod, type, severity, text, extra = {}) {
  mod.alerts.unshift({ id: uid("alert"), type, severity, text, at: Date.now(), ...extra });
  if (mod.alerts.length > 200) mod.alerts.length = 200;
}

function addDeleted(mod, msg, deletedBy, deletedById, reason) {
  mod.deleted.unshift({
    id: uid("del"),
    originalId: msg.id,
    userId: msg.userId,
    name: msg.name || "User",
    text: msg.text || "",
    isBot: !!msg.isBot,
    isAdmin: isAdminId(msg.userId) || !!msg.isAdmin,
    deletedBy,
    deletedById,
    reason: reason || "Deleted",
    deletedAt: Date.now()
  });
  if (mod.deleted.length > 200) mod.deleted.length = 200;
}

function addWarningRecord(mod, target, reason, by, byId) {
  const userId = String(target.userId);
  const prevCount = mod.warnings.filter((w) => String(w.userId) === userId).length;
  const rec = {
    id: uid("warn"),
    userId,
    name: target.name || "User",
    reason,
    by,
    byId,
    at: Date.now(),
    count: prevCount + 1
  };
  mod.warnings.unshift(rec);
  if (mod.warnings.length > 300) mod.warnings.length = 300;
  return rec;
}

function setMute(mod, target, minutes, reason, by, byId) {
  const userId = String(target.userId);
  const until = Date.now() + minutes * 60 * 1000;
  mod.muted[userId] = {
    userId,
    name: target.name || "User",
    until,
    minutes,
    reason,
    by,
    byId,
    at: Date.now()
  };
  return mod.muted[userId];
}

function removeMute(mod, userId) {
  delete mod.muted[String(userId)];
}

function setBan(mod, target, reason, by, byId) {
  const userId = String(target.userId);
  if (isAdminId(userId)) return { error: "Admins cannot be banned." };
  mod.banned[userId] = {
    userId,
    name: target.name || "User",
    reason: reason || "Banned by admin",
    by,
    byId,
    at: Date.now()
  };
  delete mod.muted[userId];
  delete mod.kicked[userId];
  return { ok: true };
}

function removeBan(mod, userId) {
  delete mod.banned[String(userId)];
}

function setKick(mod, target, minutes, reason, by, byId) {
  const userId = String(target.userId);
  if (isAdminId(userId)) return { error: "Admins cannot kick each other." };
  const until = Date.now() + minutes * 60 * 1000;
  const rec = {
    userId,
    name: target.name || "User",
    until,
    minutes,
    reason,
    by,
    byId,
    at: Date.now()
  };
  mod.kicked[userId] = rec;
  mod.kickLog.unshift({ ...rec, id: uid("kick") });
  if (mod.kickLog.length > 100) mod.kickLog.length = 100;
  return { ok: true, rec };
}

function removeKick(mod, userId) {
  delete mod.kicked[String(userId)];
}

function runBot(chat, mod, newMsg) {
  if (!newMsg || newMsg.isBot) return;
  if (newMsg.isAdmin || isAdminUser({ id: newMsg.userId }) || isAdminId(newMsg.userId)) return;

  const userId = String(newMsg.userId);
  const name = newMsg.name || "User";
  const now = Number(newMsg.at) || Date.now();
  const text = String(newMsg.text || "");
  const lower = text.toLowerCase();
  const normalized = lower.normalize("NFKC").replace(/\s+/g, " ").trim();

  const recent = chat.messages.filter((m) =>
    !m.isBot && String(m.userId) === userId && m.id !== newMsg.id &&
    now - Number(m.at || 0) >= 0 && now - Number(m.at || 0) <= 30000
  );
  const last10s = recent.filter((m) => now - Number(m.at || 0) <= 10000);
  const duplicateCount = recent.filter((m) =>
    String(m.text || "").toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim() === normalized
  ).length;
  const rapidFlood = last10s.length >= 5;
  const repeatedMessage = duplicateCount >= 2;
  const characterFlood = /(.)\1{9,}/u.test(text);
  const symbolFlood = (text.match(/[^\p{L}\p{N}\s]/gu) || []).length > 90 && text.length > 120;

  const urls = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
  const suspiciousHosts = [];
  for (const raw of urls) {
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase();
      const isIpHost = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
      const hasPunycode = host.split(".").some((part) => part.startsWith("xn--"));
      const hasCredentials = Boolean(parsed.username || parsed.password);
      const shortener = /^(bit\.ly|tinyurl\.com|t\.co|is\.gd|cutt\.ly|rb\.gy)$/i.test(host);
      const deceptivePath = /(login|verify|password|wallet|seed|token|account|secure|authenticate)/i.test(parsed.pathname);
      if (isIpHost || hasPunycode || hasCredentials || shortener || (deceptivePath && host.split(".").length > 2)) {
        suspiciousHosts.push(host);
      }
    } catch {
      suspiciousHosts.push("invalid-url");
    }
  }
  const suspiciousLink = suspiciousHosts.length > 0;
  const massMention = /@(everyone|here)\b/i.test(text) || (text.match(/<@!?\d+>/g) || []).length >= 8;
  const linkFlood = urls.length >= 4;
  const raidSignal = massMention || linkFlood;

  const reasons = [];
  if (rapidFlood) reasons.push("rapid message flood");
  if (repeatedMessage) reasons.push("repeated identical messages");
  if (characterFlood || symbolFlood) reasons.push("message flooding");
  if (raidSignal) reasons.push("raid-like mass posting");
  if (suspiciousLink) reasons.push("suspicious link");
  if (!reasons.length) return;

  const spam = rapidFlood || repeatedMessage || characterFlood || symbolFlood || linkFlood;
  const severe = raidSignal || linkFlood || suspiciousLink;
  const reason = reasons.join(", ");

  const removeIds = new Set([newMsg.id]);
  if (repeatedMessage) {
    for (const m of recent) {
      const prior = String(m.text || "").toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();
      if (prior === normalized && now - Number(m.at || 0) <= 15000) removeIds.add(m.id);
    }
  }
  for (const id of removeIds) {
    const index = chat.messages.findIndex((m) => m.id === id);
    if (index !== -1) {
      const removed = chat.messages.splice(index, 1)[0];
      addDeleted(mod, removed, BOT_NAME, BOT_ID, reason);
    }
  }

  addAlert(
    mod,
    severe ? "raid" : suspiciousLink ? "phishing" : "spam",
    severe ? "high" : "medium",
    "Blocked " + reason + " from " + name + ': "' + text.slice(0, 140) + '"',
    { userId, name, messageText: text, flaggedHosts: suspiciousHosts.slice(0, 4) }
  );

  const previousWarnings = mod.warnings.filter((w) =>
    String(w.userId) === userId && now - Number(w.at || 0) <= 10 * 60 * 1000
  );
  addWarningRecord(mod, { userId, name }, "Auto-warning: " + reason, BOT_NAME, BOT_ID);

  let mutedNow = false;
  if (severe || (spam && previousWarnings.length >= 1)) {
    const minutes = severe ? 5 : 2;
    setMute(mod, { userId, name }, minutes, "Auto-mute: " + reason, BOT_NAME, BOT_ID);
    mutedNow = true;
    addAlert(mod, "mute", "high", name + " auto-muted for " + minutes + " minutes (" + reason + ")", { userId, name });
  }

  const actionText = mutedNow
    ? "⚠️ " + name + "'s message was removed (" + reason + "). The anti-raid bot issued a warning and a temporary " + (severe ? "5" : "2") + "-minute mute."
    : "⚠️ " + name + "'s message was removed (" + reason + "). Warning issued by " + BOT_NAME + "; repeated violations may result in a temporary mute.";
  chat.messages.push(makeBotMessage(actionText));
}

async function buildState(session) {
  const now = Date.now();
  const [chat, mod, users] = await Promise.all([loadChat(), loadMod(), loadUsers()]);

  const modChanged = pruneExpired(mod, now);
  if (modChanged) await saveMod(mod);

  const id = String(session.id);
  const existing = users[id] || {};
  const needsPresence = !existing.lastSeen || now - existing.lastSeen > PRESENCE_HEARTBEAT_MS;

  if (needsPresence) {
    users[id] = {
      ...existing,
      id,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      isAdmin: isAdminUser(session) || isAdminId(id),
      firstSeen: existing.firstSeen || now,
      lastSeen: now,
      messages: existing.messages || 0
    };
    await saveUsers(users);
  }

  const admin = isAdminUser(session) || isAdminId(id);

  const messages = chat.messages.map((m) => {
    const uid = String(m.userId);
    const muted = !m.isBot && !!mod.muted[uid] && mod.muted[uid].until > now;
    const banned = !m.isBot && !!mod.banned[uid];
    return { ...m, muted, banned };
  });

  const mute = mod.muted[id] && mod.muted[id].until > now ? mod.muted[id] : null;
  const kick = mod.kicked[id] && mod.kicked[id].until > now ? mod.kicked[id] : null;
  const banned = mod.banned[id] || null;

  const usersList = Object.values(users)
    .map((u) => {
      const uid = String(u.id);
      const mutedRec = mod.muted[uid] && mod.muted[uid].until > now ? mod.muted[uid] : null;
      const kickedRec = mod.kicked[uid] && mod.kicked[uid].until > now ? mod.kicked[uid] : null;
      return {
        ...u,
        muted: !!mutedRec,
        mutedUntil: mutedRec ? mutedRec.until : null,
        kicked: !!kickedRec,
        kickedUntil: kickedRec ? kickedRec.until : null,
        banned: !!mod.banned[uid],
        online: now - (u.lastSeen || 0) < ONLINE_WINDOW_MS
      };
    })
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

  return {
    ok: true,
    serverTime: now,
    me: {
      id,
      name: displayName(session),
      avatarUrl: avatarUrl(session),
      isAdmin: admin,
      mute,
      kick,
      banned
    },
    messages,
    mod: admin ? mod : null,
    users: admin ? usersList : null
  };
}

module.exports = {
  CHAT_KEY, MOD_KEY, USERS_KEY,
  BOT_ID, BOT_NAME, MUTE_MINUTES, KICK_MINUTES,
  defaultMod, normalizeMod, normalizeChat, uid, pruneExpired,
  loadChat, saveChat, loadMod, saveMod, loadUsers, saveUsers,
  makeBotMessage, addAlert, addDeleted, addWarningRecord,
  setMute, removeMute, setBan, removeBan, setKick, removeKick,
  runBot, buildState
};
