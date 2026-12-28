const { createClient } = require("redis");

const REDIS_URL = process.env.REDIS_URL || "";
const client = REDIS_URL
  ? createClient({
      url: REDIS_URL,
      socket: { connectTimeout: 5000 }
    })
  : null;

if (client) {
  // Avoid unhandled EventEmitter "error" events in serverless environments.
  client.on("error", (error) => {
    console.error("Redis connection error:", error.message);
  });
}

let connectPromise = null;

async function ensureConnected() {
  if (!client) return false;

  if (!client.isOpen) {
    if (!connectPromise) {
      connectPromise = client.connect().catch((error) => {
        connectPromise = null;
        throw error;
      });
    }
    await connectPromise;
  }

  return true;
}

const mem = new Map();

async function getJSON(key, fallback) {
  try {
    let raw;

    if (client) {
      await ensureConnected();
      raw = await client.get(key);
    } else {
      raw = mem.has(key) ? mem.get(key) : null;
    }

    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed == null ? fallback : parsed;
  } catch {
    return fallback;
  }
}

async function setJSON(key, value) {
  const raw = JSON.stringify(value);

  if (client) {
    await ensureConnected();
    await client.set(key, raw);
    return;
  }

  mem.set(key, raw);
}

module.exports = { getJSON, setJSON, remote: Boolean(client) };
