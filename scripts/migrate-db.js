/* One-time helper: copy your old "gadget_hub" database into the new "qorvian"
   database on the same Atlas cluster, so existing orders, customers, products,
   reviews, etc. carry over after the rename.

   Usage (from /backend, with MONGODB_URI in .env already pointing at /qorvian):
     npm run migrate-db                 copy collections that are empty/missing in qorvian
     npm run migrate-db -- --replace    wipe each target collection first, then copy

   The old gadget_hub database is never modified or deleted. */
require("dotenv").config();
const { mongo } = require("mongoose");
const { MongoClient } = mongo; // driver bundled with mongoose, no extra install

const OLD_DB = process.env.OLD_DB_NAME || "gadget_hub";
const NEW_DB = process.env.NEW_DB_NAME || "qorvian";
const replace = process.argv.includes("--replace");

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set in .env");
    process.exit(1);
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const from = client.db(OLD_DB);
  const to = client.db(NEW_DB);

  const cols = (await from.listCollections().toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."));
  if (!cols.length) {
    console.log(`No collections found in "${OLD_DB}" — nothing to copy.`);
  }

  for (const name of cols) {
    const docs = await from.collection(name).find({}).toArray();
    const target = to.collection(name);
    const existing = await target.countDocuments();
    if (existing > 0 && !replace) {
      console.log(`- ${name}: skipped (qorvian already has ${existing}; use --replace to overwrite)`);
      continue;
    }
    if (existing > 0 && replace) await target.deleteMany({});
    if (docs.length) await target.insertMany(docs, { ordered: false });
    console.log(`- ${name}: copied ${docs.length}`);
  }

  await client.close();
  console.log("Done. Restart the backend.");
})().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
