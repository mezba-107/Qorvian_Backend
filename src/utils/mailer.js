// Sends email through Resend (https://resend.com). Needs RESEND_API_KEY,
// EMAIL_FROM and FRONTEND_URL in .env — without them email features simply
// stay switched off (nothing breaks).
const enabled = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.FRONTEND_URL);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function sendMail({ to, subject, html, text }) {
  if (!enabled()) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
    });
    if (!r.ok) console.error("Email send failed:", r.status);
    return r.ok;
  } catch (e) {
    console.error("Email send error:", e.message);
    return false;
  }
}

async function sendVerificationEmail(to, name, token) {
  const app = process.env.APP_NAME || "Qorvian";
  const link = `${process.env.FRONTEND_URL.replace(/\/$/, "")}/verify-email.html?token=${token}`;
  return sendMail({
    to,
    subject: `Verify your email for ${app}`,
    text: `Hi ${name || ""},\n\nConfirm your email: ${link}\n\nThis link works for 24 hours. If you didn't sign up, ignore this email.`,
    html: `<p>Hi ${esc(name || "")},</p><p><a href="${link}">Confirm your email address</a></p><p>This link works for 24 hours. If you didn't sign up for ${esc(app)}, you can ignore this email.</p>`,
  });
}

module.exports = { enabled, sendMail, sendVerificationEmail };
