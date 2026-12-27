const axios = require("axios");

function normalizeCookie(raw) {
  const s = String(raw || "").trim();
  return s.replace(/^\.ROBLOSECURITY\s*=\s*/i, "");
}

async function fetchSessionCSRFToken(roblosecurityCookie, userAgent) {
  try {
    await axios.post("https://auth.roblox.com/v2/logout", {}, {
      headers: {
        Cookie: `.ROBLOSECURITY=${roblosecurityCookie}`,
        "User-Agent": userAgent
      }
    });
    return null;
  } catch (error) {
    return error.response?.headers?.["x-csrf-token"] || null;
  }
}

async function generateAuthTicket(roblosecurityCookie, userAgent) {
  try {
    const csrfToken = await fetchSessionCSRFToken(roblosecurityCookie, userAgent);
    const response = await axios.post("https://auth.roblox.com/v1/authentication-ticket", {}, {
      headers: {
        "x-csrf-token": csrfToken || "",
        referer: "https://www.roblox.com/madebySynaptrixBitch",
        "Content-Type": "application/json",
        Cookie: `.ROBLOSECURITY=${roblosecurityCookie}`,
        "User-Agent": userAgent
      }
    });
    return response.headers["rbx-authentication-ticket"] || null;
  } catch {
    return null;
  }
}

async function redeemAuthTicket(authTicket, userAgent) {
  try {
    const response = await axios.post("https://auth.roblox.com/v1/authentication-ticket/redeem", {
      authenticationTicket: authTicket
    }, {
      headers: {
        RBXAuthenticationNegotiation: "1",
        "User-Agent": userAgent
      }
    });

    const refreshedCookieData = response.headers["set-cookie"]?.toString() || "";
    const match = refreshedCookieData.match(
      /(_\|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this-will-allow-someone-to-log-in-as-you-and-to-steal-your-ROBUX-and-items.\|_[A-Za-z0-9]+)/
    );

    return {
      success: Boolean(match),
      refreshedCookie: match ? match[0] : null
    };
  } catch (error) {
    return {
      success: false,
      robloxDebugResponse: error.response?.data
    };
  }
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const cookieVal = normalizeCookie(req.body && req.body.cookie);
  const userAgent =
    (req.body && req.body.userAgent) ||
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

  if (!cookieVal) {
    return res.status(400).json({ ok: false, error: "missing_cookie" });
  }

  try {
    const ticket = await generateAuthTicket(cookieVal, userAgent);
    if (!ticket) {
      return res.status(502).json({
        ok: false,
        error: "no_ticket",
        message: "Roblox failed to generate authentication ticket (cookie invalid or cloud IP blocked)."
      });
    }

    const redeemed = await redeemAuthTicket(ticket, userAgent);
    if (!redeemed.success || !redeemed.refreshedCookie) {
      return res.status(502).json({
        ok: false,
        error: "no_cookie",
        message: "Roblox ticket redeemed but no new .ROBLOSECURITY cookie was returned.",
        debug: redeemed.robloxDebugResponse || null
      });
    }

    if (redeemed.refreshedCookie === cookieVal) {
      return res.status(502).json({
        ok: false,
        error: "same_cookie",
        message: "Roblox returned the same cookie."
      });
    }

    return res.status(200).json({
      ok: true,
      output: `.ROBLOSECURITY=${redeemed.refreshedCookie}`,
      newCookie: redeemed.refreshedCookie,
      changed: true,
      note: "New .ROBLOSECURITY cookie generated. Old cookie remains valid."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
