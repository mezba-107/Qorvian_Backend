const { verifyToken } = require("../utils/jwt");
const Admin = require("../models/Admin");
const Customer = require("../models/Customer");
const { getToken, csrfBlocked } = require("../utils/cookies");

// A token issued before the account's last password change is dead.
function isStale(payload, doc) {
  return Boolean(doc.passwordChangedAt) && payload.iat < Math.floor(doc.passwordChangedAt.getTime() / 1000);
}

function getTokenFromHeader(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

// Requires a valid admin/mod/super-admin login. Attaches req.admin.
async function requireAdmin(req, res, next) {
  try {
    const token = getToken(req, "admin");
    if (!token) return res.status(401).json({ message: "Not logged in" });
    if (csrfBlocked(req)) return res.status(403).json({ message: "Blocked: request origin not allowed" });
    const payload = verifyToken(token);
    if (payload.type !== "admin")
      return res.status(401).json({ message: "Invalid token" });
    const admin = await Admin.findById(payload.id);
    if (!admin || isStale(payload, admin)) return res.status(401).json({ message: "Please log in again" });
    req.admin = admin;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// Only "Admin" or "Super Admin" — blocks Mods from admin-only actions
// (adding/removing staff, etc), same rule the original frontend used.
function requireFullAdmin(req, res, next) {
  if (!req.admin || !["Admin", "Super Admin"].includes(req.admin.role)) {
    return res.status(403).json({ message: "Admin access required" });
  }
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.admin || req.admin.role !== "Super Admin") {
    return res.status(403).json({ message: "Super Admin access required" });
  }
  next();
}

// Requires a logged-in customer. Attaches req.customer.
async function requireCustomer(req, res, next) {
  try {
    const token = getToken(req, "customer");
    if (!token) return res.status(401).json({ message: "Not logged in" });
    if (csrfBlocked(req)) return res.status(403).json({ message: "Blocked: request origin not allowed" });
    const payload = verifyToken(token);
    if (payload.type !== "customer")
      return res.status(401).json({ message: "Invalid token" });
    const customer = await Customer.findById(payload.id);
    if (!customer || isStale(payload, customer))
      return res.status(401).json({ message: "Please log in again" });
    req.customer = customer;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// Doesn't block the request either way — just attaches req.customer if a
// valid customer token was sent, so checkout can work for logged-in AND
// guest shoppers off the same endpoint.
async function optionalCustomer(req, res, next) {
  try {
    const token = getToken(req, "customer");
    if (token && csrfBlocked(req)) return next();
    if (!token) return next();
    const payload = verifyToken(token);
    if (payload.type !== "customer") return next();
    const customer = await Customer.findById(payload.id);
    if (customer && !isStale(payload, customer)) req.customer = customer;
    next();
  } catch (err) {
    next();
  }
}

// Attaches req.admin if a valid admin token was sent; never blocks.
async function optionalAdmin(req, res, next) {
  try {
    const token = getToken(req, "admin");
    if (token && csrfBlocked(req)) return next();
    if (token) {
      const payload = verifyToken(token);
      if (payload.type === "admin") {
        const admin = await Admin.findById(payload.id);
        if (admin && !isStale(payload, admin)) req.admin = admin;
      }
    }
  } catch (e) {}
  next();
}

// Accepts either an admin or a customer token — used for endpoints like
// image upload that both sides legitimately need (product photos vs.
// profile avatars), without exposing it to fully anonymous requests.
async function requireAnyAuth(req, res, next) {
  try {
    const token = getToken(req, undefined);
    if (!token) return res.status(401).json({ message: "Not logged in" });
    if (csrfBlocked(req)) return res.status(403).json({ message: "Blocked: request origin not allowed" });
    const payload = verifyToken(token);
    if (payload.type === "admin") {
      const admin = await Admin.findById(payload.id);
      if (!admin || isStale(payload, admin)) return res.status(401).json({ message: "Please log in again" });
      req.admin = admin;
      return next();
    }
    if (payload.type === "customer") {
      const customer = await Customer.findById(payload.id);
      if (!customer || isStale(payload, customer)) return res.status(401).json({ message: "Please log in again" });
      req.customer = customer;
      return next();
    }
    return res.status(401).json({ message: "Invalid token" });
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

module.exports = {
  requireAdmin,
  requireFullAdmin,
  requireSuperAdmin,
  requireCustomer,
  optionalCustomer,
  optionalAdmin,
  requireAnyAuth,
};
