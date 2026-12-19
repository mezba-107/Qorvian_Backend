const express = require("express");
const Ticker = require("../models/Ticker");
const { ah } = require("../middleware/errorHandler");
const { requireAdmin } = require("../middleware/auth");
const { cleanStr } = require("../utils/security");

const router = express.Router();

const MAX_ITEMS = 20;
const MAX_LEN = 40;

const publicShape = (t) => ({
  active: t.active,
  items: t.items,
  speed: t.speed,
});

// Public: every storefront page reads this to build the top bar.
router.get(
  "/",
  ah(async (req, res) => {
    const t = await Ticker.getSingleton();
    res.set("Cache-Control", "public, max-age=15");
    res.json(publicShape(t));
  }),
);

router.put(
  "/",
  requireAdmin,
  ah(async (req, res) => {
    const { active, items, speed } = req.body;
    if (!Array.isArray(items)) {
      return res.status(400).json({ message: "Items must be a list" });
    }
    const clean = items
      .map((s) => cleanStr(s, MAX_LEN))
      .filter(Boolean)
      .slice(0, MAX_ITEMS);
    if (active && !clean.length) {
      return res
        .status(400)
        .json({ message: "Add at least one item, or switch the bar off" });
    }
    const t = await Ticker.getSingleton();
    t.active = !!active;
    t.items = clean;
    t.speed = ["slow", "normal", "fast"].includes(speed) ? speed : "normal";
    await t.save();
    res.json(publicShape(t));
  }),
);

module.exports = router;
