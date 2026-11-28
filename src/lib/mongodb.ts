import { MongoClient, type ClientSession, type Collection, type Db, type Document } from "mongodb";
import { env } from "@/lib/env";

interface Cache {
  client?: Promise<MongoClient>;
  indexes?: Promise<void>;
}
const g = globalThis as unknown as { __mess?: Cache };
const cache: Cache = (g.__mess ??= {});

export function getClient(): Promise<MongoClient> {
  if (!cache.client) {
    cache.client = new MongoClient(env().MONGODB_URI, { maxPoolSize: 5, retryWrites: true }).connect().catch((e) => {
      cache.client = undefined;
      throw e;
    });
  }
  return cache.client;
}

export async function getDb(): Promise<Db> {
  const client = await getClient();
  const db = client.db(env().MONGODB_DB_NAME);
  if (!cache.indexes) {
    const { ensureIndexes } = await import("@/models/indexes");
    cache.indexes = ensureIndexes(db).catch((e) => {
      cache.indexes = undefined;
      throw e;
    });
  }
  await cache.indexes;
  return db;
}

export async function col<T extends Document>(name: string): Promise<Collection<T>> {
  return (await getDb()).collection<T>(name);
}

/** Runs fn in a multi-document transaction (Atlas M0 is a replica set so this is supported). */
export async function withTx<T>(fn: (session: ClientSession, db: Db) => Promise<T>): Promise<T> {
  const client = await getClient();
  const db = await getDb();
  const session = client.startSession();
  try {
    let out!: T;
    await session.withTransaction(
      async () => {
        out = await fn(session, db);
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
    return out;
  } finally {
    await session.endSession();
  }
}

export function isDuplicateKey(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: number }).code === 11000;
}
