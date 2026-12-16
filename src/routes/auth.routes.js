const express = require("express");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const Admin = require("../models/Admin");
const Customer = require("../models/Customer");
const { signToken } = require("../utils/jwt");
const { ah } = require("../middleware/errorHandler");
const { antiSpam } = require("../middleware/antiSpam");
const { passwordProblem, EMAIL_RE, PHONE_RE, cleanStr } = require("../utils/security");
const { sendAuth, clearAuthCookies } = require("../utils/cookies");
const totp = require("../utils/totp");
const { verifyToken } = require("../utils/jwt");
const { requireCustomer, requireAdmin } = require("../middleware/auth");

const router = express.Router();

// Basic brute-force protection — deliberately only wired onto the
// login/signup routes below, NOT onto /admin/me or /customer/me. Those
// two "who am I" endpoints run on every single page load (every admin
// page calls /admin/me to confirm a saved token is still good), so
// rate-limiting them made ordinary fast navigation between pages look
// like it was randomly logging admins out once the count crossed 30.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts — please try again in a few minutes" },
});

// Stricter guard on the password attempts themselves: 10 FAILED tries per
// IP + account per 15 minutes (successful logins don't count).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) =>
    `${req.ip}|${String(req.body?.email || req.body?.identifier || "").toLowerCase().slice(0, 120)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many failed attempts — please try again in a few minutes" },
});

// A wrong email must take as long as a wrong password, otherwise response
// time reveals which emails have accounts.
let dummyAccount;
async function burnTime(pw) {
  if (!dummyAccount) {
    dummyAccount = new Admin({
      name: "x",
      email: "x@example.com",
      role: "Mod",
      passwordHash: await Admin.hashPassword(crypto.randomBytes(16).toString("hex")),
    });
  }
  await dummyAccount.comparePassword(String(pw));
}

/* ---------------- Admin auth ---------------- */

router.post(
  "/admin/login",
  authLimiter,
  loginLimiter,
  ah(async (req, res) => {
    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string" || !email || !password)
      return res
        .status(400)
        .json({ message: "Email and password are required" });

    const admin = await Admin.findOne({ email: String(email).toLowerCase() });
    if (!admin) await burnTime(password);
    if (!admin || !(await admin.comparePassword(password))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }
    if (admin.totpEnabled) {
      // Password was right — now they must also prove the authenticator code.
      const challenge = signToken({ id: admin.id, type: "admin-2fa" }, "5m");
      return res.json({ requires2fa: true, challenge, passwordWeak: !!passwordProblem(password) });
    }
    const token = signToken({ id: admin.id, type: "admin" }, process.env.JWT_ADMIN_EXPIRES_IN || "12h");
    sendAuth(res, "admin", token, { admin: admin.toSafeJSON(), passwordWeak: !!passwordProblem(password) });
  }),
);

router.get(
  "/admin/me",
  requireAdmin,
  ah(async (req, res) => {
    res.json({ admin: req.admin.toSafeJSON() });
  }),
);

/* ---------------- Customer auth ---------------- */

router.post(
  "/customer/signup",
  authLimiter,
  antiSpam(),
  ah(async (req, res) => {
    const { password, method } = req.body;
    const firstName = cleanStr(req.body.firstName, 50);
    const lastName = cleanStr(req.body.lastName, 50);
    const email = cleanStr(req.body.email, 120).toLowerCase();
    const phone = cleanStr(req.body.phone, 20);
    const pwProblem = passwordProblem(password);
    if (pwProblem) return res.status(400).json({ message: pwProblem });
    if (method === "email") {
      if (!EMAIL_RE.test(email))
        return res.status(400).json({ message: "Please enter a valid email" });
      // An email that already belongs to staff can never be claimed through
      // public signup (otherwise anyone could register an admin's address).
      const [clash, staffClash] = await Promise.all([
        Customer.findOne({ email }),
        Admin.findOne({ email }),
      ]);
      if (clash || staffClash)
        return res
          .status(409)
          .json({ message: "An account with this email already exists" });
    } else if (method === "phone") {
      if (!PHONE_RE.test(phone))
        return res.status(400).json({ message: "Please enter a valid phone number" });
      const clash = await Customer.findOne({ phone });
      if (clash)
        return res
          .status(409)
          .json({ message: "An account with this phone number already exists" });
    } else {
      return res
        .status(400)
        .json({ message: "method must be 'email' or 'phone'" });
    }

    const name = `${firstName || ""} ${lastName || ""}`.trim() || "Customer";
    const passwordHash = await Customer.hashPassword(password);
    const customer = await Customer.create({
      firstName: firstName || "",
      lastName: lastName || "",
      name,
      ...(method === "email" ? { email: email.toLowerCase() } : { phone }),
      passwordHash,
      method,
    });

    // NOTE: no automatic Admin linking here — staff access only ever comes
    // from an admin promoting a customer (PATCH /customers/:id/role).

    const token = signToken({ id: customer.id, type: "customer" });
    sendAuth(res, "customer", token, { customer: customer.toSafeJSON() }, 201);
  }),
);

router.post(
  "/customer/login",
  authLimiter,
  loginLimiter,
  ah(async (req, res) => {
    const { identifier, password } = req.body;
    if (typeof identifier !== "string" || typeof password !== "string" || !identifier || !password)
      return res
        .status(400)
        .json({ message: "Email/phone and password are required" });

    const needle = String(identifier).trim();
    const customer = await Customer.findOne({
      $or: [{ email: needle.toLowerCase() }, { phone: needle }],
    });
    if (!customer) await burnTime(password);
    if (!customer || !(await customer.comparePassword(password))) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    const token = signToken({ id: customer.id, type: "customer" });
    sendAuth(res, "customer", token, { customer: customer.toSafeJSON(), passwordWeak: !!passwordProblem(password) });
  }),
);

// "Continue with Google". The frontend gets an OAuth access token from
// Google Identity Services (a real user gesture — clicking the button —
// opens Google's own account-chooser popup) and sends only that token
// here. We never trust profile data the client could have made up: we
// take the token BACK to Google ourselves (the same call a real access
// token can only succeed against) and read the verified email/name/
// picture from Google's response. If there's no Customer with that
// email yet, one is created on the spot — a random, never-shown
// password is set so the account still satisfies the normal
// email+password login path too if they ever want it.
router.post(
  "/customer/google",
  authLimiter,
  ah(async (req, res) => {
    const { accessToken } = req.body;
    if (typeof accessToken !== "string" || !accessToken) {
      return res.status(400).json({ message: "Missing Google access token" });
    }

    // Same public Client ID the website uses (auth.js). It isn't a secret; the
    // server just checks Google tokens were issued TO this app.
    const expectedClient =
      process.env.GOOGLE_CLIENT_ID ||
      "791397117744-t8asq7vf0p2v4llh0ljs7vh3m3tbdks3.apps.googleusercontent.com";
    if (!expectedClient) {
      return res
        .status(500)
        .json({ message: "Google sign-in isn't configured on the server" });
    }
    let profile;
    try {
      // The token must have been issued TO OUR app (audience check) — a
      // token minted for some other site's Google login is rejected.
      const tRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
      );
      if (!tRes.ok) throw new Error("bad token");
      const info = await tRes.json();
      if (info.aud !== expectedClient) throw new Error("wrong audience");
      const gRes = await fetch(
        "https://www.googleapis.com/oauth2/v3/userinfo",
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!gRes.ok) throw new Error("bad token");
      profile = await gRes.json();
    } catch (err) {
      return res
        .status(401)
        .json({ message: "Couldn't verify that Google sign-in" });
    }

    if (!profile.email || profile.email_verified !== true) {
      return res
        .status(400)
        .json({ message: "That Google account has no verified email" });
    }
    const email = profile.email.toLowerCase();

    let customer = await Customer.findOne({ email });
    if (!customer) {
      const passwordHash = await Customer.hashPassword(
        crypto.randomBytes(24).toString("hex"),
      );
      customer = await Customer.create({
        firstName: profile.given_name || "",
        lastName: profile.family_name || "",
        name: profile.name || email.split("@")[0],
        email,
        passwordHash,
        hasPassword: false,
        method: "google",
        googleId: profile.sub,
        avatar: profile.picture || "",
      });
      // Same linking as the regular signup route above — if this email
      // already belongs to an Admin/Mod login, treat them as staff.
      const matchingAdmin = await Admin.findOne({ email });
      if (matchingAdmin) {
        customer.linkedAdmin = matchingAdmin.id;
        customer.role =
          matchingAdmin.role === "Super Admin" ? "Admin" : matchingAdmin.role;
        await customer.save();
      }
    } else if (!customer.googleId) {
      // Nobody confirms emails at signup, so whoever registered this address
      // may not own it. Google just proved the real owner does: if the account
      // has a password, wipe it (they can set a new one from their profile)
      // and sign out every old session, so a squatter can't keep access.
      if (customer.hasPassword) {
        customer.passwordHash = await Customer.hashPassword(crypto.randomBytes(24).toString("hex"));
        customer.hasPassword = false;
        customer.passwordChangedAt = new Date();
      }
      // An existing email/phone account signing in with Google for the
      // first time — link it rather than erroring on the duplicate
      // email, and fill in an avatar if they don't already have one.
      customer.googleId = profile.sub;
      if (!customer.avatar && profile.picture)
        customer.avatar = profile.picture;
      await customer.save();
    }

    const token = signToken({ id: customer.id, type: "customer" });
    sendAuth(res, "customer", token, { customer: customer.toSafeJSON() });
  }),
);

router.get(
  "/customer/me",
  requireCustomer,
  ah(async (req, res) => {
    res.json({ customer: req.customer.toSafeJSON() });
  }),
);

/* ---------------- Admin two-step login (second step) ---------------- */
router.post(
  "/admin/login/2fa",
  authLimiter,
  loginLimiter,
  ah(async (req, res) => {
    const { challenge, code } = req.body;
    if (typeof challenge !== "string" || typeof code !== "string") {
      return res.status(400).json({ message: "Code is required" });
    }
    let payload;
    try {
      payload = verifyToken(challenge);
    } catch (e) {
      return res.status(401).json({ message: "Login expired — please sign in again" });
    }
    if (payload.type !== "admin-2fa") return res.status(401).json({ message: "Invalid login step" });
    const admin = await Admin.findById(payload.id);
    if (!admin || !admin.totpEnabled || !admin.totpSecretEnc) {
      return res.status(401).json({ message: "Invalid login step" });
    }
    const secret = totp.decrypt(admin.totpSecretEnc);
    let ok = false;
    const step = totp.verifyTotp(secret, code, admin.totpLastStep || 0);
    if (step) {
      admin.totpLastStep = step; // that code can't be used twice
      ok = true;
    } else {
      const h = totp.sha256(code.trim().toLowerCase());
      if (admin.recoveryHashes.includes(h)) {
        admin.recoveryHashes = admin.recoveryHashes.filter((x) => x !== h); // single use
        ok = true;
      }
    }
    if (!ok) return res.status(401).json({ message: "Wrong code" });
    await admin.save();
    const token = signToken({ id: admin.id, type: "admin" }, process.env.JWT_ADMIN_EXPIRES_IN || "12h");
    sendAuth(res, "admin", token, { admin: admin.toSafeJSON(), recoveryCodesLeft: admin.recoveryHashes.length });
  }),
);

/* ---------------- Log out (clears cookie sessions) ---------------- */
router.post("/logout", (req, res) => {
  clearAuthCookies(res);
  res.json({ ok: true });
});

module.exports = router;
