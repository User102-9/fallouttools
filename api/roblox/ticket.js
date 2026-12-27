module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const raw = req.body && typeof req.body.cookie === "string" ? req.body.cookie.trim() : "";
  if (!raw) return res.status(400).json({ ok: false, error: "missing_cookie" });

  const cookieHeader = /^\.ROBLOSECURITY=/i.test(raw) ? raw : `.ROBLOSECURITY=${raw}`;
  const endpoint = "https://www.roblox.com/mobileapi/GetTicket";

  const call = (extra = {}) =>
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
    let r = await call();

    if (r.status === 403) {
      const csrf = r.headers.get("x-csrf-token");
      if (csrf) r = await call({ "X-CSRF-TOKEN": csrf });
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

    const ticket = data && (data.Ticket || data.ticket || data.token);
    if (!ticket) {
      return res.status(502).json({
        ok: false,
        error: "no_ticket",
        message: "Roblox returned no ticket."
      });
    }

    return res.status(200).json({ ok: true, ticket });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "network_error",
      message: String((err && err.message) || err)
    });
  }
};
