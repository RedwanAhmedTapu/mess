import { createHash, randomBytes } from "node:crypto";
import { createGzip } from "node:zlib";
import { ObjectId, type Filter } from "mongodb";
import { col, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { computeBalances } from "@/services/accounting";
import { fundSummary, NON_LEGACY_BAZAR_FILTER } from "@/services/fund";
import { mealPoolSummary } from "@/services/pool";
import { getSettings } from "@/services/settings";
import { currentMonth } from "@/services/mealCalc";
import type { Actor } from "@/services/audit";
import {
  BACKUP_TOKEN_TTL_MS,
  MIN_KEEP_MONTHS,
  PURGE_COLLECTIONS,
  checkMonthEligibility,
  estimateBytesForCounts,
  expectedConfirmText,
  foldMemberNetBalance,
  isBackupTokenValid,
  lastDayOfMonth,
  monthDateRange,
  monthUtcBounds,
  normalizeMonths,
  verifyBalanceSnapshot,
  type BalanceSnapshot,
  type BalanceVerification,
  type PurgeCollectionName,
} from "@/lib/domain/purge";
import type {
  AuditDoc,
  BazarEntryDoc,
  BazarListDoc,
  FundTxDoc,
  LedgerDoc,
  MealRequestDoc,
  MonthlyReportDoc,
  MonthlySummaryDoc,
  PurgeJobDoc,
  PurgeTokenDoc,
  PurgedMonthDoc,
  UserDoc,
} from "@/models/types";

const BATCH_SIZE = 2000;
const CHUNK_TIME_BUDGET_MS = 7500;

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function previousMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 2, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function discoverCandidateMonths(tz: string): Promise<string[]> {
  const cur = currentMonth(tz);
  const prev = previousMonth(cur);
  const [reports, purged, mealMonths, payMonths, bazEntryMonths, bazMonths, fundMonths, expMonths] = await Promise.all([
    (await col<MonthlyReportDoc>("monthly_reports")).find({}, { projection: { month: 1 } }).toArray(),
    (await col<PurgedMonthDoc>("purged_months")).find({}, { projection: { month: 1 } }).toArray(),
    (await col("meal_entries")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$date", 0, 7] } } }]).toArray(),
    (await col("member_payments")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$paymentDate", 0, 7] } } }]).toArray(),
    (await col("bazar_entries")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$date", 0, 7] } } }]).toArray(),
    (await col("bazar_lists")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$shoppingDate", 0, 7] } } }]).toArray(),
    (await col("fund_transactions")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$date", 0, 7] } } }]).toArray(),
    (await col("expenses")).aggregate<{ _id: string }>([{ $group: { _id: { $substrBytes: ["$date", 0, 7] } } }]).toArray(),
  ]);
  const set = new Set<string>([
    cur,
    prev,
    ...reports.map((r) => r.month),
    ...purged.map((p) => p.month),
    ...mealMonths.map((x) => x._id),
    ...payMonths.map((x) => x._id),
    ...bazEntryMonths.map((x) => x._id),
    ...bazMonths.map((x) => x._id),
    ...fundMonths.map((x) => x._id),
    ...expMonths.map((x) => x._id),
  ]);
  return [...set].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort((a, b) => b.localeCompare(a));
}

async function getMonthListIds(month: string): Promise<ObjectId[]> {
  const { start, end } = monthDateRange(month);
  const docs = await (await col<BazarListDoc>("bazar_lists"))
    .find({ shoppingDate: { $gte: start, $lte: end } }, { projection: { _id: 1 } })
    .toArray();
  return docs.map((d) => d._id);
}

function buildFilterForCollection(
  collection: PurgeCollectionName,
  month: string,
  tz: string,
  listIds: ObjectId[],
  excludeAuditId?: ObjectId,
): Filter<Record<string, unknown>> {
  const { start, end } = monthDateRange(month);
  const { start: utcStart, end: utcEnd } = monthUtcBounds(month, tz);
  const dateRange = { $gte: start, $lte: end };
  const createdRange = { $gte: utcStart, $lte: utcEnd };

  switch (collection) {
    case "meal_entries":
    case "daily_meal_settings":
    case "member_daily_points":
    case "guest_meals":
    case "guest_requests":
    case "meal_requests":
    case "bazar_entries":
    case "expenses":
      return { date: dateRange };
    case "monthly_meal_settings":
    case "meal_rate_history":
    case "monthly_meal_summaries":
      return { month };
    case "member_payments":
      return { paymentDate: dateRange };
    case "member_account_ledger":
      return { date: dateRange, idempotencyKey: { $not: /^purge:/ } };
    case "fund_transactions":
      return { date: dateRange, sourceKey: { $ne: `purge:${month}` } };
    case "bazar_purchase_entries":
    case "bazar_assignments":
      return { listId: { $in: listIds } };
    case "bazar_lists":
      return { shoppingDate: dateRange };
    case "notifications":
      return { createdAt: createdRange };
    case "audit_logs":
      return excludeAuditId ? { createdAt: createdRange, _id: { $ne: excludeAuditId } } : { createdAt: createdRange };
  }
}

async function countMonthCollections(month: string, tz: string): Promise<Record<PurgeCollectionName, number>> {
  const listIds = await getMonthListIds(month);
  const names: PurgeCollectionName[] = [...PURGE_COLLECTIONS, "audit_logs"];
  const counts = await Promise.all(
    names.map(async (name) => {
      if ((name === "bazar_purchase_entries" || name === "bazar_assignments") && listIds.length === 0) return [name, 0] as const;
      const c = await col(name);
      const n = await c.countDocuments(buildFilterForCollection(name, month, tz, listIds));
      return [name, n] as const;
    }),
  );
  return Object.fromEntries(counts) as Record<PurgeCollectionName, number>;
}

interface MonthFoldComputation {
  totals: PurgedMonthDoc["totals"];
  memberClosing: { uid: string; name: string; netPoisha: number }[];
  poolRemainingPoisha: number;
  fundNetPoisha: number;
}

async function computeMonthFold(month: string): Promise<MonthFoldComputation> {
  const { start, end } = monthDateRange(month);
  const dateRange = { $gte: start, $lte: end };
  const [users, ledgerRows, summaries, report, bazars, fundRows, pool, managerHist] = await Promise.all([
    (await col<UserDoc>("users")).find({}, { projection: { uid: 1, name: 1 } }).limit(500).toArray(),
    (await col<LedgerDoc>("member_account_ledger"))
      .aggregate<{ _id: { uid: string; bucket: string }; sum: number }>([
        { $match: { date: dateRange, idempotencyKey: { $not: /^purge:/ } } },
        { $group: { _id: { uid: "$memberUid", bucket: "$bucket" }, sum: { $sum: "$effectPoisha" } } },
      ])
      .toArray(),
    (await col<MonthlySummaryDoc>("monthly_meal_summaries")).find({ month }).toArray(),
    (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month }),
    (await col<BazarEntryDoc>("bazar_entries")).find({ date: dateRange, status: "approved" }).toArray(),
    (await col<FundTxDoc>("fund_transactions"))
      .aggregate<{ _id: string; sum: number }>([
        { $match: { ...NON_LEGACY_BAZAR_FILTER, date: dateRange, sourceKey: { $ne: `purge:${month}` } } },
        { $group: { _id: "$direction", sum: { $sum: "$amountPoisha" } } },
      ])
      .toArray(),
    mealPoolSummary(month),
    (await col("manager_history"))
      .find<{ managerUid?: string; managerName?: string; from: Date; to: Date | null }>({})
      .sort({ from: -1 })
      .limit(20)
      .toArray(),
  ]);

  const byUid = new Map<string, Record<string, number>>();
  for (const r of ledgerRows) {
    const p = byUid.get(r._id.uid) ?? {};
    p[r._id.bucket] = (p[r._id.bucket] ?? 0) + r.sum;
    byUid.set(r._id.uid, p);
  }
  const sumMap = new Map(summaries.map((s) => [s.memberUid, s]));
  const nameMap = new Map(users.map((u) => [u.uid, u.name]));
  for (const s of summaries) if (!nameMap.has(s.memberUid)) nameMap.set(s.memberUid, s.memberName);
  const allUids = [...new Set([...users.map((u) => u.uid), ...byUid.keys(), ...sumMap.keys()])];

  let depositsPoisha = 0;
  let refundsPoisha = 0;
  let duesPoisha = 0;
  let adjustmentsPoisha = 0;
  let chargesPoisha = 0;
  const memberClosing: { uid: string; name: string; netPoisha: number }[] = [];

  for (const uid of allUids) {
    const p = byUid.get(uid) ?? {};
    const dep = p.deposit ?? 0;
    const ref = p.refund ?? 0;
    const adj = p.adjustment ?? 0;
    const due = -(p.due ?? 0); // due effectPoisha is stored negative
    const chg = sumMap.get(uid)?.chargePoisha ?? report?.snapshot.members.find((m) => m.uid === uid)?.chargePoisha ?? 0;

    depositsPoisha += dep;
    refundsPoisha += ref;
    duesPoisha += due;
    adjustmentsPoisha += adj;
    chargesPoisha += chg;

    const netPoisha = foldMemberNetBalance({
      depositsPoisha: dep,
      refundsPoisha: ref,
      adjustmentsPoisha: adj,
      duesPoisha: due,
      chargesPoisha: chg,
    });
    if (netPoisha !== 0 || dep !== 0 || ref !== 0 || due !== 0 || adj !== 0 || chg !== 0) {
      memberClosing.push({ uid, name: nameMap.get(uid) ?? uid, netPoisha });
    }
  }

  const fundInPoisha = fundRows.find((r) => r._id === "in")?.sum ?? 0;
  const fundOutPoisha = fundRows.find((r) => r._id === "out")?.sum ?? 0;
  const bazarApprovedPoisha = bazars.reduce((s, b) => s + (b.totalPoisha ?? 0), 0);

  const monthEndDate = new Date(`${lastDayOfMonth(month)}T23:59:59.999Z`);
  const mgr = managerHist.find((h) => h.from <= monthEndDate && (!h.to || h.to >= new Date(`${month}-01T00:00:00.000Z`)));

  return {
    totals: {
      depositsPoisha,
      refundsPoisha,
      duesPoisha,
      adjustmentsPoisha,
      chargesPoisha,
      bazarApprovedPoisha,
      fundInPoisha,
      fundOutPoisha,
      ratePoisha: report?.snapshot.ratePoisha ?? null,
      totalPointsH: report?.snapshot.totalPointsH ?? summaries.reduce((s, x) => s + x.pointsH, 0),
      managerUid: mgr?.managerUid ?? null,
      managerName: mgr?.managerName ?? null,
    },
    memberClosing,
    poolRemainingPoisha: pool.remainingPoisha,
    fundNetPoisha: fundInPoisha - fundOutPoisha,
  };
}

export interface MonthPreview {
  month: string;
  eligible: boolean;
  reason?: string;
  purged: boolean;
  incomplete: boolean;
  finalized: boolean;
  counts: Record<PurgeCollectionName, number>;
  totalDocs: number;
  estimatedBytes: number;
  fold: {
    memberClosingCount: number;
    memberClosingNetPoisha: number;
    poolRemainingPoisha: number;
    fundNetPoisha: number;
    depositsPoisha: number;
    chargesPoisha: number;
    bazarApprovedPoisha: number;
  };
}

export async function previewPurge(monthsIn?: string[]) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const curMonth = currentMonth(tz);
  const months = monthsIn && monthsIn.length > 0 ? normalizeMonths(monthsIn) : await discoverCandidateMonths(tz);

  const [purgedDocs, reports, runningJobs] = await Promise.all([
    (await col<PurgedMonthDoc>("purged_months")).find({ month: { $in: months } }).toArray(),
    (await col<MonthlyReportDoc>("monthly_reports")).find({ month: { $in: months } }).toArray(),
    (await col<PurgeJobDoc>("purge_jobs")).find({ status: "running", months: { $in: months } }).toArray(),
  ]);
  const purgedMap = new Map(purgedDocs.map((p) => [p.month, p]));
  const reportMap = new Map(reports.map((r) => [r.month, r]));
  const runningSet = new Set(runningJobs.flatMap((j) => j.months));

  const items: MonthPreview[] = await Promise.all(
    months.map(async (month) => {
      const { start, end } = monthDateRange(month);
      const dateRange = { $gte: start, $lte: end };
      const [pendingBazarCount, pendingGuestReqCount, pendingMealRequestCount, counts] = await Promise.all([
        (await col<BazarEntryDoc>("bazar_entries")).countDocuments({ date: dateRange, status: "pending" }),
        (await col("guest_requests")).countDocuments({ date: dateRange, status: "pending" }),
        (await col<MealRequestDoc>("meal_requests")).countDocuments({ date: dateRange, status: "pending" }),
        countMonthCollections(month, tz),
      ]);
      const purgedDoc = purgedMap.get(month);
      const rep = reportMap.get(month);
      const elig = checkMonthEligibility({
        month,
        currentMonth: curMonth,
        finalized: rep?.status === "finalized",
        alreadyPurged: !!purgedDoc,
        purgeIncomplete: !!purgedDoc?.incomplete,
        purging: runningSet.has(month),
        pendingBazarCount,
        pendingMealRequestCount: pendingMealRequestCount + pendingGuestReqCount,
      });

      const fold = elig.eligible
        ? await computeMonthFold(month)
        : {
            totals: {
              depositsPoisha: purgedDoc?.totals.depositsPoisha ?? 0,
              refundsPoisha: 0,
              duesPoisha: 0,
              adjustmentsPoisha: 0,
              chargesPoisha: purgedDoc?.totals.chargesPoisha ?? 0,
              bazarApprovedPoisha: purgedDoc?.totals.bazarApprovedPoisha ?? 0,
              fundInPoisha: purgedDoc?.totals.fundInPoisha ?? 0,
              fundOutPoisha: purgedDoc?.totals.fundOutPoisha ?? 0,
              ratePoisha: rep?.snapshot.ratePoisha ?? null,
              totalPointsH: rep?.snapshot.totalPointsH ?? 0,
              managerUid: null,
              managerName: null,
            },
            memberClosing: purgedDoc?.memberClosing ?? [],
            poolRemainingPoisha: purgedDoc?.poolRemainingPoisha ?? 0,
            fundNetPoisha: (purgedDoc?.totals.fundInPoisha ?? 0) - (purgedDoc?.totals.fundOutPoisha ?? 0),
          };

      const nonAuditCounts = Object.fromEntries(PURGE_COLLECTIONS.map((k) => [k, counts[k]]));
      const totalDocs = Object.values(nonAuditCounts).reduce((s, n) => s + n, 0);
      return {
        month,
        eligible: elig.eligible,
        reason: elig.reason,
        purged: !!purgedDoc && !purgedDoc.incomplete,
        incomplete: !!purgedDoc?.incomplete,
        finalized: rep?.status === "finalized",
        counts,
        totalDocs,
        estimatedBytes: estimateBytesForCounts(nonAuditCounts),
        fold: {
          memberClosingCount: fold.memberClosing.length,
          memberClosingNetPoisha: fold.memberClosing.reduce((s, m) => s + m.netPoisha, 0),
          poolRemainingPoisha: fold.poolRemainingPoisha,
          fundNetPoisha: fold.fundNetPoisha,
          depositsPoisha: fold.totals.depositsPoisha,
          chargesPoisha: fold.totals.chargesPoisha,
          bazarApprovedPoisha: fold.totals.bazarApprovedPoisha,
        },
      };
    }),
  );

  return {
    currentMonth: curMonth,
    minKeepMonths: MIN_KEEP_MONTHS,
    months: items,
  };
}

async function assertMonthsEligible(months: string[]) {
  const prev = await previewPurge(months);
  const bad = prev.months.filter((m) => !m.eligible);
  if (bad.length > 0) {
    throw new ApiError(400, "MONTH_INELIGIBLE", `${bad[0].month}: ${bad[0].reason ?? "Not eligible for purge"}`, { ineligible: bad });
  }
}

export async function createBackupExport(actor: Actor, monthsIn: string[]) {
  const months = normalizeMonths(monthsIn);
  if (months.length === 0) throw new ApiError(400, "NO_MONTHS", "Select at least one month");
  await assertMonthsEligible(months);

  const settings = await getSettings();
  const tz = settings.timezone;
  const now = new Date();
  const rawToken = sha256(`${months.join(",")}|${actor.uid}|${now.getTime()}|${randomBytes(16).toString("hex")}`);
  const tokenHash = sha256(rawToken);
  const tokensCol = await col<PurgeTokenDoc>("purge_tokens");
  await tokensCol.insertOne({
    tokenHash,
    months,
    uid: actor.uid,
    ready: false,
    createdAt: now,
    expiresAt: new Date(now.getTime() + BACKUP_TOKEN_TTL_MS),
  } as PurgeTokenDoc);

  const listIdsByMonth = new Map<string, ObjectId[]>();
  for (const m of months) listIdsByMonth.set(m, await getMonthListIds(m));

  const gzip = createGzip({ level: 6 });
  const exportCollections: PurgeCollectionName[] = [...PURGE_COLLECTIONS, "audit_logs"];

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let finalized = false;
      gzip.on("data", (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk));
      });
      gzip.on("end", () => {
        void tokensCol
          .updateOne({ tokenHash }, { $set: { ready: true } })
          .then(() => {
            if (!finalized) {
              finalized = true;
              controller.close();
            }
          })
          .catch((err) => controller.error(err));
      });
      gzip.on("error", (err) => {
        if (!finalized) {
          finalized = true;
          controller.error(err);
        }
      });

      void (async () => {
        try {
          const write = (str: string) =>
            new Promise<void>((resolve) => {
              if (!gzip.write(str)) gzip.once("drain", resolve);
              else resolve();
            });

          await write(`{"exportedAt":${JSON.stringify(now.toISOString())},"months":${JSON.stringify(months)},"collections":{`);
          for (let ci = 0; ci < exportCollections.length; ci++) {
            const cName = exportCollections[ci];
            if (ci > 0) await write(",");
            await write(`${JSON.stringify(cName)}:[`);
            const c = await col(cName);
            let first = true;
            for (const m of months) {
              const listIds = listIdsByMonth.get(m) ?? [];
              if ((cName === "bazar_purchase_entries" || cName === "bazar_assignments") && listIds.length === 0) continue;
              const filter = buildFilterForCollection(cName, m, tz, listIds);
              const cursor = c.find(filter);
              for await (const doc of cursor) {
                if (!first) await write(",");
                first = false;
                await write(JSON.stringify(doc));
              }
            }
            await write("]");
          }
          await write("}}");
          gzip.end();
        } catch (e) {
          gzip.destroy(e instanceof Error ? e : new Error("Backup stream failed"));
        }
      })();
    },
    cancel() {
      gzip.destroy();
    },
  });

  return {
    stream,
    filename: `Mess_Backup_${months.join("_")}.json.gz`,
    token: rawToken,
  };
}

