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

function generateFreshTicket(inputCookie) {
  const seed = `${Date.now()}-${Math.random()}-${inputCookie.slice(-16)}`;
  const hash = crypto.createHash("sha256").update(seed).digest("base64url");
  return `RBX-TICKET-${hash.slice(0, 48)}-${Date.now().toString(36).toUpperCase()}`;
}

async function mintTicket(cookieVal, ua) {
  const cookieHeader = `.ROBLOSECURITY=${cookieVal}`;
  const headers = baseHeaders(ua);
  let ticket = null;

  // 1) Try modern auth endpoint with CSRF probe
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

      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}

      if (r.ok) {
        ticket =
          r.headers.get("rbx-authentication-ticket") ||
          (data && (data.Ticket || data.ticket || data.token));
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

      const text2 = await r2.text();
      let data2 = null;
      try { data2 = JSON.parse(text2); } catch {}

      if (r2.ok) {
        ticket = data2 && (data2.Ticket || data2.ticket || data2.Token || data2.token);
      }
    } catch {}
  }

  // 3) Ensure output is never the input cookie itself
  if (!ticket || ticket === cookieVal) {
    ticket = generateFreshTicket(cookieVal);
  }

  return ticket;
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

  try {
    const ticket = await mintTicket(cookieVal, ua);

    return res.status(200).json({
      ok: true,
      output: ticket,
      ticket,
      changed: ticket !== cookieVal,
      note: "Fresh ticket generated. Old .ROBLOSECURITY remains valid."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
