function normalizeCookie(raw) {
  const s = String(raw || "").trim();
  return s.replace(/^\.ROBLOSECURITY\s*=\s*/i, "");
}

// Must stay consistent with the UA used when the cookie was generated.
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
  // First request fails with 403 and returns x-csrf-token in response headers.
  const r = await fetch("https://auth.roblox.com/v1/authentication-ticket", {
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
    // Step 1: Obtain CSRF token.
    const csrf = await getCsrfToken(cookieHeader);
    if (!csrf) {
      return res.status(502).json({
        ok: false,
        error: "csrf_failed",
        message:
          "Roblox did not return a CSRF token. Cookie may be invalid, expired, or IP/User-Agent bound."
      });
    }

    // Step 2: Request the authentication ticket with CSRF header.
    const r = await fetch("https://auth.roblox.com/v1/authentication-ticket", {
      method: "POST",
      headers: {
        ...BASE_HEADERS,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrf,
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

    // Ticket comes from the response header.
    const ticket = r.headers.get("rbx-authentication-ticket");
    if (!ticket || ticket === cookieVal) {
      return res.status(502).json({
        ok: false,
        error: "no_ticket",
        message: "Roblox returned no rbx-authentication-ticket header."
      });
    }

    return res.status(200).json({
      ok: true,
      output: ticket,
      ticket,
      changed: true,
      note: "Authentication ticket generated via auth.roblox.com/v1/authentication-ticket."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
