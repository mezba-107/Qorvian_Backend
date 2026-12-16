const express = require("express");
const Admin = require("../models/Admin");
const Customer = require("../models/Customer");
const { ah } = require("../middleware/errorHandler");
const { requireAdmin, requireFullAdmin } = require("../middleware/auth");
const { deleteImage } = require("../config/cloudinary");
const totp = require("../utils/totp");
const { confirmPassword } = require("../middleware/confirmPassword");
const { passwordProblem, EMAIL_RE, cleanStr, isOwnCloudinaryUrl } = require("../utils/security");

const router = express.Router();

router.get(
  "/",
  requireAdmin,
  ah(async (req, res) => {
    const admins = await Admin.find().sort({ createdAt: 1 });
    res.json(admins.map((a) => a.toSafeJSON()));
  }),
);

// Any logged-in admin/mod can update their own display name — no
// special role required, this only ever touches the caller's own
// record. Mirrors the password/avatar sync above: if this login is
// linked to a Customer account with the same email, keep that name in
// step too.
router.put(
  "/me",
  requireAdmin,
  ah(async (req, res) => {
    const name = cleanStr(req.body.name, 80);
    if (!name) {
      return res.status(400).json({ message: "Name is required" });
    }
    req.admin.name = name;
    await req.admin.save();
    await Customer.findOneAndUpdate({ linkedAdmin: req.admin.id }, { name });
    res.json(req.admin.toSafeJSON());
  }),
);

// Any logged-in admin/mod can change their own password — no special
// role required, this only ever touches the caller's own record.
router.put(
  "/me/password",
  requireAdmin,
  ah(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    if (!(await req.admin.comparePassword(String(currentPassword || "")))) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }
    const pwProblem = passwordProblem(newPassword);
    if (pwProblem) return res.status(400).json({ message: pwProblem });
    const passwordHash = await Admin.hashPassword(newPassword);
    req.admin.passwordHash = passwordHash;
    req.admin.passwordChangedAt = new Date();
    await req.admin.save();
    // If this login started out as (or is linked to) a Customer account
    // with the same email, keep that password in step too — same
    // person, same password, wherever they change it. Mirrors the sync
    // in customer.routes.js PUT /me/password.
    await Customer.findOneAndUpdate({ linkedAdmin: req.admin.id }, { passwordHash, passwordChangedAt: new Date() });
    res.json(req.admin.toSafeJSON());
  }),
);

// Any logged-in admin/mod can set their own profile photo — no special
// role required, this only ever touches the caller's own record.
router.put(
  "/me/avatar",
  requireAdmin,
  ah(async (req, res) => {
    const oldAvatar = req.admin.avatar;
    const newAvatar = typeof req.body.avatar === "string" ? req.body.avatar : "";
    if (newAvatar !== oldAvatar && !isOwnCloudinaryUrl(newAvatar, "avatars")) {
      return res.status(400).json({ message: "Invalid image" });
    }
    req.admin.avatar = newAvatar;
    await req.admin.save();
    // If this Admin/Mod login started out as a customer account, keep
    // that customer record's photo the same too — one person, one
    // profile picture, wherever it's shown.
    await Customer.findOneAndUpdate({ linkedAdmin: req.admin.id }, { avatar: newAvatar });
    if (oldAvatar && oldAvatar !== newAvatar) deleteImage(oldAvatar);
    res.json(req.admin.toSafeJSON());
  }),
);

// Only Admin/Super Admin can add new staff — Mods can't.
router.post(
  "/",
  requireAdmin,
  requireFullAdmin,
  ...confirmPassword(),
  ah(async (req, res) => {
    const { role, password } = req.body;
    const name = cleanStr(req.body.name, 80);
    const email = cleanStr(req.body.email, 120).toLowerCase();
    if (!name || !email || !password) {
      return res.status(400).json({ message: "Name, email and password are required" });
    }
    if (!["Admin", "Mod"].includes(role)) {
      return res.status(400).json({ message: "role must be 'Admin' or 'Mod'" });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ message: "Please enter a valid email" });
    }
    const pwProblem = passwordProblem(password);
    if (pwProblem) return res.status(400).json({ message: pwProblem });
    const passwordHash = await Admin.hashPassword(password);
    const admin = await Admin.create({
      name,
      email: email.toLowerCase(),
      passwordHash,
      role,
    });
    res.status(201).json(admin.toSafeJSON());
  }),
);

