// Optional httpOnly-cookie sessions (set COOKIE_AUTH=true in .env).
// The browser can then never read the login token with JavaScript, so an
// XSS bug can't steal it. Requires the website and the API to share a
// site (e.g. qorvian.com + api.qorvian.com) — see README.
const jwt = require("jsonwebtoken");

const enabled = () => process.env.COOKIE_AUTH === "true";
const NAMES = { admin: "qv_admin", customer: "qv_customer" };

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch (e) {}
  }
  return out;
}

function getCookieToken(req, type) {
  const c = parseCookies(req.headers.cookie);
  return type ? c[NAMES[type]] : c[NAMES.admin] || c[NAMES.customer];
}

function cookieOptions(maxAge) {
  const sameSite = (process.env.COOKIE_SAMESITE || "lax").toLowerCase();
  const opts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    path: "/",
    maxAge,
  };
  if (process.env.COOKIE_DOMAIN) opts.domain = process.env.COOKIE_DOMAIN;
  return opts;
}

function allowedOrigins() {
  return new Set(
    (process.env.CORS_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean),
  );
}

// CSRF guard for cookie sessions: a state-changing request must come from
// one of OUR allowed origins (browsers always send Origin on those).
function csrfBlocked(req) {
  if (!req._viaCookie) return false;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return false;
  let origin = req.get("origin");
  if (!origin) {
    try {
      origin = new URL(req.get("referer")).origin;
    } catch (e) {
      origin = "";
    }
  }
  return !allowedOrigins().has(origin);
}

// Header token (API tools / default mode) first, otherwise the cookie.
function getToken(req, type) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  if (!enabled()) return null;
  const t = getCookieToken(req, type);
  if (t) req._viaCookie = true;
  return t || null;
}

// Cookie mode: set the cookie and keep the token OUT of the JSON body.
// Default mode: behaves exactly as before ({ token, ... }).
function sendAuth(res, type, token, body, status = 200) {
  if (enabled()) {
    const exp = (jwt.decode(token) || {}).exp;
    const maxAge = exp ? exp * 1000 - Date.now() : 7 * 24 * 3600 * 1000;
    res.cookie(NAMES[type], token, cookieOptions(maxAge));
    return res.status(status).json(body);
  }
  return res.status(status).json({ token, ...body });
}

function clearAuthCookies(res) {
  for (const n of Object.values(NAMES)) {
    res.clearCookie(n, { ...cookieOptions(0), maxAge: undefined });
  }
}

module.exports = { enabled, getToken, csrfBlocked, sendAuth, clearAuthCookies, allowedOrigins };
