// Dependency-free TOTP (RFC 6238) for admin two-step login.
const crypto = require("crypto");
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function b32encode(buf) {
  let bits = 0, val = 0, out = "";
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
    val &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(str) {
  let bits = 0, val = 0;
  const out = [];
  for (const c of String(str).replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
    val &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}
function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secretBuf).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}
const generateSecret = () => b32encode(crypto.randomBytes(20));

// Returns the matched time-step (> lastStep, so a code can't be replayed) or 0.
function verifyTotp(secret, code, lastStep = 0, now = Date.now()) {
  const c = String(code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return 0;
  const step = Math.floor(now / 30000);
  const buf = b32decode(secret);
  for (let d = -1; d <= 1; d++) {
    const s = step + d;
    if (s <= lastStep) continue;
    const a = Buffer.from(hotp(buf, s));
    if (crypto.timingSafeEqual(a, Buffer.from(c))) return s;
  }
  return 0;
}
const otpauthUrl = (secret, account, issuer) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;

// Secrets are stored encrypted (AES-256-GCM), never in plain text.
const key = () => crypto.createHash("sha256").update(process.env.TOTP_ENC_KEY || process.env.JWT_SECRET).digest();
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
function decrypt(payload) {
  const [iv, tag, enc] = String(payload).split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
function newRecoveryCodes(n = 8) {
  return Array.from({ length: n }, () => {
    const h = crypto.randomBytes(5).toString("hex");
    return `${h.slice(0, 5)}-${h.slice(5)}`;
  });
}

module.exports = { generateSecret, verifyTotp, otpauthUrl, encrypt, decrypt, sha256, newRecoveryCodes, b32encode, b32decode, hotp };
