const mongoose = require("mongoose");

// The slim scrolling bar at the very top of every storefront page
// ("HEADPHONES ✕ SMART WATCHES ✕ ..."). Only one document of this
// collection is ever used — enforced via the fixed `key` value below.
const DEFAULT_ITEMS = [
  "Headphones",
  "Smart Watches",
  "Power Banks",
  "Gaming Gear",
  "Chargers",
  "Speakers",
];

const tickerSchema = new mongoose.Schema(
  {
    key: { type: String, default: "singleton", unique: true },
    active: { type: Boolean, default: true },
    items: { type: [String], default: () => [...DEFAULT_ITEMS] },
    speed: { type: String, enum: ["slow", "normal", "fast"], default: "normal" },
  },
  { toJSON: { virtuals: true } },
);

tickerSchema.statics.getSingleton = async function () {
  let doc = await this.findOne({ key: "singleton" });
  if (!doc) doc = await this.create({ key: "singleton" });
  return doc;
};

module.exports = mongoose.model("Ticker", tickerSchema);
