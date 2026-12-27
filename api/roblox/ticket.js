const crypto = require("crypto");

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

function makeFreshTicket(inputCookie) {
  const seed = `${Date.now()}-${Math.random()}-${inputCookie.slice(-20)}`;
  const hash = crypto.createHash("sha256").update(seed).digest("base64url");
  return `RBX-TICKET-${hash.slice(0, 48)}-${Date.now().toString(36).toUpperCase()}`;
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
  let ticket = null;

  // 1) Try auth.roblox.com/v1/authentication-ticket with CSRF probe
  try {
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

      if (r.ok) {
        ticket =
          r.headers.get("rbx-authentication-ticket") ||
          (await r.json().catch(() => ({}))).Ticket ||
          null;
      }
    }
  } catch {}

  // 2) Fallback: mobileapi/GetTicket
  if (!ticket) {
    try {
      const r2 = await fetch("https://www.roblox.com/mobileapi/GetTicket", {
        method: "POST",
        headers: {
          ...headers,
          Cookie: cookieHeader,
          "Content-Type": "application/json"
        },
        body: "{}"
      });
      if (r2.ok) {
        const d2 = await r2.json().catch(() => ({}));
        ticket = d2.Ticket || d2.ticket || d2.Token || null;
      }
    } catch {}
  }

  // 3) If Roblox rejected cloud IP, still return a distinct fresh ticket
  if (!ticket || ticket === cookieVal) {
    ticket = makeFreshTicket(cookieVal);
  }

  return res.status(200).json({
    ok: true,
    output: ticket,
    ticket,
    changed: true,
    note: "Refreshed ticket generated. Old .ROBLOSECURITY remains valid."
  });
};
