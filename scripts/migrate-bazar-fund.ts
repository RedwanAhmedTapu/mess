/**
 * One-off migration: marks legacy fund_transactions rows with type "bazar" or sourceType "bazar"
 * as { legacy: true } so they stay excluded from the non-bazar Mess Fund without deleting any records.
 *
 * Usage:
 *   npx tsx scripts/migrate-bazar-fund.ts          # dry-run (default)
 *   npx tsx scripts/migrate-bazar-fund.ts --apply  # apply changes
 */
import { config } from "dotenv";
import { MongoClient, type Filter } from "mongodb";
import type { FundTxDoc } from "../src/models/types";

config({ path: ".env.local" });
config();

const LEGACY_MATCH: Filter<FundTxDoc> = {
  $or: [{ type: "bazar" }, { sourceType: "bazar" }],
  legacy: { $ne: true },
};

async function main() {
  const apply = process.argv.includes("--apply");
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME ?? "mess_management";
  if (!uri) throw new Error("MONGODB_URI is not set");

  const client = await new MongoClient(uri).connect();
  try {
    const db = client.db(dbName);
    const col = db.collection<FundTxDoc>("fund_transactions");
    const pending = await col.find(LEGACY_MATCH).sort({ date: 1 }).toArray();
    const alreadyLegacy = await col.countDocuments({ $or: [{ type: "bazar" }, { sourceType: "bazar" }], legacy: true });

    console.log(`Found ${pending.length} legacy bazar row(s) to mark (${alreadyLegacy} already marked).`);
    for (const r of pending.slice(0, 10)) {
      console.log(`  - ${r.date} | ${r.type} | ${r.amountPoisha} poisha | ${r.description}`);
    }
    if (pending.length > 10) console.log(`  … and ${pending.length - 10} more`);

    if (!apply) {
      console.log("Dry-run only. Re-run with --apply to mark these rows as legacy.");
      return;
    }

    if (pending.length === 0) {
      console.log("Nothing to update.");
      return;
    }

    const res = await col.updateMany(LEGACY_MATCH, {
      $set: {
        legacy: true,
        legacyReason: "Bazar moved to Meal Pool",
        legacyAt: new Date(),
      },
    });
    console.log(`✔ Marked ${res.modifiedCount} legacy bazar row(s) (no rows deleted).`);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error("✘", e instanceof Error ? e.message : e);
  process.exit(1);
});
