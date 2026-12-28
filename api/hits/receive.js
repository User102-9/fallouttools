const crypto = require("crypto");
const { getJSON, setJSON } = require("../_kv");

function json(res, status, data) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(status).json(data);
}
function hash(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function key() {
  if (!process.env.SESSION_SECRET) throw new Error("SESSION_SECRET is not configured");
  return crypto.createHash("sha256").update(process.env.SESSION_SECRET).digest();
}
function decrypt(value) {
  const [iv, tag, data] = String(value || "").split(".");
  if (!iv || !tag || !data) return "";
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { ok: false, error: "POST only" });
  }
  try {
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
    const nextHits = [hit, ...(Array.isArray(allHits) ? allHits : [])].slice(0, 500);
    await setJSON("hits:all", nextHits);

    const settings = await getJSON("hits:settings", {});
    if (settings.adminWebhookEncrypted) {
      try {
        const webhook = decrypt(settings.adminWebhookEncrypted);
        const form = new FormData();
        form.append("payload_json", JSON.stringify({ content: "New FalloutTools hit received for user ID " + String(userId) + ". The text file is attached." }));
        form.append("files[0]", new Blob([text], { type: "text/plain" }), filename);
        const response = await fetch(webhook, { method: "POST", body: form });
        if (!response.ok) console.error("Admin hit webhook returned HTTP", response.status);
      } catch (error) {
        console.error("Admin hit webhook delivery failed");
      }
    }
    return json(res, 200, { ok: true, id: hit.id });
  } catch (error) {
    return json(res, 500, { ok: false, error: "Could not process hit" });
  }
};
