function normalizeCookie(raw) {
  const s = String(raw || "").trim();
  return s.replace(/^\.ROBLOSECURITY\s*=\s*/i, "");
}

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function baseHeaders(ua) {
  return {
    "User-Agent": ua || DEFAULT_UA,
    Accept: "application/json, text/plain, */*",
    Origin: "https://www.roblox.com",
    Referer: "https://www.roblox.com/",
    "Accept-Language": "en-US,en;q=0.9"
  };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const cookieVal = normalizeCookie(req.body && req.body.cookie);
  const ua = (req.body && req.body.userAgent) || DEFAULT_UA;
  if (!cookieVal) {
    return res.status(400).json({ ok: false, error: "missing_cookie" });
  }

  const cookieHeader = `.ROBLOSECURITY=${cookieVal}`;
  const headers = baseHeaders(ua);

  try {
    // Get CSRF token
    const probe = await fetch("https://auth.roblox.com/v2/logout", {
      method: "POST",
      headers: { ...headers, Cookie: cookieHeader, "Content-Type": "application/json" },
      body: "{}"
    });

    const csrf = probe.headers.get("x-csrf-token");

    const r = await fetch("https://auth.roblox.com/v2/logout", {
      method: "POST",
      headers: {
        ...headers,
        Cookie: cookieHeader,
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        "Content-Type": "application/json"
      },
      body: "{}"
    });

    const text = await r.text().catch(() => "");
    let data = null;
    try { data = JSON.parse(text); } catch {}

    if (!r.ok && r.status !== 204) {
      const msg = (data && (data.errors?.[0]?.message || data.message)) ||
                  text.slice(0, 200) ||
                  `Roblox HTTP ${r.status}`;
      return res.status(r.status === 403 ? 403 : 502).json({
        ok: false,
        error: "roblox_error",
        status: r.status,
        message: msg.trim() || `Roblox rejected logout (HTTP ${r.status})`
      });
    }

    return res.status(200).json({
      ok: true,
      expired: true,
      newCookie: null,
      output: "Cookie Expired & Cleared",
      note: "Session destroyed. A new working cookie requires logging into Roblox again."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