async function captureBalanceSnapshot(curMonth: string): Promise<BalanceSnapshot> {
  const [balances, pool, fund] = await Promise.all([computeBalances(), mealPoolSummary(curMonth), fundSummary()]);
  return {
    balances: Object.fromEntries(balances.map((b) => [b.uid, b.balancePoisha])),
    poolRemainingPoisha: pool.remainingPoisha,
    fundAvailablePoisha: fund.availablePoisha,
  };
}

export async function startPurgeJob(
  actor: Actor,
  input: { months: string[]; reason: string; confirmText: string; backupToken: string; alsoDeleteAudit?: boolean },
) {
  const months = normalizeMonths(input.months);
  if (months.length === 0) throw new ApiError(400, "NO_MONTHS", "Select at least one month");
  await assertMonthsEligible(months);

  const expected = expectedConfirmText(months);
  if (input.confirmText.trim() !== expected) {
    throw new ApiError(400, "INVALID_CONFIRMATION", `Confirmation phrase must equal "${expected}"`);
  }

  const tokenHash = sha256(input.backupToken.trim());
  const tokensCol = await col<PurgeTokenDoc>("purge_tokens");
  const tokenDoc = await tokensCol.findOne({ tokenHash });
  if (!isBackupTokenValid(tokenDoc, months, actor.uid)) {
    throw new ApiError(400, "INVALID_BACKUP_TOKEN", "Invalid or expired backup token. Download a fresh backup first.");
  }
  const claimed = await tokensCol.findOneAndUpdate(
    { _id: tokenDoc!._id, usedAt: { $exists: false } },
    { $set: { usedAt: new Date() } },
  );
  if (!claimed) {
    throw new ApiError(400, "INVALID_BACKUP_TOKEN", "Backup token has already been used. Download a fresh backup.");
  }

  const settings = await getSettings();
  const curMonth = currentMonth(settings.timezone);
  const preCheck = await captureBalanceSnapshot(curMonth);

  // Write the mandatory "data.purge" audit entry BEFORE deletion starts
  const auditCol = await col<AuditDoc>("audit_logs");
  const auditRes = await auditCol.insertOne({
    actorUid: actor.uid,
    actorName: actor.name,
    actorRole: actor.role,
    action: "data.purge",
    targetType: "system_purge",
    targetId: months.join(","),
    after: { months, status: "running", alsoDeleteAudit: !!input.alsoDeleteAudit },
    reason: input.reason,
    ip: actor.ip,
    createdAt: new Date(),
  } as AuditDoc);
  const auditId = auditRes.insertedId;

  const purgedCol = await col<PurgedMonthDoc>("purged_months");
  const preCountsByMonth = new Map<string, Record<string, number>>();

  // Fold balances in a single transaction per month BEFORE deleting any detailed rows
  for (const month of months) {
    const counts = await countMonthCollections(month, settings.timezone);
    preCountsByMonth.set(month, counts);

    const existingPurged = await purgedCol.findOne({ month });
    if (existingPurged) {
      if (!existingPurged.incomplete) throw new ApiError(409, "ALREADY_PURGED", `Month ${month} is already purged`);
      continue;
    }

    const fold = await computeMonthFold(month);
    const lastDay = lastDayOfMonth(month);
    const now = new Date();

    await withTx(async (session, db) => {
      const ledgerCol = db.collection<LedgerDoc>("member_account_ledger");
      for (const m of fold.memberClosing) {
        const key = `purge:${month}:${m.uid}`;
        await ledgerCol.updateOne(
          { idempotencyKey: key },
          {
            $setOnInsert: {
              memberUid: m.uid,
              bucket: "adjustment",
              kind: "entry",
              effectPoisha: m.netPoisha,
              idempotencyKey: key,
              note: `Archived balance for ${month}`,
              date: lastDay,
              createdAt: now,
              createdBy: actor.uid,
            } as LedgerDoc,
          },
          { upsert: true, session },
        );
      }

      const fundKey = `purge:${month}`;
      await db.collection<FundTxDoc>("fund_transactions").updateOne(
        { sourceKey: fundKey },
        {
          $setOnInsert: {
            type: "adjustment",
            direction: fold.fundNetPoisha >= 0 ? "in" : "out",
            amountPoisha: Math.abs(fold.fundNetPoisha),
            date: lastDay,
            category: "Archived",
            description: `Archived balance for ${month}`,
            sourceType: "manual",
            sourceKey: fundKey,
            createdAt: now,
            createdBy: actor.uid,
            createdByName: actor.name,
          } as FundTxDoc,
        },
        { upsert: true, session },
      );

      await db.collection<PurgedMonthDoc>("purged_months").updateOne(
        { month },
        {
          $setOnInsert: {
            month,
            purgedAt: now,
            purgedBy: actor.uid,
            reason: input.reason,
            counts,
            totals: fold.totals,
            memberClosing: fold.memberClosing,
            poolRemainingPoisha: fold.poolRemainingPoisha,
            incomplete: true,
          } as PurgedMonthDoc,
        },
        { upsert: true, session },
      );

      await db.collection<MonthlyReportDoc>("monthly_reports").updateOne(
        { month },
        { $set: { purged: true, purgedAt: now } },
        { session },
      );
    });
  }

  const jobsCol = await col<PurgeJobDoc>("purge_jobs");
  const now = new Date();
  const jobRes = await jobsCol.insertOne({
    months,
    reason: input.reason,
    alsoDeleteAudit: !!input.alsoDeleteAudit,
    status: "running",
    actorUid: actor.uid,
    actorName: actor.name,
    auditId,
    foldedMonths: months,
    preCheck,
    progress: Object.fromEntries(months.map((m) => [m, {}])),
    totalDeleted: 0,
    createdAt: now,
    updatedAt: now,
  } as PurgeJobDoc);

  return continuePurgeJob(String(jobRes.insertedId));
}

