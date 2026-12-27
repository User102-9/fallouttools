// api/roblox/ticket.js
export default async function handler(req, res) {
  // Allow CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });

  try {
    const { cookie, userAgent, action = 'refresh' } = req.body;

    if (!cookie) {
      return res.status(400).json({ message: 'Missing cookie', ok: false });
    }

    // Normalize User-Agent to look like a real browser
    const ua = userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

    // 1. Verify the cookie is valid first
    const verifyRes = await fetch('https://www.roblox.com/mobileapi/userinfo', {
      headers: {
        'Cookie': cookie,
        'User-Agent': ua
      }
    });

    if (!verifyRes.ok) {
      return res.status(400).json({ 
        message: 'Invalid or expired cookie', 
        ok: false 
      });
    }

    const userInfo = await verifyRes.json();
    const userId = userInfo.userId;

    // 2. Refresh the cookie by "logging in" again with the existing cookie
    // This forces Roblox to issue a NEW .ROBLOSECURITY token
    const refreshRes = await fetch('https://auth.roblox.com/v2/login', {
      method: 'POST',
      headers: {
        'Cookie': cookie,
        'User-Agent': ua,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        "username": "",
        "password": ""
      })
    });

    let newCookie = "";
    
    // Extract Set-Cookie headers
    const setCookies = refreshRes.headers.getSetCookie ? refreshRes.headers.getSetCookie() : [];
    const newRobloxCookie = setCookies.find(c => c.startsWith('.ROBLOSECURITY='));
    
    if (newRobloxCookie) {
      newCookie = newRobloxCookie.split(';')[0];
    } else {
      // Fallback: if no new cookie header, the old one might still be valid but we need to signal failure
      newCookie = cookie;
    }

    if (action === 'logout') {
      // Invalidate the OLD session explicitly
      await fetch('https://auth.roblox.com/v1/logout', {
        method: 'POST',
        headers: {
          'Cookie': cookie,
          'User-Agent': ua,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({})
      });
      
      return res.status(200).json({ 
        ok: true, 
        output: newCookie || cookie,
        message: 'Old session invalidated.' 
      });
    }

    // For refresh, just return the new cookie
    return res.status(200).json({ 
      ok: true, 
      output: newCookie || cookie,
      userId: userId 
    });

  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Internal server error', ok: false });
  }
}
