const express = require("express");
const Category = require("../models/Category");
const Product = require("../models/Product");
const { ah } = require("../middleware/errorHandler");
const { requireAdmin, requireFullAdmin } = require("../middleware/auth");

const router = express.Router();

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Case-insensitive duplicate check ("Watch" and "watch" are the same category).
async function nameTaken(name, exceptId) {
  const query = { name: new RegExp(`^${escapeRegex(name)}$`, "i") };
  if (exceptId) query._id = { $ne: exceptId };
  return !!(await Category.exists(query));
}

// Public: the storefront builds its filter chips from this list.
router.get(
  "/",
  ah(async (req, res) => {
    const categories = await Category.find().sort({ sortOrder: 1, createdAt: 1 });
    res.set("Cache-Control", "public, max-age=15");
    res.json(categories);
  }),
);

// Admin: create (from the Categories page or inline from the product form).
router.post(
  "/",
  requireAdmin,
  ah(async (req, res) => {
    const name = String(req.body.name || "").trim().slice(0, 60);
    if (!name) return res.status(400).json({ message: "Category name is required" });
    if (name.length > 40)
      return res.status(400).json({ message: "Category name is too long (max 40)" });
    if (await nameTaken(name))
      return res.status(409).json({ message: "That category already exists" });
    const last = await Category.findOne().sort({ sortOrder: -1 });
    const category = await Category.create({
      name,
      sortOrder: last ? last.sortOrder + 1 : 0,
    });
    res.status(201).json(category);
  }),
);

// Admin: rename — products using the old name follow along.
router.put(
  "/:id",
  requireAdmin,
  ah(async (req, res) => {
    const category = await Category.findById(req.params.id);
    if (!category) return res.status(404).json({ message: "Category not found" });
    const name = String(req.body.name || "").trim().slice(0, 60);
    if (!name) return res.status(400).json({ message: "Category name is required" });
    if (name.length > 40)
      return res.status(400).json({ message: "Category name is too long (max 40)" });
    if (await nameTaken(name, category._id))
      return res.status(409).json({ message: "That category already exists" });
    const oldName = category.name;
    category.name = name;
    await category.save();
    if (oldName !== name) {
      await Product.updateMany({ category: oldName }, { category: name });
      await Product.updateMany(
        { categories: oldName },
        { $set: { "categories.$[c]": name } },
        { arrayFilters: [{ c: oldName }] },
      );
    }
    res.json(category);
  }),
);

// Admin: delete — its products stay in the store, just uncategorised.
router.delete(
  "/:id",
  requireAdmin,
  requireFullAdmin,
  ah(async (req, res) => {
    const category = await Category.findByIdAndDelete(req.params.id);
    if (!category) return res.status(404).json({ message: "Category not found" });
    // Remove it from every product's list, then repoint the primary
    // `category` at whatever is left (or "" if nothing is).
    await Product.updateMany(
      { categories: category.name },
      { $pull: { categories: category.name } },
    );
    await Product.updateMany({ category: category.name }, [
      { $set: { category: { $ifNull: [{ $arrayElemAt: ["$categories", 0] }, ""] } } },
    ]);
    res.json({ deleted: true });
  }),
);

module.exports = router;
