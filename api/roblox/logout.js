function normalizeCookie(raw) {
  const s = String(raw || "").trim();
  return s.replace(/^\.ROBLOSECURITY\s*=\s*/i, "");
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const BASE_HEADERS = {
  "User-Agent": USER_AGENT,
  Accept: "application/json, text/plain, */*",
  Origin: "https://www.roblox.com",
  Referer: "https://www.roblox.com/",
  "Accept-Language": "en-US,en;q=0.9"
};

async function getCsrfToken(cookieHeader) {
  const r = await fetch("https://auth.roblox.com/v2/logout", {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      Cookie: cookieHeader,
      "Content-Type": "application/json"
    },
    body: "{}"
  });
  return r.headers.get("x-csrf-token") || null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const cookieVal = normalizeCookie(req.body && req.body.cookie);
  if (!cookieVal) {
    return res.status(400).json({ ok: false, error: "missing_cookie" });
  }

  const cookieHeader = `.ROBLOSECURITY=${cookieVal}`;

  try {
    // Step 1: Obtain CSRF token via failed logout probe.
    const csrf = await getCsrfToken(cookieHeader);
    if (!csrf) {
      return res.status(502).json({
        ok: false,
        error: "csrf_failed",
        message:
          "Could not obtain CSRF token. Cookie may already be invalid/expired or IP-bound."
      });
    }

    // Step 2: Logout with CSRF header.
    const r = await fetch("https://auth.roblox.com/v2/logout", {
      method: "POST",
      headers: {
        ...BASE_HEADERS,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json"
      },
      body: "{}"
    });

    const text = await r.text().catch(() => "");
    let data = null;
    try { data = JSON.parse(text); } catch {}

    // 200 or 204 means session destroyed.
    if (!r.ok && r.status !== 204) {
      const rawMsg =
        (data && (data.errors?.[0]?.message || data.message)) ||
        text.slice(0, 200) ||
        `Roblox HTTP ${r.status}`;

      return res.status(r.status === 403 ? 403 : 502).json({
        ok: false,
        error: "roblox_error",
        status: r.status,
        message: rawMsg.trim() || `Roblox rejected logout (HTTP ${r.status})`
      });
    }

    // Cookie is now expired. Roblox will not mint a new authenticated cookie
    // without login credentials/OAuth, so we clear the session.
    return res.status(200).json({
      ok: true,
      expired: true,
      newCookie: null,
      output: "Cookie Expired & Cleared",
      note: "Session destroyed via auth.roblox.com/v2/logout."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
