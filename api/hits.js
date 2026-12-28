const crypto = require("crypto");
const { getSession, isAdminUser } = require("./_auth");
const { getJSON, setJSON } = require("./_kv");

function key() {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is not configured");
  return crypto.createHash("sha256").update(process.env.SESSION_SECRET).digest();
}
function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}
function decrypt(value) {
  const [iv, tag, data] = String(value || "").split(".");
  if (!iv || !tag || !data) return "";
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
function hash(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function webhookBase(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0];
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  return proto + "://" + host + "/api/hits/receive?token=";
}
function json(res, status, data) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(status).json(data);
}

async function manage(req, res) {
  const user = getSession(req);
  if (!user) return json(res, 401, { ok: false, error: "Sign in required" });
  const userKey = "hits:user:" + user.id;
  let config = await getJSON(userKey, {});
  if (req.method === "GET" && !config.tokenHash) {
    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hash(token);
    config = { tokenHash, tokenEncrypted: encrypt(token), createdAt: Date.now() };
    await setJSON(userKey, config);
    await setJSON("hits:token:" + tokenHash, String(user.id));
  }
  if (req.method === "POST") {
    const action = String((req.body && req.body.action) || "");
    if (action === "regenerate") {
      if (config.tokenHash) await setJSON("hits:token:" + config.tokenHash, null);
      const token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = hash(token);
      config = { tokenHash, tokenEncrypted: encrypt(token), createdAt: Date.now() };
      await setJSON(userKey, config);
      await setJSON("hits:token:" + tokenHash, String(user.id));
    } else if (action === "adminWebhook" && isAdminUser(user)) {
      const url = String((req.body && req.body.url) || "").trim();
      if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(url)) {
        return json(res, 400, { ok: false, error: "Enter a valid Discord webhook URL" });
      }
      const settings = await getJSON("hits:settings", {});
      settings.adminWebhookEncrypted = url ? encrypt(url) : "";
      await setJSON("hits:settings", settings);
    } else {
      return json(res, 400, { ok: false, error: "Unknown action" });
    }
  } else if (req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return json(res, 405, { ok: false, error: "Method not allowed" });
  }
  config = await getJSON(userKey, {});
  let webhookUrl = "";
  if (config.tokenEncrypted) {
    try { webhookUrl = webhookBase(req) + encodeURIComponent(decrypt(config.tokenEncrypted)); } catch {}
  }
  const allHits = await getJSON("hits:all", []);
  const ownHits = (Array.isArray(allHits) ? allHits : []).filter(hit => String(hit.userId) === String(user.id)).slice(0, 50);
  const result = { ok: true, webhookUrl, hits: ownHits };
  if (isAdminUser(user)) {
    result.allHits = (Array.isArray(allHits) ? allHits : []).slice(0, 200);
    const settings = await getJSON("hits:settings", {});
    result.adminWebhookConfigured = Boolean(settings.adminWebhookEncrypted);
  }
  return json(res, 200, result);
}

async function receive(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { ok: false, error: "POST only" });
  }
  const token = String((req.query && req.query.token) || "");
  if (token.length < 30 || token.length > 100) return json(res, 401, { ok: false, error: "Invalid webhook token" });
  const userId = await getJSON("hits:token:" + hash(token), null);
  if (!userId) return json(res, 401, { ok: false, error: "Invalid or regenerated webhook token" });
  let text = "";
  let filename = "hit.txt";
  if (typeof req.body === "string") text = req.body;
  else if (req.body && typeof req.body === "object") {
    text = typeof req.body.text === "string" ? req.body.text : "";
    filename = String(req.body.filename || filename).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "hit.txt";
  }
  if (!text && req.body && Buffer.isBuffer(req.body)) text = req.body.toString("utf8");
  text = String(text || "").slice(0, 12000);
  if (!text.trim()) return json(res, 400, { ok: false, error: "Send plain text in the request body or { text: '...' }" });
  const hit = { id: crypto.randomUUID(), userId: String(userId), text, filename, at: Date.now() };
  const allHits = await getJSON("hits:all", []);
  await setJSON("hits:all", [hit, ...(Array.isArray(allHits) ? allHits : [])].slice(0, 500));
  const settings = await getJSON("hits:settings", {});
  if (settings.adminWebhookEncrypted) {
    try {
      const webhook = decrypt(settings.adminWebhookEncrypted);
      const form = new FormData();
      form.append("payload_json", JSON.stringify({ content: "New FalloutTools hit received for user ID " + String(userId) + ". The text file is attached." }));
      form.append("files[0]", new Blob([text], { type: "text/plain" }), filename);
      const response = await fetch(webhook, { method: "POST", body: form });
      if (!response.ok) console.error("Admin hit webhook returned HTTP", response.status);
    } catch { console.error("Admin hit webhook delivery failed"); }
  }
  return json(res, 200, { ok: true, id: hit.id });
}

module.exports = async (req, res) => {
  try {
    const route = String((req.query && req.query.route) || "");
    const path = String(req.url || "").split("?")[0].replace(/\/$/, "");
    if (route === "receive" || path.endsWith("/receive")) return await receive(req, res);
    return await manage(req, res);
  } catch (error) {
    return json(res, 500, { ok: false, error: "Hits service unavailable" });
  }
};
