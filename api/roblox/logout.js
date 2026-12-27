function normalizeCookieValue(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return s.replace(/^\.ROBLOSECURITY\s*=\s*/i, "");
}

function getSetCookies(headers) {
  if (typeof headers.getSetCookie === "function") {
    try { return headers.getSetCookie(); } catch {}
  }
  const raw = headers.get("set-cookie");
  if (!raw) return [];
  return [raw];
}

function extractCookieFromSetCookie(setCookies, name) {
  const prefix = `${name}=`.toLowerCase();
  for (const c of setCookies) {
    const parts = String(c).split(";");
    const first = (parts[0] || "").trim();
    if (first.toLowerCase().startsWith(prefix)) {
      return first.slice(name.length + 1).trim();
    }
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const inputValue = normalizeCookieValue(req.body && req.body.cookie);
  if (!inputValue) {
    return res.status(400).json({ ok: false, error: "missing_cookie" });
  }

  const cookieHeader = `.ROBLOSECURITY=${inputValue}`;
  const logoutEndpoint = "https://apis.roblox.com/oauth/logout";

  const doLogout = (extra = {}) =>
    fetch(logoutEndpoint, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "User-Agent": "Roblox/WinInet",
        Accept: "application/json",
        ...extra
      }
    });

  try {
    let r = await doLogout();

    if (r.status === 403) {
      const csrf = r.headers.get("x-csrf-token");
      if (csrf) r = await doLogout({ "X-CSRF-TOKEN": csrf });
    }

    const logoutText = await r.text().catch(() => "");
    let logoutData = null;
    try { logoutData = JSON.parse(logoutText); } catch {}

    if (!r.ok && r.status !== 204) {
      return res.status(r.status === 403 ? 403 : 502).json({
        ok: false,
        error: "roblox_error",
        status: r.status,
        message:
          (logoutData && (logoutData.errors?.[0]?.message || logoutData.message)) ||
          logoutText.slice(0, 200) ||
          `Roblox logout HTTP ${r.status}`
      });
    }

    // Old session is expired. Attempt to request a fresh .ROBLOSECURITY from Roblox.
    // Note: Roblox normally will not issue an authenticated cookie without login/OAuth.
    let freshCookieValue = null;
    const candidateUrls = [
      { url: "https://www.roblox.com/login/getUser", method: "POST" },
      { url: "https://www.roblox.com/mobileapi/userinfo", method: "GET" }
    ];

    for (const c of candidateUrls) {
      try {
        const fr = await fetch(c.url, {
          method: c.method,
          headers: {
            "User-Agent": "Roblox/WinInet",
            Accept: "application/json"
          }
        });

        const sc = getSetCookies(fr.headers);
        const val = extractCookieFromSetCookie(sc, ".ROBLOSECURITY");
        if (val && val !== inputValue) {
          freshCookieValue = val;
          break;
        }
      } catch {}
    }

    if (freshCookieValue) {
      return res.status(200).json({
        ok: true,
        expired: true,
        newCookie: freshCookieValue,
        output: `.ROBLOSECURITY=${freshCookieValue}`,
        note: "Old cookie expired and a new .ROBLOSECURITY cookie was issued by Roblox."
      });
    }

    return res.status(200).json({
      ok: true,
      expired: true,
      newCookie: null,
      output: "Cookie Expired & Cleared",
      note: "Old cookie expired. Roblox did not issue a new authenticated .ROBLOSECURITY cookie without login credentials."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
