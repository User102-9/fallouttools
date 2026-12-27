const REST_URL =
  process.env.KV_REST_API_URL ||
  process.env.UPSTASH_REDIS_REST_URL ||
  "";

const REST_TOKEN =
  process.env.KV_REST_API_TOKEN ||
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  "";

const remote = Boolean(REST_URL && REST_TOKEN);
const mem = new Map();

async function cmd(args) {
  const res = await fetch(REST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REST_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(args)
  });
  if (!res.ok) throw new Error(`KV HTTP ${res.status}`);
  const data = await res.json();
  if (data && data.error) throw new Error(String(data.error));
  return data ? data.result : null;
}

async function getJSON(key, fallback) {
  try {
    let raw;
    if (remote) raw = await cmd(["GET", key]);
    else raw = mem.has(key) ? mem.get(key) : null;

    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

async function setJSON(key, value) {
  const raw = JSON.stringify(value);
  if (remote) {
    await cmd(["SET", key, raw]);
    return;
  }
  mem.set(key, raw);
}

module.exports = { getJSON, setJSON, remote };
