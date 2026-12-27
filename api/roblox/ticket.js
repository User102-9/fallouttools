// api/roblox/ticket.js
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, message: "Method not allowed" });
  }

  try {
    const { cookie, userAgent, action = "refresh" } = req.body || {};

    if (!cookie) {
      return res.status(400).json({ ok: false, message: "Missing cookie" });
    }

    const cookieHeader = /^\.ROBLOSECURITY=/i.test(cookie)
      ? cookie
      : `.ROBLOSECURITY=${cookie.replace(/^\.ROBLOSECURITY\s*=\s*/i, "")}`;

    const ua =
      userAgent ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

    // 1. Verify the cookie works
    const sessionRes = await fetch("https://www.roblox.com/mobileapi/userinfo", {
      headers: {
        Cookie: cookieHeader,
        "User-Agent": ua
      }
    });

    if (!sessionRes.ok) {
      return res.status(400).json({
        ok: false,
        message: "Invalid or expired cookie (Roblox rejected it from this IP/User-Agent)."
      });
    }

    const userInfo = await sessionRes.json().catch(() => ({}));
    const userId = userInfo.userId || null;
    const username = userInfo.UserName || userInfo.Username || null;

    // 2. Try to mint a new .ROBLOSECURITY via login endpoint
    let newCookie = "";

    const loginRes = await fetch("https://auth.roblox.com/v1/login", {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "User-Agent": ua,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ username: "", password: "" })
    });

    const setHeaders =
      typeof loginRes.headers.getSetCookie === "function"
        ? loginRes.headers.getSetCookie()
        : [loginRes.headers.get("set-cookie")].filter(Boolean);

    const newRobloxCookie = setHeaders.find((c) =>
      String(c).toLowerCase().startsWith(".roblosecurity=")
    );

    if (newRobloxCookie) {
      newCookie = newRobloxCookie.split(";")[0];
    }

    // 3. Logout action: invalidate the old cookie session
    if (action === "logout") {
      // Get CSRF token first
      let csrf = null;
      try {
        const probe = await fetch("https://auth.roblox.com/v1/logout", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "User-Agent": ua,
            "Content-Type": "application/json"
          },
          body: "{}"
        });
        csrf = probe.headers.get("x-csrf-token") || null;
      } catch {}

      try {
        await fetch("https://auth.roblox.com/v1/logout", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "User-Agent": ua,
            "Content-Type": "application/json",
            ...(csrf ? { "X-CSRF-Token": csrf } : {})
          },
          body: JSON.stringify({
            revokePush: true,
            revokeWebSession: true
          })
        });
      } catch {}

      if (!newCookie) {
        // Could not mint a replacement; fall back to telling UI it was cleared
        return res.status(200).json({
          ok: true,
          output: "",
          newCookie: "",
          userId,
          message: "Old cookie invalidated. Roblox did not issue a new cookie."
        });
      }

      return res.status(200).json({
        ok: true,
        output: newCookie,
        newCookie,
        userId,
        username,
        message: "Old cookie invalidated, new one generated."
      });
    }

    // 4. Refresh action: keep old cookie valid, return new cookie if minted
    if (!newCookie) {
      return res.status(200).json({
        ok: true,
        output: cookieHeader,
        newCookie: cookieHeader,
        userId,
        username,
        message: "Cookie is valid. Roblox did not issue a rotated cookie from this IP; returning current cookie."
      });
    }

    return res.status(200).json({
      ok: true,
      output: newCookie,
      newCookie,
      userId,
      username,
      message: "New cookie generated. Old cookie remains valid."
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ ok: false, message: "Internal server error" });
  }
}
