const crypto = require("crypto");
const mailer = require("./mailer");

// Creates a fresh 24h verification link for the customer and emails it.
// Does nothing (returns false) when email isn't configured.
async function issueEmailVerification(customer) {
  if (!mailer.enabled() || !customer.email || customer.emailVerified === true) return false;
  const token = crypto.randomBytes(32).toString("hex");
  customer.emailVerified = false;
  customer.emailVerifyHash = crypto.createHash("sha256").update(token).digest("hex");
  customer.emailVerifyExpires = new Date(Date.now() + 24 * 3600 * 1000);
  await customer.save();
  return mailer.sendVerificationEmail(customer.email, customer.firstName || customer.name, token);
}
module.exports = { issueEmailVerification };
