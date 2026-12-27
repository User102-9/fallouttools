const crypto = require("crypto");

const ADMIN_IDS = new Set([
  "1584851881987932201",
  "1585494002826870786",
  "1557084487849091115",
]);

const ADMIN_USERNAMES = new Set([
  "immoxshock",
]);

function checkAdmin(user) {
  const id = String(user.id || "");
  const username = String(user.username || "").toLowerCase();
  return ADMIN_IDS.has(id) || ADMIN_USERNAMES.has(username);
}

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
  const { code, state } = req.query;

  if (!code) {
    res.status(400).send("Missing code");
    return;
  }

  const cookies = parseCookies(req.headers.cookie);
  if (!state || state !== cookies.oauth_state) {
    res.status(400).send("Invalid OAuth state");
    return;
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
    const text = await tokenRes.text();
    res.status(502).send(`Discord token exchange failed: ${text}`);
    return;
  }

  const token = await tokenRes.json();

  const userRes = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });

  if (!userRes.ok) {
    res.status(502).send("Failed to fetch Discord user");
    return;
  }

  const user = await userRes.json();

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

  res.setHeader("Set-Cookie", [
    `ft_session=${session}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax${secure}`,
    `oauth_state=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure}`,
  ]);

  res.redirect(302, "/?login=success");
};
