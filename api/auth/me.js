const crypto = require("crypto");
const { kv } = require("@vercel/kv");
const {
  generateToken,
  saveUserToken,
  revokeUserToken,
  lookupUserByToken,
  TOKEN_LEN,
} = require("../_token");

const ADMIN_IDS = new Set(["1584851881987932201"]);
const checkAdmin = (u) => ADMIN_IDS.has(String(u.id || ""));

function parseCookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((c) => c.trim().split("="))
      .filter(([k]) => k)
      .map(([k, ...v]) => [k, v.join("=")])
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
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString());
  } catch {
    return null;
  }
}

module.exports = async (req, res) => {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    return res.status(500).json({ ok: false, message: "SESSION_SECRET missing" });
  }
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";

  /* ---------- PUT: regenerate token ---------- */
  if (req.method === "PUT") {
    const cookies = parseCookies(req.headers.cookie);
    const me = verify(cookies.ft_session, secret);
    if (!me || !me.id) {
      return res.status(401).json({ ok: false, message: "Not logged in" });
    }

    const newTok = generateToken();
    try {
      await revokeUserToken(String(me.id));
      await saveUserToken(String(me.id), newTok);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        message: "KV error: " + (err && err.message ? err.message : "unknown"),
      });
    }

    return res.status(200).json({ ok: true, token: newTok });
  }

  /* ---------- POST: login with token ---------- */
  if (req.method === "POST") {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const rawToken = String(body.token || "").trim();

    if (!new RegExp(`^[a-zA-Z0-9]{${TOKEN_LEN}}$`).test(rawToken)) {
      return res.status(400).json({ ok: false, message: "Invalid token format" });
    }

    const userId = await lookupUserByToken(rawToken);
    if (!userId) {
      return res.status(401).json({ ok: false, message: "Invalid or expired token" });
    }

    const user = await kv.get(`user:profile:${userId}`);
    if (!user) {
      return res.status(401).json({ ok: false, message: "User profile unavailable" });
    }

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

    res.setHeader(
      "Set-Cookie",
      `ft_session=${session}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax${secure}`
    );
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ ok: false, message: "Method not allowed" });
};
