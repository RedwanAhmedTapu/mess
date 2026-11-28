import { getDb, col } from "@/lib/mongodb";
import { env } from "@/lib/env";
import { getSettings } from "@/services/settings";
import { usageLevel } from "@/lib/domain/fund";

const TTL_MS = 10 * 60 * 1000;

interface StatsDoc {
  _id: string;
  at: Date;
  dbName: string;
  usedBytes: number | null;
  collections: { name: string; count: number | null }[];
}

export interface StorageInfo {
  dbName: string;
  usedBytes: number | null;
  limitBytes: number;
  usedPercent: number | null;
  remainingBytes: number | null;
  level: "ok" | "warn70" | "warn85" | "warn95" | "unknown";
  collections: { name: string; count: number | null }[];
  refreshedAt: Date;
  cached: boolean;
}

/** dbStats is cheap but still cached for 10 minutes; anything unreadable is reported as null ("Not available"). */
export async function getStorageInfo(refresh = false): Promise<StorageInfo> {
  const stats = await col<StatsDoc>("system_stats");
  const settings = await getSettings();
  const limitBytes = Math.round((settings.storageLimitMB ?? env().STORAGE_LIMIT_MB) * 1024 * 1024);
  const cached = await stats.findOne({ _id: "storage" });
  let doc = cached;
  let fromCache = true;
  if (!doc || refresh || Date.now() - doc.at.getTime() > TTL_MS) {
    fromCache = false;
    const db = await getDb();
    let used: number | null = null;
    try {
      const s = await db.command({ dbStats: 1 });
      const data = Number(s.dataSize ?? s.storageSize);
      const idx = Number(s.indexSize ?? 0);
      if (Number.isFinite(data)) used = data + (Number.isFinite(idx) ? idx : 0);
    } catch {
      used = null;
    }
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
    const collections: StatsDoc["collections"] = [];
    for (const name of names) {
      try {
        collections.push({ name, count: await db.collection(name).estimatedDocumentCount() });
      } catch {
        collections.push({ name, count: null });
      }
    }
    doc = { _id: "storage", at: new Date(), dbName: db.databaseName, usedBytes: used, collections };
    await stats.updateOne({ _id: "storage" }, { $set: doc }, { upsert: true });
  }
  const used = doc.usedBytes;
  const pct = used == null ? null : Math.round((used / limitBytes) * 1000) / 10;
  return {
    dbName: doc.dbName,
    usedBytes: used,
    limitBytes,
    usedPercent: pct,
    remainingBytes: used == null ? null : Math.max(0, limitBytes - used),
    level: pct == null ? "unknown" : usageLevel(pct),
    collections: doc.collections,
    refreshedAt: doc.at,
    cached: fromCache,
  };
}
