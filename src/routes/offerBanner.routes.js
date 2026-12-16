const express = require("express");
const OfferBanner = require("../models/OfferBanner");
const { ah } = require("../middleware/errorHandler");
const { requireAdmin, requireFullAdmin, optionalAdmin } = require("../middleware/auth");
const { pickFields } = require("../utils/security");

// Only http(s) or same-site links — never javascript:/data: URLs.
const linkOk = (l) => l === undefined || l === null || l === "" || /^(https?:\/\/|\/(?!\/))/.test(String(l));
const { deleteImage } = require("../config/cloudinary");

const router = express.Router();

// Public: only active banners (the homepage popup), unless an admin is
// asking (?all=1) for the full moderation list.
router.get(
  "/",
  optionalAdmin,
  ah(async (req, res) => {
    const showAll = req.query.all === "1" && Boolean(req.admin);
    const query = showAll ? {} : { active: true };
    const banners = await OfferBanner.find(query).sort({ createdAt: -1 });
    if (!showAll) res.set("Cache-Control", "public, max-age=30");
    res.json(banners);
  }),
);

router.post(
  "/",
  requireAdmin,
  ah(async (req, res) => {
    if (!linkOk(req.body.link)) return res.status(400).json({ message: "Link must start with http://, https:// or /" });
    const banner = await OfferBanner.create(pickFields(OfferBanner, req.body));
    res.status(201).json(banner);
  }),
);

router.put(
  "/:id",
  requireAdmin,
  ah(async (req, res) => {
    const before = await OfferBanner.findById(req.params.id);
    if (!before) return res.status(404).json({ message: "Banner not found" });
    if (!linkOk(req.body.link)) return res.status(400).json({ message: "Link must start with http://, https:// or /" });
    const banner = await OfferBanner.findByIdAndUpdate(req.params.id, pickFields(OfferBanner, req.body), {
      new: true,
      runValidators: true,
    });
    if (!banner) return res.status(404).json({ message: "Banner not found" });
    if (
      req.body.image !== undefined &&
      before.image &&
      before.image !== banner.image
    ) {
      deleteImage(before.image);
    }
    if (
      req.body.mobileImage !== undefined &&
      before.mobileImage &&
      before.mobileImage !== banner.mobileImage
    ) {
      deleteImage(before.mobileImage);
    }
    res.json(banner);
  }),
);

router.delete(
  "/:id",
  requireAdmin,
  requireFullAdmin,
  ah(async (req, res) => {
    const banner = await OfferBanner.findByIdAndDelete(req.params.id);
    if (!banner) return res.status(404).json({ message: "Banner not found" });
    deleteImage(banner.image);
    deleteImage(banner.mobileImage);
    res.json({ deleted: true });
  }),
);

module.exports = router;
