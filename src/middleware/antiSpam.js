// Spam guard for the public "write" endpoints (signup, reviews, orders,
// pre-orders). The website sends three extra fields with these requests:
//   _t  = how long the page had been open (ms)  — humans take >1s, scripts don't
//   _hp = value of a hidden trap field          — only bots fill it in
//   _cf = Cloudflare Turnstile token            — only when TURNSTILE_SECRET is set
// A script posting straight to the API without them is rejected.
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function antiSpam(minMs = 1200) {
  return async (req, res, next) => {
    try {
      const b = req.body || {};
      if (typeof b._hp === "string" && b._hp.trim() !== "") {
        return res.status(400).json({ message: "Request blocked" });
      }
      if (typeof b._t !== "number" || !Number.isFinite(b._t) || b._t < minMs) {
        return res.status(400).json({ message: "Please wait a moment and try again" });
      }
      if (process.env.TURNSTILE_SECRET) {
        const token = typeof b._cf === "string" ? b._cf : "";
        if (!token) return res.status(400).json({ message: "Please complete the spam check and try again" });
        const r = await fetch(SITEVERIFY, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: token, remoteip: req.ip || "" }),
        });
        const j = await r.json().catch(() => ({}));
        if (!j.success) return res.status(400).json({ message: "Spam check failed — please try again" });
      }
      delete b._t;
      delete b._hp;
      delete b._cf;
      delete b.qv_website;
      next();
    } catch (e) {
      next(e);
    }
  };
}

module.exports = { antiSpam };
