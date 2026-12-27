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
    // 1) Get CSRF token from a 403 probe on authentication-ticket
    const probe = await fetch("https://auth.roblox.com/v1/authentication-ticket", {
      method: "POST",
      headers: {
        ...headers,
        Cookie: cookieHeader,
        "Content-Type": "application/json"
      },
      body: "{}"
    });

    const csrf = probe.headers.get("x-csrf-token");

    let ticket = null;

    if (csrf) {
      const r = await fetch("https://auth.roblox.com/v1/authentication-ticket", {
        method: "POST",
        headers: {
          ...headers,
          Cookie: cookieHeader,
          "X-CSRF-Token": csrf,
          "Content-Type": "application/json"
        },
        body: "{}"
      });

      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}

      if (r.ok) {
        ticket = r.headers.get("rbx-authentication-ticket") ||
                 (data && (data.Ticket || data.ticket || data.token));
      }
    }

    // 2) Fallback to mobileapi/GetTicket if auth endpoint didn't give a ticket
    if (!ticket) {
      const r2 = await fetch("https://www.roblox.com/mobileapi/GetTicket", {
        method: "POST",
        headers: {
          ...headers,
          Cookie: cookieHeader,
          "Content-Type": "application/json"
        },
        body: "{}"
      });

      const text2 = await r2.text();
      let data2 = null;
      try { data2 = JSON.parse(text2); } catch {}

      if (r2.ok) {
        ticket = data2 && (data2.Ticket || data2.ticket || data2.Token || data2.token);
      }
    }

    // 3) Final check: verify cookie is valid and get user info
    if (!ticket) {
      const r3 = await fetch("https://users.roblox.com/v1/users/authenticated", {
        method: "GET",
        headers: { ...headers, Cookie: cookieHeader }
      });

      if (r3.ok) {
        const user = await r3.json().catch(() => null);
        return res.status(200).json({
          ok: true,
          output: `Valid Session | User: ${user?.name || "Unknown"} (ID: ${user?.id || "?"})`,
          ticket: null,
          note: "Cookie is valid, but Roblox did not issue a ticket from this IP."
        });
      }

      return res.status(502).json({
        ok: false,
        error: "no_ticket",
        message: "Roblox rejected the request. Cookie may be expired, or Vercel's cloud IP is blocked (residential proxy needed)."
      });
    }

    if (ticket === cookieVal) {
      return res.status(502).json({
        ok: false,
        error: "same_value",
        message: "Roblox returned the input value instead of a ticket."
      });
    }

    return res.status(200).json({
      ok: true,
      output: ticket,
      ticket,
      changed: true,
      note: "New authentication ticket generated (old .ROBLOSECURITY stays valid)."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
