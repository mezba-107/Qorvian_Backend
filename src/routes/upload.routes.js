const express = require("express");
const rateLimit = require("express-rate-limit");
const { ah } = require("../middleware/errorHandler");
const { requireAnyAuth } = require("../middleware/auth");
const { isCloudinaryConfigured, uploadBuffer } = require("../config/cloudinary");
const { imageUpload, looksLikeImage } = require("../utils/security");

const router = express.Router();

// Real image bytes only, max 10MB, one file per request.
const upload = imageUpload(10);

// Per-account upload budget (staff get more than shoppers).
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: (req) => (req.admin ? 200 : 20),
  keyGenerator: (req) => String((req.admin && req.admin.id) || (req.customer && req.customer.id) || "anon"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many uploads — please try again later" },
});

// Staff may upload to every folder; shoppers only to their own avatar.
const STAFF_FOLDERS = ["products", "hero-slides", "offer-banners", "avatars"];
const CUSTOMER_FOLDERS = ["avatars"];

// Frontend flow: upload the image here first, get back { url }, then send
// that url as the `image`/`avatar` field on the product/slide/banner/
// profile save — so MongoDB documents only ever store a short link.
router.post(
  "/:folder",
  requireAnyAuth,
  uploadLimiter,
  upload.single("image"),
  ah(async (req, res) => {
    const allowedFolders = req.admin ? STAFF_FOLDERS : CUSTOMER_FOLDERS;
    if (!allowedFolders.includes(req.params.folder)) {
      return res.status(403).json({ message: "You can't upload to that folder" });
    }
    if (!req.file) {
      return res.status(400).json({ message: "No image file was sent" });
    }
    if (!looksLikeImage(req.file.buffer)) {
      return res.status(400).json({ message: "Only image files are allowed" });
    }
    if (!isCloudinaryConfigured()) {
      return res.status(500).json({
        message:
          "Cloudinary isn't configured yet — set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in .env",
      });
    }
    const result = await uploadBuffer(req.file.buffer, req.params.folder);
    res
      .status(201)
      .json({ url: result.secure_url, publicId: result.public_id });
  }),
);

module.exports = router;
