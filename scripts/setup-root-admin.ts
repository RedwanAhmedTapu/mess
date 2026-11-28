/**
 * One-time bootstrap: creates indexes + the settings singleton and verifies ROOT_ADMIN_UID.
 * Usage:  npm run setup:root
 * The Root Admin is identified at runtime ONLY by the ROOT_ADMIN_UID env var; nothing here grants roles.
 */
import { config } from "dotenv";
import { MongoClient } from "mongodb";
import { ensureIndexes } from "../src/models/indexes";

config({ path: ".env.local" });
config();

async function main() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME ?? "mess_management";
  const rootUid = process.env.ROOT_ADMIN_UID;
  if (!uri) throw new Error("MONGODB_URI is not set");
  if (!rootUid) throw new Error("ROOT_ADMIN_UID is not set (copy the UID from Firebase Console > Authentication)");

  const client = await new MongoClient(uri).connect();
  try {
    const db = client.db(dbName);
    await ensureIndexes(db);
    console.log("✔ indexes ensured");

    const settings = db.collection<{ _id: string }>("mess_settings");
    const r = await settings.updateOne(
      { _id: "main" },
      {
        $setOnInsert: {
          messName: "My Mess",
          currency: process.env.DEFAULT_CURRENCY ?? "BDT",
          timezone: process.env.APP_TIMEZONE ?? "Asia/Dhaka",
          dateFormat: "dd MMM yyyy",
          language: "en",
          contact: {},
          defaultMeal: { breakfast: true, lunch: true, dinner: true },
          points: { breakfast: 50, lunch: 100, dinner: 100 },
          cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
          lowBalanceThresholdPoisha: 50000,
          notifications: { email: true, payment: true, bazar: true, mealOverride: true, lowBalance: true },
          managerUid: null,
          storageLimitMB: Number(process.env.STORAGE_LIMIT_MB ?? 512),
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
    console.log(r.upsertedCount ? "✔ settings created" : "✔ settings already exist");
    console.log(`✔ Root Admin UID configured: ${rootUid.slice(0, 4)}… (sign in with that account to get Root access)`);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error("✘", e instanceof Error ? e.message : e);
  process.exit(1);
});
