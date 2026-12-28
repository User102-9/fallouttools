const crypto = require("crypto");

let kv = null;
try {
  const mod = require("@vercel/kv");
  kv = mod.kv || null;
} catch {}

let tokenHelpers = null;
try {
  tokenHelpers = require("../_token");
} catch {}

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

module.exports = async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code) return res.status(400).send("Missing code");

    const cookies = parseCookies(req.headers.cookie);
    if (!state || state !== cookies.oauth_state) {
      return res.status(400).send("Invalid OAuth state");
    }

    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: process.env.DISCORD_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => "");
      return res.status(502).send("Discord token exchange failed: " + txt);
    }

    const token = await tokenRes.json();

    const userRes = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userRes.ok) return res.status(502).send("Failed to fetch Discord user");

    const user = await userRes.json();

    // KV is OPTIONAL for login — never block redirect if KV fails
    let rawToken = null;
    if (kv) {
      try {
        const vercelCountry = req.headers["x-vercel-ip-country"] || "";
        const vercelCity = req.headers["x-vercel-ip-city"] || "";
        const locale = (req.headers["accept-language"] || "").split(",")[0] || "Unknown";
        const localeCountry = locale.includes("-") ? locale.split("-")[1] : "";
        const country = (vercelCountry || user.locale || localeCountry || "Unknown").toUpperCase();

        await kv.set(
          `user:profile:${user.id}`,
          {
            id: user.id,
            username: user.username,
            global_name: user.global_name || null,
            avatar: user.avatar || null,
            locale: user.locale || locale,
            country,
            countryCode: country,
            city: vercelCity || "",
            joinedAt: Date.now(),
          },
          { ex: 60 * 60 * 24 * 90 }
        );

        if (tokenHelpers) {
          const existingHash = await kv.get(`token:byUser:${user.id}`);
          if (!existingHash) {
            rawToken = tokenHelpers.generateToken();
            await tokenHelpers.saveUserToken(user.id, rawToken);
          }
        }
      } catch (e) {
        // ignore KV errors so login still works
      }
    }

    const session = sign(
      {
        id: user.id,
        username: user.username,
        global_name: user.global_name || null,
        avatar: user.avatar || null,
        isAdmin: checkAdmin(user),
      },
      process.env.SESSION_SECRET
    );

    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    const out = [
      `ft_session=${session}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax${secure}`,
      `oauth_state=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure}`,
    ];
    if (rawToken) {
      out.push(`ft_new_token=${rawToken}; HttpOnly; Path=/; Max-Age=60; SameSite=Lax${secure}`);
    }

    res.setHeader("Set-Cookie", out);
    res.redirect(302, "/dashboard");
  } catch (err) {
    res.status(500).send("Callback error: " + (err && err.message ? err.message : String(err)));
  }
};
