require("dotenv").config();
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Admin = require("../models/Admin");
const Product = require("../models/Product");
const HeroSlide = require("../models/HeroSlide");
const Category = require("../models/Category");

function svg(inner, w, h, bg) {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${inner}</svg>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(s);
}
const SHAPES = {
  phone: (c) => `<rect x="230" y="50" width="140" height="290" rx="26" fill="${c}"/><rect x="240" y="62" width="120" height="266" rx="18" fill="#1c1c1c"/>`,
  buds: (c) => `<rect x="210" y="110" width="70" height="150" rx="35" fill="${c}"/><rect x="320" y="110" width="70" height="150" rx="35" fill="${c}"/><rect x="190" y="270" width="220" height="60" rx="30" fill="#1c1c1c"/>`,
  watch: (c) => `<rect x="250" y="40" width="100" height="70" fill="#1c1c1c"/><rect x="250" y="290" width="100" height="70" fill="#1c1c1c"/><rect x="220" y="100" width="160" height="200" rx="40" fill="${c}"/><rect x="234" y="114" width="132" height="172" rx="30" fill="#0a0a0a"/>`,
  bank: (c) => `<rect x="200" y="90" width="200" height="220" rx="28" fill="${c}"/><rect x="230" y="130" width="140" height="14" rx="7" fill="#0a0a0a"/>`,
  speaker: (c) => `<rect x="220" y="80" width="160" height="240" rx="50" fill="${c}"/><circle cx="300" cy="170" r="42" fill="#1c1c1c"/><circle cx="300" cy="260" r="22" fill="#1c1c1c"/>`,
  charger: (c) => `<rect x="230" y="80" width="140" height="150" rx="22" fill="${c}"/><rect x="262" y="230" width="14" height="46" fill="#555"/><rect x="324" y="230" width="14" height="46" fill="#555"/>`,
};
const img = (kind, c) => svg(SHAPES[kind](c), 600, 400, "#f4f4f4");
const FEATS = ["Original, sealed box", "Official warranty", "Fast delivery all over Bangladesh", "7-day easy return"];
const DESC = "Premium quality gadget with official warranty and fast delivery.";
const mk = (category, name, brand, price, oldPrice, discount, tone, tag, kind, sizes, stockEach) => ({
  name, brand, category, price, oldPrice: oldPrice || null, discount, tone, tag, image: img(kind, tone), description: DESC, features: FEATS,
  sizes, defaultSize: sizes[0], stock: Object.fromEntries(sizes.map((s, i) => [s, stockEach + i * 3])),
});
const PRODUCTS_SEED = [
  mk("Smartphones", "Nova X Pro Smartphone", "Nova", 32900, 38900, 15, "#ff523b", "Best Seller", "phone", [128, 256], 5),
  mk("Earbuds", "Pulse Buds ANC", "Pulse", 4200, 5600, 25, "#e8e8e8", "New Arrival", "buds", [1], 8),
  mk("Smart Watches", "Volt Watch S2", "Volt", 6900, 8100, 15, "#ff7a66", "Trending", "watch", [1], 6),
  mk("Power Banks", "Apex PowerBank 20K", "Apex", 2800, 3300, 15, "#444444", "Best Seller", "bank", [1], 10),
  mk("Speakers", "Nova Speaker Mini", "Nova", 3500, 4400, 20, "#ff523b", "New Arrival", "speaker", [1], 7),
  mk("Chargers", "Apex 65W GaN Charger", "Apex", 2400, null, 0, "#222222", "", "charger", [1], 12),
];
const DEFAULT_CATEGORIES = [
  { name: "Smartphones", match: /phone/i },
  { name: "Earbuds", match: /bud|airpod|earphone|headphone/i },
  { name: "Smart Watches", match: /watch/i },
  { name: "Power Banks", match: /power ?bank/i },
  { name: "Speakers", match: /speaker/i },
  { name: "Chargers", match: /charger/i },
];
const heroImg = () => svg(`<circle cx="1280" cy="385" r="280" fill="#ff523b"/><circle cx="1472" cy="140" r="77" fill="#ff7a66"/>`, 1600, 700, "#0a0a0a");

async function ensureSeed() {
  const adminCount = await Admin.countDocuments();
  if (adminCount === 0) {
    const email = (process.env.SEED_ADMIN_EMAIL || "admin@gadget.com").toLowerCase();
    const password = process.env.SEED_ADMIN_PASSWORD || "admin123";
    const passwordHash = await Admin.hashPassword(password);
    await Admin.create({
      name: "Super Admin",
      email,
      passwordHash,
      role: "Super Admin",
    });
    console.log(`Seeded Super Admin: ${email}`);
  }

  // Categories power the collection-page filter. On a fresh DB (or an older
  // DB from before categories existed) create the defaults once, and tag any
  // untagged product whose name clearly fits one. The admin can rename,
  // delete or add categories freely afterwards — this never runs again
  // once at least one category exists.
  if ((await Category.countDocuments()) === 0) {
    await Category.insertMany(
      DEFAULT_CATEGORIES.map((c, i) => ({ name: c.name, sortOrder: i })),
    );
    const untagged = await Product.find({
      $or: [{ category: "" }, { category: { $exists: false } }],
    });
    for (const p of untagged) {
      const hit = DEFAULT_CATEGORIES.find((c) => c.match.test(p.name));
      if (hit)
        await Product.updateOne(
          { _id: p._id },
          { category: hit.name, categories: [hit.name] },
        );
    }
    console.log("Seeded default categories");
  }

  // Older products only have the single `category` field — copy it into the
  // new `categories` list. Safe to run on every start (only touches products
  // that don't have the list yet).
  await Product.updateMany(
    { category: { $nin: ["", null] }, categories: { $exists: false } },
    [{ $set: { categories: ["$category"] } }],
  );

  const productCount = await Product.countDocuments();
  if (productCount === 0) {
    await Product.insertMany(PRODUCTS_SEED);
    console.log(`Seeded ${PRODUCTS_SEED.length} starter products`);
  }

  const heroCount = await HeroSlide.countDocuments();
  if (heroCount === 0) {
    await HeroSlide.insertMany([0, 1, 2].map((i) => ({ image: heroImg(), mobileImage: "", sortOrder: i })));
    console.log("Seeded starter hero slides");
  }
}

module.exports = ensureSeed;

// Allows `npm run seed` to run this file directly, outside of server.js.
if (require.main === module) {
  connectDB()
    .then(ensureSeed)
    .then(() => {
      console.log("Seeding complete");
      return mongoose.disconnect();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
