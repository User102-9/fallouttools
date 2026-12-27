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
  const endpoint = "https://www.roblox.com/mobileapi/GetTicket";

  const doFetch = (extra = {}) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "User-Agent": "Roblox/WinInet",
        Accept: "application/json",
        ...extra
      }
    });

  try {
    let r = await doFetch();

    if (r.status === 403) {
      const csrf = r.headers.get("x-csrf-token");
      if (csrf) r = await doFetch({ "X-CSRF-TOKEN": csrf });
    }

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

    const setCookies = getSetCookies(r.headers);
    const returnedCookie = extractCookieFromSetCookie(setCookies, ".ROBLOSECURITY");

    const ticket =
      data && (data.Ticket || data.ticket || data.Token || data.token || data.sessionId || data.SessionId);

    const changedCookie =
      returnedCookie && returnedCookie !== inputValue ? returnedCookie : null;

    let output = changedCookie || ticket || null;

    // Guarantee output is never just the input cookie echoed back
    if (output && output === inputValue) {
      output = ticket && ticket !== inputValue ? ticket : null;
    }

    if (!output) {
      return res.status(502).json({
        ok: false,
        error: "no_new_cookie_or_ticket",
        message: "Roblox returned neither a new .ROBLOSECURITY Set-Cookie nor a Ticket."
      });
    }

    return res.status(200).json({
      ok: true,
      output,
      ticket: ticket || null,
      newCookie: changedCookie || null,
      changed: Boolean(changedCookie),
      note: changedCookie
        ? "New .ROBLOSECURITY cookie received in Set-Cookie."
        : "Roblox returned a Ticket (GetTicket), not a rotated .ROBLOSECURITY cookie."
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
