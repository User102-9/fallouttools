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
    // 1) CSRF probe
    const probe = await fetch("https://auth.roblox.com/v1/authentication/refresh", {
      method: "POST",
      headers: {
        ...headers,
        Cookie: cookieHeader,
        "Content-Type": "application/json"
      },
      body: "{}"
    });

    const csrf = probe.headers.get("x-csrf-token");

    // 2) Actual cookie refresh request
    const r = await fetch("https://auth.roblox.com/v1/authentication/refresh", {
      method: "POST",
      headers: {
        ...headers,
        Cookie: cookieHeader,
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        "Content-Type": "application/json"
      },
      body: "{}"
    });

    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}

    if (!r.ok) {
      return res.status(r.status === 403 ? 403 : 502).json({
        ok: false,
        error: "roblox_error",
        status: r.status,
        message:
          (data && (data.errors?.[0]?.message || data.message)) ||
          text.slice(0, 200) ||
          `Roblox HTTP ${r.status}`
      });
    }

    // Roblox returns the refreshed cookie in Set-Cookie
    const setCookies =
      typeof r.headers.getSetCookie === "function"
        ? r.headers.getSetCookie()
        : [r.headers.get("set-cookie")].filter(Boolean);

    const cookieLine = setCookies.find((c) =>
      c.toLowerCase().startsWith(".roblosecurity=")
    );

    if (!cookieLine) {
      return res.status(502).json({
        ok: false,
        error: "no_new_cookie",
        message: "Roblox did not return a refreshed .ROBLOSECURITY cookie."
      });
    }

    const newVal = cookieLine
      .split(";")[0]
      .slice(".ROBLOSECURITY=".length)
      .trim();

    if (!newVal || newVal === cookieVal) {
      return res.status(502).json({
        ok: false,
        error: "same_cookie",
        message: "Roblox returned the same cookie."
      });
    }

    return res.status(200).json({
      ok: true,
      output: `.ROBLOSECURITY=${newVal}`,
      newCookie: newVal,
      changed: true,
      note: "Cookie refreshed. Old cookie remains valid."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
