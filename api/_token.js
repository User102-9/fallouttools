const crypto = require("crypto");
const { kv } = require("@vercel/kv");

const TOKEN_LEN = 64;
const TOKEN_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

function generateToken() {
  const bytes = crypto.randomBytes(TOKEN_LEN);
  let out = "";
  for (let i = 0; i < TOKEN_LEN; i++) out += TOKEN_CHARS[bytes[i] % TOKEN_CHARS.length];
  return out;
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function saveUserToken(userId, rawToken) {
  const h = hashToken(rawToken);
  await kv.set(`token:byUser:${userId}`, h, { ex: TTL_SECONDS });
  await kv.set(`token:byHash:${h}`, String(userId), { ex: TTL_SECONDS });
  return rawToken;
}

async function lookupUserByToken(rawToken) {
  const h = hashToken(rawToken);
  const userId = await kv.get(`token:byHash:${h}`);
  return userId ? String(userId) : null;
}

async function revokeUserToken(userId) {
  const oldHash = await kv.get(`token:byUser:${userId}`);
  if (oldHash) await kv.del(`token:byHash:${oldHash}`);
  await kv.del(`token:byUser:${userId}`);
}

module.exports = {
  TOKEN_LEN,
  TTL_SECONDS,
  generateToken,
  hashToken,
  saveUserToken,
  lookupUserByToken,
  revokeUserToken,
};
