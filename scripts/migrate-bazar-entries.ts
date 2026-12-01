/**
 * One-off idempotent migration: converts legacy approved `bazar_lists`
 * into approved `bazar_entries` with `clientRequestId: "legacy:<listId>"`.
 * Keeps all legacy collections untouched.
 *
 * Usage:
 *   npx tsx scripts/migrate-bazar-entries.ts          # dry-run (default)
 *   npx tsx scripts/migrate-bazar-entries.ts --apply  # apply changes
 */
import { config } from "dotenv";
import { MongoClient } from "mongodb";
import type { BazarEntryDoc, BazarEntryItem, BazarListDoc, BazarPurchaseDoc } from "../src/models/types";

config({ path: ".env.local" });
config();

async function main() {
  const apply = process.argv.includes("--apply");
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME ?? "mess_management";
  if (!uri) throw new Error("MONGODB_URI is not set");

  const client = await new MongoClient(uri).connect();
  try {
    const db = client.db(dbName);
    const listsCol = db.collection<BazarListDoc>("bazar_lists");
    const purchaseCol = db.collection<BazarPurchaseDoc>("bazar_purchase_entries");
    const entriesCol = db.collection<BazarEntryDoc>("bazar_entries");

    const approvedLists = await listsCol
      .find({ status: "approved", totalPoisha: { $gt: 0 } })
      .sort({ shoppingDate: 1 })
      .toArray();

    let toInsert = 0;
    let skipped = 0;
    const ops: Omit<BazarEntryDoc, "_id">[] = [];

    for (const l of approvedLists) {
      const clientRequestId = `legacy:${l._id}`;
      const exists = await entriesCol.findOne({ clientRequestId }, { projection: { _id: 1 } });
      if (exists) {
        skipped++;
        continue;
      }

      const purchases = await purchaseCol.find({ listId: l._id }).toArray();
      const items: BazarEntryItem[] = purchases
        .filter((p) => !p.unavailable && p.purchasedQtyMilli > 0)
        .map((p) => ({
          name: p.name,
          unit: p.unit,
          qtyMilli: p.purchasedQtyMilli,
          ...(typeof p.unitPricePoisha === "number" ? { unitPricePoisha: p.unitPricePoisha } : {}),
          totalPoisha: p.totalPoisha,
        }));

      const now = new Date();
      ops.push({
        buyerUid: l.assigneeUids[0] ?? l.createdBy,
        date: l.shoppingDate,
        totalPoisha: l.totalPoisha ?? 0,
        ...(items.length > 0 ? { items } : {}),
        ...(l.instructions ? { note: l.instructions } : {}),
        status: "approved",
        approvedBy: l.approvedBy ?? l.createdBy,
        approvedAt: l.approvedAt ?? l.createdAt ?? now,
        clientRequestId,
        createdAt: l.createdAt ?? now,
        updatedAt: l.approvedAt ?? l.createdAt ?? now,
        createdBy: l.createdBy,
      });
      toInsert++;
    }

    console.log(`Found ${approvedLists.length} approved legacy bazar_lists: ${toInsert} to migrate, ${skipped} already migrated.`);
    for (const op of ops.slice(0, 10)) {
      console.log(`  - ${op.date} | buyer=${op.buyerUid} | ${op.totalPoisha} poisha | items=${op.items?.length ?? 0}`);
    }
    if (ops.length > 10) console.log(`  … and ${ops.length - 10} more`);

    if (!apply) {
      console.log("Dry-run only. Re-run with --apply to insert legacy bazar entries.");
      return;
    }

    if (ops.length === 0) {
      console.log("Nothing new to insert.");
      return;
    }

    const res = await entriesCol.insertMany(ops as BazarEntryDoc[], { ordered: false });
    console.log(`✔ Migrated ${res.insertedCount} approved bazar list(s) into bazar_entries (legacy collections untouched).`);
  } finally {
    await client.close();
  }
}

main().catch((e) => {
  console.error("✘", e instanceof Error ? e.message : e);
  process.exit(1);
});
