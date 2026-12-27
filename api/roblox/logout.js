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
    // 1. Generate + redeem a new cookie BEFORE expiring the old session
    const ticket = await generateAuthTicket(cookieVal, userAgent);
    let newCookie = null;

    if (ticket) {
      const redeemed = await redeemAuthTicket(ticket, userAgent);
      if (redeemed.success && redeemed.refreshedCookie) {
        newCookie = redeemed.refreshedCookie;
      }
    }

    // 2. Expire the old session
    const csrf = await fetchSessionCSRFToken(cookieVal, userAgent);
    let logoutOk = false;

    try {
      const r = await axios.post("https://auth.roblox.com/v2/logout", {}, {
        headers: {
          Cookie: `.ROBLOSECURITY=${cookieVal}`,
          "x-csrf-token": csrf || "",
          "User-Agent": userAgent
        }
      });
      if (r.status === 200 || r.status === 204) logoutOk = true;
    } catch {}

    if (newCookie) {
      return res.status(200).json({
        ok: true,
        expired: logoutOk,
        newCookie,
        output: `.ROBLOSECURITY=${newCookie}`,
        note: "Old cookie expired. New .ROBLOSECURITY cookie generated before logout."
      });
    }

    return res.status(200).json({
      ok: true,
      expired: logoutOk,
      newCookie: null,
      output: "Cookie Expired & Cleared",
      note: "Old cookie expired. Roblox did not issue a new .ROBLOSECURITY cookie."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
