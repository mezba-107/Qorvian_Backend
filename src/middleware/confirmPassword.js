const rateLimit = require("express-rate-limit");

// Wrong-password guesses on the confirmation prompt are limited per admin.
const confirmLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.admin ? req.admin.id : "anon"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many wrong passwords — try again later" },
});

// Sensitive staff actions (creating/removing admins, changing roles) must
// re-enter the admin's own password, so a hijacked login session alone can't
// create a backdoor account. Use after requireAdmin.
function confirmPassword(skipWhen) {
  return [
    confirmLimiter,
    async (req, res, next) => {
      try {
        if (skipWhen && skipWhen(req)) return next();
        const pw = req.body && req.body.confirmPassword;
        if (typeof pw !== "string" || !pw || !(await req.admin.comparePassword(pw))) {
          return res.status(403).json({ message: "Please enter your password to confirm this action" });
        }
        next();
      } catch (e) {
        next(e);
      }
    },
  ];
}
module.exports = { confirmPassword };