// Change an admin's role. Admin/Mod toggles can be done by any Admin or
// Super Admin. Anything that touches "Super Admin" status (promoting
// someone to it, or demoting a Super Admin away from it) can only be
// done by an existing Super Admin — a plain Admin has full power over
// staff otherwise, but not over the Super Admin seat.
router.patch(
  "/:id/role",
  requireAdmin,
  requireFullAdmin,
  ...confirmPassword(),
  ah(async (req, res) => {
    const target = await Admin.findById(req.params.id);
    if (!target) return res.status(404).json({ message: "Admin not found" });

    const { role } = req.body;
    if (!["Admin", "Mod", "Super Admin"].includes(role)) {
      return res.status(400).json({ message: "role must be 'Admin', 'Mod' or 'Super Admin'" });
    }

    const touchesSuperAdmin = target.role === "Super Admin" || role === "Super Admin";
    if (touchesSuperAdmin && req.admin.role !== "Super Admin") {
      return res
        .status(403)
        .json({ message: "Only a Super Admin can grant or change Super Admin status" });
    }

    if (target.role === "Super Admin" && role !== "Super Admin") {
      const superCount = await Admin.countDocuments({ role: "Super Admin" });
      if (superCount <= 1) {
        return res
          .status(400)
          .json({ message: "There must be at least one Super Admin" });
      }
    }

    if (target.role === "Admin" && role === "Mod") {
      const adminCount = await Admin.countDocuments({ role: "Admin" });
      if (adminCount <= 1) {
        return res
          .status(400)
          .json({ message: "There must be at least one Admin" });
      }
    }
    target.role = role;
    await target.save();
    res.json(target.toSafeJSON());
  }),
);

// Removing a Super Admin is only allowed for another Super Admin (a plain
// Admin can't remove the Super Admin seat), and only once a replacement
// Super Admin already exists — so promote someone first via the role
// route above, then the original default account can be deleted.
router.delete(
  "/:id",
  requireAdmin,
  requireFullAdmin,
  ...confirmPassword(),
  ah(async (req, res) => {
    const target = await Admin.findById(req.params.id);
    if (!target) return res.status(404).json({ message: "Admin not found" });
    if (String(target.id) === String(req.admin.id)) {
      return res.status(400).json({ message: "You can't remove your own account" });
    }
    if (target.role === "Super Admin") {
      if (req.admin.role !== "Super Admin") {
        return res
          .status(403)
          .json({ message: "Only a Super Admin can remove a Super Admin" });
      }
      const superCount = await Admin.countDocuments({ role: "Super Admin" });
      if (superCount <= 1) {
        return res
          .status(400)
          .json({ message: "There must be at least one Super Admin" });
      }
    }
    if (target.role === "Admin") {
      const adminCount = await Admin.countDocuments({ role: "Admin" });
      if (adminCount <= 1) {
        return res
          .status(400)
          .json({ message: "There must be at least one Admin" });
      }
    }
    await target.deleteOne();
    res.json({ deleted: true });
  }),
);

/* ---------------- Two-step login (authenticator app) ---------------- */
router.post(
  "/me/2fa/setup",
  requireAdmin,
  ah(async (req, res) => {
    if (req.admin.totpEnabled) return res.status(400).json({ message: "Two-step login is already on" });
    const secret = totp.generateSecret();
    req.admin.totpSecretEnc = totp.encrypt(secret);
    await req.admin.save();
    res.json({ secret, otpauthUrl: totp.otpauthUrl(secret, req.admin.email, process.env.APP_NAME || "Qorvian") });
  }),
);

router.post(
  "/me/2fa/enable",
  requireAdmin,
  ah(async (req, res) => {
    if (req.admin.totpEnabled || !req.admin.totpSecretEnc) {
      return res.status(400).json({ message: "Start the setup first" });
    }
    const step = totp.verifyTotp(totp.decrypt(req.admin.totpSecretEnc), String(req.body.code || ""), 0);
    if (!step) return res.status(400).json({ message: "That code isn't right — check your authenticator app" });
    const codes = totp.newRecoveryCodes(8);
    req.admin.totpEnabled = true;
    req.admin.totpLastStep = step;
    req.admin.recoveryHashes = codes.map((c) => totp.sha256(c));
    await req.admin.save();
    // Shown ONCE — only hashes are stored.
    res.json({ recoveryCodes: codes });
  }),
);

router.post(
  "/me/2fa/disable",
  requireAdmin,
  ah(async (req, res) => {
    if (!req.admin.totpEnabled) return res.status(400).json({ message: "Two-step login is already off" });
    if (!(await req.admin.comparePassword(String(req.body.password || "")))) {
      return res.status(400).json({ message: "Wrong password" });
    }
    const code = String(req.body.code || "");
    const step = totp.verifyTotp(totp.decrypt(req.admin.totpSecretEnc), code, req.admin.totpLastStep || 0);
    const rec = req.admin.recoveryHashes.includes(totp.sha256(code.trim().toLowerCase()));
    if (!step && !rec) return res.status(400).json({ message: "Wrong code" });
    req.admin.totpEnabled = false;
    req.admin.totpSecretEnc = undefined;
    req.admin.totpLastStep = 0;
    req.admin.recoveryHashes = [];
    await req.admin.save();
    res.json({ ok: true });
  }),
);

module.exports = router;
