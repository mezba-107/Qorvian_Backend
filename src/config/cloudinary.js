const cloudinary = require("cloudinary").v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

function isCloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET,
  );
}

// Uploads a buffer (from multer memory storage) straight to Cloudinary —
// no temp file ever touches disk, and nothing but the resulting URL ever
// touches MongoDB. The browser already shrinks/compresses the image before
// sending it (see compressImage in data.js), so Cloudinary does NO extra
// processing at upload time — that processing was what made uploads slow
// (and it capped hero banners at 1600px, making them blurry).
function uploadBuffer(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `qorvian/${folder}`,
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp", "gif", "avif"],
        timeout: 120000, // fail with a clear error instead of hanging forever
      },
      (err, result) => (err ? reject(err) : resolve(result)),
    );
    stream.end(buffer);
  });
}

// Every image URL we hand out looks like:
//   https://res.cloudinary.com/<cloud>/image/upload/v169.../gadget/products/abc123.jpg
// To delete it later we only have that URL stored on the document (not a
// separate public_id column), so we recover the public_id — everything
// between "/upload/<version>/" and the file extension — from the URL
// itself. Returns null for anything that isn't one of our Cloudinary URLs
// (e.g. empty string, or a leftover local/demo image path), so callers
// can safely skip those instead of erroring out.
function extractPublicId(url) {
  if (!url || typeof url !== "string") return null;
  let u;
  try {
    u = new URL(url);
  } catch (e) {
    return null;
  }
  // Only ever touch assets in OUR cloud and OUR folders — a URL someone
  // typed into an avatar/review field must never delete anything else.
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  if (u.hostname !== "res.cloudinary.com" || !cloud) return null;
  if (!u.pathname.startsWith(`/${cloud}/image/upload/`)) return null;
  const match = u.pathname.match(/\/upload\/(?:v\d+\/)?(.+)\.[a-zA-Z0-9]+$/);
  const id = match ? match[1] : null;
  return id && /^(qorvian|gadget)\//.test(id) && !id.includes("..") ? id : null;
}

// Best-effort delete — logs and swallows errors instead of throwing, so a
// Cloudinary hiccup (or an already-deleted/foreign image) never blocks the
// actual product/order/account operation the user asked for.
async function deleteImage(url) {
  const publicId = extractPublicId(url);
  if (!publicId || !isCloudinaryConfigured()) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (err) {
    console.error(`Cloudinary: couldn't delete ${publicId}:`, err.message);
  }
}

// Convenience for deleting several URLs at once (e.g. a product's main
// image + its whole gallery) without one failure stopping the rest.
async function deleteImages(urls) {
  await Promise.all((urls || []).filter(Boolean).map(deleteImage));
}

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  uploadBuffer,
  extractPublicId,
  deleteImage,
  deleteImages,
};