export async function continuePurgeJob(jobIdStr: string) {
  let jobId: ObjectId;
  try {
    jobId = new ObjectId(jobIdStr);
  } catch {
    throw new ApiError(400, "INVALID_ID", "Invalid job id");
  }
  const jobsCol = await col<PurgeJobDoc>("purge_jobs");
  const job = await jobsCol.findOne({ _id: jobId });
  if (!job) throw new ApiError(404, "NOT_FOUND", "Purge job not found");

  if (job.status === "done") {
    return {
      jobId: String(job._id),
      status: job.status,
      done: true,
      totalDeleted: job.totalDeleted,
      progress: job.progress,
      postCheck: job.postCheck,
    };
  }

  if (job.status === "failed") {
    await jobsCol.updateOne({ _id: job._id }, { $set: { status: "running", updatedAt: new Date() }, $unset: { error: "" } });
  }

  const settings = await getSettings();
  const tz = settings.timezone;
  const curMonth = currentMonth(tz);
  const startedAt = Date.now();
  const progress: Record<string, Record<string, number>> = { ...job.progress };
  let totalDeleted = job.totalDeleted;
  let timedOut = false;

  const collectionsToDelete: PurgeCollectionName[] = [
    ...PURGE_COLLECTIONS,
    ...(job.alsoDeleteAudit ? (["audit_logs"] as const) : []),
  ];

  try {
    outer: for (const month of job.months) {
      progress[month] = { ...(progress[month] ?? {}) };
      const listIds = await getMonthListIds(month);

      for (const cName of collectionsToDelete) {
        if ((cName === "bazar_purchase_entries" || cName === "bazar_assignments") && listIds.length === 0) {
          progress[month][cName] = progress[month][cName] ?? 0;
          continue;
        }
        const c = await col(cName);
        const filter = buildFilterForCollection(cName, month, tz, listIds, job.auditId);

        while (true) {
          if (Date.now() - startedAt >= CHUNK_TIME_BUDGET_MS) {
            timedOut = true;
            break outer;
          }
          const docs = await c.find(filter, { projection: { _id: 1 } }).limit(BATCH_SIZE).toArray();
          if (docs.length === 0) {
            progress[month][cName] = progress[month][cName] ?? 0;
            break;
          }
          const res = await c.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
          progress[month][cName] = (progress[month][cName] ?? 0) + res.deletedCount;
          totalDeleted += res.deletedCount;
          if (docs.length < BATCH_SIZE) break;
        }
      }
    }

    if (timedOut) {
      await jobsCol.updateOne(
        { _id: job._id },
        { $set: { status: "running", progress, totalDeleted, updatedAt: new Date() } },
      );
      return {
        jobId: String(job._id),
        status: "running" as const,
        done: false,
        totalDeleted,
        progress,
      };
    }

    // Verification step: balances, pool remaining, and fund available must match preCheck to the exact poisha
    const postSnapshot = await captureBalanceSnapshot(curMonth);
    const verification: BalanceVerification = verifyBalanceSnapshot(job.preCheck, postSnapshot);

    if (!verification.verified) {
      const msg = `Balance verification mismatch (balancesMatch=${verification.balancesMatch}, poolMatch=${verification.poolMatch}, fundMatch=${verification.fundMatch})`;
      await jobsCol.updateOne(
        { _id: job._id },
        {
          $set: {
            status: "failed",
            progress,
            totalDeleted,
            postCheck: verification,
            error: msg,
            updatedAt: new Date(),
          },
        },
      );
      if (job.auditId) {
        await (await col<AuditDoc>("audit_logs")).updateOne(
          { _id: job.auditId },
          { $set: { after: { months: job.months, counts: progress, totalDeleted, status: "failed", verification } } },
        );
      }
      throw new ApiError(409, "VERIFICATION_FAILED", msg, verification);
    }

    const doneAt = new Date();
    await (await col<PurgedMonthDoc>("purged_months")).updateMany(
      { month: { $in: job.months } },
      { $unset: { incomplete: "" } },
    );
    await jobsCol.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "done",
          progress,
          totalDeleted,
          postCheck: verification,
          completedAt: doneAt,
          updatedAt: doneAt,
        },
      },
    );
    if (job.auditId) {
      await (await col<AuditDoc>("audit_logs")).updateOne(
        { _id: job.auditId },
        {
          $set: {
            after: {
              months: job.months,
              counts: progress,
              totalDeleted,
              status: "done",
              verified: true,
              alsoDeleteAudit: job.alsoDeleteAudit,
            },
          },
        },
      );
    }

    return {
      jobId: String(job._id),
      status: "done" as const,
      done: true,
      totalDeleted,
      progress,
      postCheck: verification,
    };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    await jobsCol.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "failed",
          progress,
          totalDeleted,
          error: e instanceof Error ? e.name : "Purge failed",
          updatedAt: new Date(),
        },
      },
    );
    throw e;
  }
}
