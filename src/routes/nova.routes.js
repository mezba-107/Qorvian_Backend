// Read-only feed for the NOVA assistant (a separate app on the owner's PC).
// NOVA cannot log in as an admin (cookie + 2FA), so it uses its own secret key instead:
//   header  x-nova-key: <NOVA_API_KEY>      (NOVA_API_KEY is set in the Render environment)
// It can only READ a short summary of what is waiting. It cannot change anything.
const express = require("express");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const Order = require("../models/Order");
const PreOrder = require("../models/PreOrder");
const { ah } = require("../middleware/errorHandler");

const router = express.Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests" },
});

function safeEqual(a, b) {
  // hash both sides so the lengths always match, then compare in constant time
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireNovaKey(req, res, next) {
  const key = process.env.NOVA_API_KEY || "";
  if (key.length < 16) return res.status(503).json({ message: "Nova link is not configured" });
  const sent = req.headers["x-nova-key"] || "";
  if (!sent || !safeEqual(sent, key)) return res.status(401).json({ message: "Bad key" });
  next();
}

const money = (n) => Math.round(Number(n) || 0);

function fmtOrder(o) {
  return {
    id: String(o._id),
    kind: "order",
    displayId: o.displayId,
    customerName: o.customerName,
    phone: o.phone,
    summary: (o.items || []).map((i) => `${i.qty}x ${i.name}${i.size ? ` (${i.size})` : ""}`).join(", "),
    total: money(o.total),
    status: o.status,
    cancelRequested: !!o.cancelRequested,
    date: o.date,
  };
}

function fmtPreOrder(p) {
  return {
    id: String(p._id),
    kind: "preorder",
    displayId: p.displayId,
    customerName: p.customerName,
    phone: p.phone,
    summary: `${p.qty}x ${p.productName}${p.size ? ` (${p.size})` : ""}`,
    total: money(p.price * p.qty),
    status: p.status,
    cancelRequested: false,
    date: p.date,
  };
}

router.get(
  "/summary",
  limiter,
  requireNovaKey,
  ah(async (req, res) => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const cancelQuery = { cancelRequested: true, status: { $ne: "Cancelled" } };

    const [pendingOrders, cancelRequests, pendingPreOrders, nPendingOrders, nPendingPre, nCancel, nOrders24, nPre24] =
      await Promise.all([
        Order.find({ status: "Pending" }).sort({ date: -1 }).limit(50),
        Order.find(cancelQuery).sort({ date: -1 }).limit(50),
        PreOrder.find({ status: "Pending" }).sort({ date: -1 }).limit(50),
        Order.countDocuments({ status: "Pending" }),
        PreOrder.countDocuments({ status: "Pending" }),
        Order.countDocuments(cancelQuery),
        Order.countDocuments({ date: { $gte: since } }),
        PreOrder.countDocuments({ date: { $gte: since } }),
      ]);

    res.json({
      ok: true,
      now: new Date().toISOString(),
      counts: {
        pendingOrders: nPendingOrders,
        pendingPreOrders: nPendingPre,
        cancelRequests: nCancel,
        orders24h: nOrders24,
        preOrders24h: nPre24,
      },
      pendingOrders: pendingOrders.map(fmtOrder),
      cancelRequests: cancelRequests.map(fmtOrder),
      pendingPreOrders: pendingPreOrders.map(fmtPreOrder),
    });
  }),
);

module.exports = router;
