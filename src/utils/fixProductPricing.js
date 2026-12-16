const Product = require("../models/Product");
const { normalizePricing } = require("./pricing");

// Runs on startup: repairs existing products whose prices were saved in the
// wrong order (so discount was 0) and fills in the discount % for all of them.
async function fixProductPricing() {
  const products = await Product.find({ oldPrice: { $ne: null } });
  let fixed = 0;
  for (const p of products) {
    const next = normalizePricing({ price: p.price, oldPrice: p.oldPrice });
    if (
      next.price !== p.price ||
      next.oldPrice !== p.oldPrice ||
      next.discount !== p.discount
    ) {
      await Product.updateOne(
        { _id: p._id },
        { price: next.price, oldPrice: next.oldPrice, discount: next.discount },
      );
      fixed++;
    }
  }
  if (fixed) console.log(`Fixed pricing/discount for ${fixed} product(s)`);
}

module.exports = fixProductPricing;
