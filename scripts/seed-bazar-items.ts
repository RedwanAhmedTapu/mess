/** Seeds the Bangladesh bazar catalog (idempotent). Usage: npm run seed:bazar */
import { config } from "dotenv";
import { MongoClient } from "mongodb";
import { BAZAR_CATEGORIES, BAZAR_ITEMS } from "../src/constants/bazar";

config({ path: ".env.local" });
config();

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  const client = await new MongoClient(uri).connect();
  try {
    const db = client.db(process.env.MONGODB_DB_NAME ?? "mess_management");
    let cats = 0;
    let items = 0;
    for (const c of BAZAR_CATEGORIES) {
      const r = await db.collection("bazar_categories").updateOne({ slug: c.slug }, { $setOnInsert: { ...c, active: true, builtin: true } }, { upsert: true });
      cats += r.upsertedCount;
    }
    for (const [slug, list] of Object.entries(BAZAR_ITEMS)) {
      for (const [name, nameBn, unit] of list) {
        const r = await db.collection("bazar_items").updateOne(
          { categorySlug: slug, name },
          { $setOnInsert: { name, nameBn, categorySlug: slug, defaultUnit: unit, active: true, deleted: false, createdAt: new Date() } },
          { upsert: true },
        );
        items += r.upsertedCount;
      }
    }
    console.log(`✔ seeded ${cats} categories, ${items} items`);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error("✘", e instanceof Error ? e.message : e);
  process.exit(1);
});
