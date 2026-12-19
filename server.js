require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");

const connectDB = require("./src/config/db");
const ensureSeed = require("./src/utils/seed");
const backfillSequentialIds = require("./src/utils/backfillSequentialIds");
const fixProductPricing = require("./src/utils/fixProductPricing");
const { errorHandler } = require("./src/middleware/errorHandler");
const { sanitizeInput } = require("./src/utils/security");

const authRoutes = require("./src/routes/auth.routes");
const productRoutes = require("./src/routes/product.routes");
const categoryRoutes = require("./src/routes/category.routes");
const orderRoutes = require("./src/routes/order.routes");
const preOrderRoutes = require("./src/routes/preorder.routes");
const adminRoutes = require("./src/routes/admin.routes");
const customerRoutes = require("./src/routes/customer.routes");
const reviewRoutes = require("./src/routes/review.routes");
const heroRoutes = require("./src/routes/hero.routes");
const offerBannerRoutes = require("./src/routes/offerBanner.routes");
const couponRoutes = require("./src/routes/coupon.routes");
const offerTimerRoutes = require("./src/routes/offerTimer.routes");
const tickerRoutes = require("./src/routes/ticker.routes");
const statsRoutes = require("./src/routes/stats.routes");
const uploadRoutes = require("./src/routes/upload.routes");
const novaRoutes = require("./src/routes/nova.routes");

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error(
    "JWT_SECRET is missing or too short (use 32+ random characters). Refusing to start.",
  );
  process.exit(1);
}

const app = express();
// Behind Render/Heroku/etc. the real client IP comes from the proxy header;
// without this every visitor shares one IP and rate limits misfire.
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
  // Force HTTPS: anything that reached us over plain http is sent to https.
  app.use((req, res, next) => {
    const proto = req.headers["x-forwarded-proto"];
    if (proto && proto !== "https")
      return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
    next();
  });
}

// Performance/security basics — cheap to add, meaningful for a live store:
// gzip every response, set sane security headers, and disable Express's
// "X-Powered-By" fingerprint.
app.disable("x-powered-by");
app.use(
  helmet({
    // Tell browsers to use HTTPS only for the next year.
    hsts: { maxAge: 31536000, includeSubDomains: true },
    // This API only ever returns JSON (no HTML), and is meant to be
    // called cross-origin from the storefront/admin — helmet's HTML-page
    // defaults (CSP, COEP/CORP) would just add unnecessary restrictions.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(compression());

// Images now go straight to Cloudinary via multipart upload (see
// upload.routes.js), so request bodies are just text/numbers — a small
// JSON limit is plenty and keeps the server from being tied up parsing
// huge payloads.
app.use(express.json({ limit: "100kb" }));
app.use(sanitizeInput);
app.use(
  cors({
    origin: (process.env.CORS_ORIGIN || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    credentials: process.env.COOKIE_AUTH === "true",
  }),
);

app.get("/api/health", (req, res) => res.json({ ok: true }));

app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/preorders", preOrderRoutes);
app.use("/api/admins", adminRoutes);
app.use("/api/customers", customerRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/hero-slides", heroRoutes);
app.use("/api/offer-banners", offerBannerRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/offer-timer", offerTimerRoutes);
app.use("/api/ticker", tickerRoutes);
app.use("/api/stats", statsRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/nova", novaRoutes);

app.use((req, res) => res.status(404).json({ message: "Not found" }));
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

connectDB()
  .then(ensureSeed)
  .then(backfillSequentialIds)
  .then(fixProductPricing)
  .then(() => {
    app.listen(PORT, () => console.log(`QORVIAN API running on port ${PORT}`));
  })
  .catch((err) => {
    console.error("Startup failed:", err);
    process.exit(1);
  });
