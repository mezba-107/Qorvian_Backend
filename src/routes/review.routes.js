const express = require("express");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const Review = require("../models/Review");
const { ah } = require("../middleware/errorHandler");
const { antiSpam } = require("../middleware/antiSpam");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const { cleanStr, isOwnCloudinaryUrl, looksLikeImage, imageUpload } = require("../utils/security");
const { requireAdmin, requireFullAdmin } = require("../middleware/auth");
const {
  isCloudinaryConfigured,
  uploadBuffer,
  deleteImage,
} = require("../config/cloudinary");

const router = express.Router();

// "Write a Review" needs no login, so without a limit a script could
// flood a product with fake/spam reviews. 10 per 15 minutes per IP is
// plenty for a real shopper leaving one review.
const reviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many reviews submitted — please try again later" },
});

// Same memory-storage/size-cap/image-only setup as the main
// /api/uploads/:folder route (see upload.routes.js), but kept separate
// and public: review photos are attached by anonymous shoppers before
// their review even exists, so this can't sit behind requireAnyAuth the
// way product/avatar/etc uploads do. It's still rate-limited with the
// same reviewLimiter used for posting the review itself.
const photoUpload = imageUpload(5);

// Public: upload a photo for the "Write a Review" form. Returns the
// Cloudinary URL to send back as `image` on POST /reviews.
router.post(
  "/upload-image",
  reviewLimiter,
  photoUpload.single("image"),
  ah(async (req, res) => {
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
    const result = await uploadBuffer(req.file.buffer, "reviews");
    res.status(201).json({ url: result.secure_url });
  }),
);

// Public: reviews for a product's details page (?productId=...) or, with
// no query, the admin's full moderation list.
router.get(
  "/",
  ah(async (req, res) => {
    const query = {};
    if (req.query.productId) {
      if (!mongoose.isValidObjectId(req.query.productId)) return res.json([]);
      query.product = req.query.productId;
    }
    const reviews = await Review.find(query).sort({ createdAt: -1 });
    if (req.query.productId) res.set("Cache-Control", "public, max-age=30");
    res.json(reviews);
  }),
);

// Public: "Write a Review" on a product details page.
router.post(
  "/",
  reviewLimiter,
  antiSpam(),
  ah(async (req, res) => {
    const product = String(req.body.product || "");
    const name = cleanStr(req.body.name, 80);
    const title = cleanStr(req.body.title, 120);
    const text = cleanStr(req.body.text, 2000);
    const ratingNum = Math.round(Number(req.body.rating));
    const image = typeof req.body.image === "string" ? req.body.image : "";
    if (!mongoose.isValidObjectId(product) || !name || !text) {
      return res.status(400).json({ message: "Missing required review fields" });
    }
    if (!(ratingNum >= 1 && ratingNum <= 5)) {
      return res.status(400).json({ message: "Rating must be between 1 and 5" });
    }
    if (!isOwnCloudinaryUrl(image, "reviews")) {
      return res.status(400).json({ message: "Invalid image" });
    }
    if (!(await Product.exists({ _id: product }))) {
      return res.status(404).json({ message: "Product not found" });
    }
    const review = await Review.create({
      product,
      name,
      rating: ratingNum,
      title,
      text,
      image: image || "",
    });
    res.status(201).json(review);
  }),
);

router.delete(
  "/:id",
  requireAdmin,
  requireFullAdmin,
  ah(async (req, res) => {
    const review = await Review.findByIdAndDelete(req.params.id);
    if (!review) return res.status(404).json({ message: "Review not found" });
    if (review.image) deleteImage(review.image);
    res.json({ deleted: true });
  }),
);

module.exports = router;
