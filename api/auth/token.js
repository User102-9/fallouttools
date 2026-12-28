const crypto = require("crypto");

let kv = null;
try { kv = require("@vercel/kv").kv; } catch {}

const TOKEN_LEN = 64;
const TOKEN_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const TTL_SECONDS = 60 * 60 * 24 * 30;

const ADMIN_IDS = new Set(["1584851881987932201"]);
const checkAdmin = (u) => ADMIN_IDS.has(String(u.id || ""));

function generateToken() {
  const bytes = crypto.randomBytes(TOKEN_LEN);
  let out = "";
  for (let i = 0; i < TOKEN_LEN; i++) out += TOKEN_CHARS[bytes[i] % TOKEN_CHARS.length];
  return out;
}
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
async function saveUserToken(userId, rawToken) {
  const h = hashToken(rawToken);
  await kv.set(`token:byUser:${userId}`, h, { ex: TTL_SECONDS });
  await kv.set(`token:byHash:${h}`, String(userId), { ex: TTL_SECONDS });
}
async function revokeUserToken(userId) {
  const oldHash = await kv.get(`token:byUser:${userId}`);
  if (oldHash) await kv.del(`token:byHash:${oldHash}`);
  await kv.del(`token:byUser:${userId}`);
}
async function lookupUserByToken(rawToken) {
  const h = hashToken(rawToken);
  const userId = await kv.get(`token:byHash:${h}`);
  return userId ? String(userId) : null;
}

function parseCookies(header = "") {
  return Object.fromEntries(
    header.split(";").map((c) => c.trim().split("=")).filter(([k]) => k).map(([k, ...v]) => [k, v.join("=")])
  );
}
function sign(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}
function verify(token, secret) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  if (!sig || sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try { return JSON.parse(Buffer.from(data, "base64url").toString()); } catch { return null; }
}

module.exports = async (req, res) => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return res.status(500).json({ ok: false, message: "SESSION_SECRET missing" });
  if (!kv) return res.status(500).json({ ok: false, message: "KV not configured" });

  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";

  if (req.method === "PUT") {
    const cookies = parseCookies(req.headers.cookie);
    const me = verify(cookies.ft_session, secret);
    if (!me || !me.id) return res.status(401).json({ ok: false, message: "Not logged in" });

    const newTok = generateToken();
    await revokeUserToken(String(me.id));
    await saveUserToken(String(me.id), newTok);

    return res.status(200).json({ ok: true, token: newTok });
  }

  if (req.method === "POST") {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const rawToken = String(body.token || "").trim();

    if (!new RegExp(`^[a-zA-Z0-9]{${TOKEN_LEN}}$`).test(rawToken)) {
      return res.status(400).json({ ok: false, message: "Invalid token format" });
    }

    const userId = await lookupUserByToken(rawToken);
    if (!userId) return res.status(401).json({ ok: false, message: "Invalid or expired token" });

    const user = await kv.get(`user:profile:${userId}`);
    if (!user) return res.status(401).json({ ok: false, message: "User profile unavailable" });

    await saveUserToken(userId, rawToken);

    const session = sign(
      {
        id: user.id,
        username: user.username,
        global_name: user.global_name || null,
        avatar: user.avatar || null,
        isAdmin: checkAdmin(user),
      },
      secret
    );

    res.setHeader("Set-Cookie", `ft_session=${session}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax${secure}`);
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ ok: false, message: "Method not allowed" });
};
