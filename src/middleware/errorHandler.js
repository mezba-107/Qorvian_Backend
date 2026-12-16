// Catches anything thrown/rejected inside async route handlers (wrapped
// with the `ah` helper below) plus Mongoose validation/cast errors, and
// turns them into a consistent { message } JSON response instead of an
// HTML stack trace or a hung request.
function errorHandler(err, req, res, next) {
  console.error(err);

  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0] || "field";
    return res.status(409).json({ message: `That ${field} is already in use` });
  }
  if (err.name === "ValidationError") {
    const message = Object.values(err.errors)
      .map((e) => e.message)
      .join(", ");
    return res.status(400).json({ message });
  }
  if (err.name === "CastError") {
    return res.status(400).json({ message: "Invalid id" });
  }
  if (err.name === "MulterError") {
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Image is too large (max 10MB)"
        : err.message;
    return res.status(400).json({ message });
  }
  if (err.message === "Only image files are allowed") {
    return res.status(400).json({ message: err.message });
  }
  // Cloudinary problems (slow network, bad file, wrong keys) — show a real
  // reason instead of the generic "Something went wrong on our end".
  if (err.name === "TimeoutError" || err.http_code === 499) {
    return res
      .status(504)
      .json({
        message:
          "Image upload timed out — please try again (use a smaller image)",
      });
  }
  if (err.http_code && err.http_code >= 400 && err.http_code < 500) {
    return res
      .status(400)
      .json({ message: `Image upload failed: ${err.message}` });
  }

  // Only 4xx messages (bad JSON, too large, ...) are safe to show; anything
  // else is logged above and hidden from the client.
  const status = err.status && err.status < 500 ? err.status : 500;
  res.status(status).json({
    message: status < 500 ? err.message : "Something went wrong on our end",
  });
}

// Wrap an async route handler so thrown errors/rejected promises reach
// errorHandler instead of crashing the process.
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);

module.exports = { errorHandler, ah };
