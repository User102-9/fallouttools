const crypto = require("crypto");

module.exports = (req, res) => {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const redirectUri = process.env.DISCORD_REDIRECT_URI;

  if (!clientId || !redirectUri) {
    res.status(500).send("Missing DISCORD_CLIENT_ID or DISCORD_REDIRECT_URI");
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");

  // Save state in an HttpOnly cookie for CSRF protection
  res.setHeader(
    "Set-Cookie",
    `oauth_state=${state}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax${
      process.env.NODE_ENV === "production" ? "; Secure" : ""
    }`
  );

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "identify",
    state,
  });

  res.redirect(302, `https://discord.com/oauth2/authorize?${params.toString()}`);
};
