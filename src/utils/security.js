// Shared security helpers: input sanitising, field whitelisting, password
// policy, Cloudinary URL ownership checks and safe image uploads.
const multer = require("multer");

/* Strip Mongo operator keys ($ne, $gt, ...) from every request input, and
   drop query-string values that aren't plain strings (?brand[$ne]=x). */
function stripOperators(obj) {
  if (!obj || typeof obj !== "object") return;
  for (const k of Object.keys(obj)) {
    if (k.startsWith("$") || k === "__proto__" || k === "constructor" || k === "prototype") {
      delete obj[k];
      continue;
    }
    stripOperators(obj[k]);
  }
}
function sanitizeInput(req, res, next) {
  stripOperators(req.body);
  stripOperators(req.params);
  if (req.query) {
    for (const k of Object.keys(req.query)) {
      if (typeof req.query[k] !== "string") delete req.query[k];
    }
  }
  next();
}

/* Only copy fields that exist in the model's schema (blocks _id, createdAt,
   counters, and anything in `exclude`) so request bodies can't set
   fields they shouldn't. */
function pickFields(Model, body, exclude = []) {
  const blocked = new Set(["_id", "__v", "id", "createdAt", "updatedAt", ...exclude]);
  const allowed = new Set(
    Object.keys(Model.schema.paths)
      .map((p) => p.split(".")[0])
      .filter((p) => !blocked.has(p)),
  );
  const out = {};
  for (const k of Object.keys(body || {})) if (allowed.has(k)) out[k] = body[k];
  return out;
}

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cleanStr = (v, max) => String(v ?? "").trim().slice(0, max);
const PHONE_RE = /^[0-9+\-\s]{6,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/* 8-128 chars, at least one letter and one number. (bcrypt only reads the
   first 72 bytes, so a 128 cap is plenty.) */
function passwordProblem(pw) {
  if (typeof pw !== "string") return "Password is required";
  if (pw.length < 8) return "Password must be at least 8 characters";
  if (pw.length > 128) return "Password is too long";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw))
    return "Password must include at least one letter and one number";
  return null;
}

/* Is this one of OUR Cloudinary images in the given folder
   (e.g. "avatars", "reviews")? "" counts as valid (= no image). */
function isOwnCloudinaryUrl(url, folder) {
  if (url === "" || url === undefined || url === null) return true;
  if (typeof url !== "string" || url.length > 600) return false;
  let u;
  try {
    u = new URL(url);
  } catch (e) {
    return false;
  }
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com" || !cloud) return false;
  const prefix = `/${cloud}/image/upload/`;
  if (!u.pathname.startsWith(prefix)) return false;
  const rest = u.pathname.slice(prefix.length).replace(/^v\d+\//, "");
  return rest.startsWith(`qorvian/${folder}/`);
}

/* Real image bytes only (JPEG, PNG, GIF, WEBP, AVIF) — never trust the
   client-sent mimetype alone, and no SVG (can carry scripts). */
function looksLikeImage(buf) {
  if (!buf || buf.length < 12) return false;
  const hex = buf.subarray(0, 12).toString("hex");
  if (hex.startsWith("ffd8ff")) return true; // jpeg
  if (hex.startsWith("89504e470d0a1a0a")) return true; // png
  if (hex.startsWith("47494638")) return true; // gif
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return true;
  if (buf.subarray(4, 8).toString() === "ftyp" && /avif|avis/.test(buf.subarray(8, 12).toString())) return true;
  return false;
}
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];
function imageUpload(maxMB) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMB * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) =>
      ALLOWED_MIME.includes(file.mimetype) ? cb(null, true) : cb(new Error("Only image files are allowed")),
  });
}

module.exports = {
  sanitizeInput,
  pickFields,
  escapeRegex,
  cleanStr,
  PHONE_RE,
  EMAIL_RE,
  passwordProblem,
  isOwnCloudinaryUrl,
  looksLikeImage,
  imageUpload,
};
