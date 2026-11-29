"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, HardDrive, Loader2, Play, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { formatBytes } from "@/lib/bytes";
import { expectedConfirmText } from "@/lib/domain/purge";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageSkeleton } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money } from "@/components/shared/format";

interface StorageSummary {
  usedBytes: number | null;
  limitBytes: number;
  usedPercent: number | null;
  level: "ok" | "warn70" | "warn85" | "warn95" | "unknown";
}

interface MonthPreview {
  month: string;
  eligible: boolean;
  reason?: string;
  purged: boolean;
  incomplete: boolean;
  finalized: boolean;
  counts: Record<string, number>;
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

interface PreviewResponse {
  currentMonth: string;
  minKeepMonths: number;
  months: MonthPreview[];
}

interface PurgeJobStatus {
  jobId: string;
  status: "running" | "done" | "failed";
  done: boolean;
  totalDeleted: number;
  progress: Record<string, Record<string, number>>;
  postCheck?: { verified: boolean; balancesMatch: boolean; poolMatch: boolean; fundMatch: boolean };
}

export function DataCleanup({
  storage,
  onPurgeComplete,
}: {
  storage?: StorageSummary | null;
  onPurgeComplete: () => void;
}) {
  const { tr } = useI18n();
  const qc = useQueryClient();

  const [selected, setSelected] = useState<string[]>([]);
  const [backup, setBackup] = useState<{ token: string; key: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [alsoDeleteAudit, setAlsoDeleteAudit] = useState(false);

  const [jobState, setJobState] = useState<{
    running: boolean;
    jobId?: string;
    totalDeleted: number;
    estimatedBytes: number;
    done: boolean;
    verified?: boolean;
    error?: string;
  } | null>(null);

  const previewQ = useQuery({
    queryKey: ["purge-preview"],
    queryFn: () => api<PreviewResponse>("/api/system/purge/preview"),
  });

  const sortedSelected = useMemo(() => [...selected].sort(), [selected]);
  const selectedKey = sortedSelected.join(",");
  const expectedPhrase = expectedConfirmText(sortedSelected);
  const backupReady = backup !== null && backup.key === selectedKey;

  const selectedPreviews = useMemo(
    () => (previewQ.data?.months ?? []).filter((m) => sortedSelected.includes(m.month)),
    [previewQ.data?.months, sortedSelected],
  );
  const selectedTotalDocs = selectedPreviews.reduce((s, m) => s + m.totalDocs, 0);
  const selectedTotalBytes = selectedPreviews.reduce((s, m) => s + m.estimatedBytes, 0);

  function toggleMonth(month: string, checked: boolean) {
    setSelected((prev) => {
      const next = checked ? [...new Set([...prev, month])] : prev.filter((m) => m !== month);
      return next.sort();
    });
    setBackup(null);
    setConfirmText("");
  }

  async function handleDownloadBackup() {
    if (sortedSelected.length === 0) return;
    setDownloading(true);
    try {
      const res = await fetch(`/api/system/purge/backup?months=${encodeURIComponent(selectedKey)}`, {
        credentials: "same-origin",
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(errJson?.message ?? tr("Backup download failed", "ব্যাকআপ ডাউনলোড ব্যর্থ হয়েছে"));
      }
      const token = res.headers.get("X-Backup-Token");
      if (!token) throw new Error(tr("Server did not return a backup token", "সার্ভার থেকে ব্যাকআপ টোকেন পাওয়া যায়নি"));
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") ?? "";
      const filename = /filename="([^"]+)"/.exec(disp)?.[1] ?? `Mess_Backup_${sortedSelected.join("_")}.json.gz`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setBackup({ token, key: selectedKey });
      toast.success(tr("Backup downloaded. Keep this file safe.", "ব্যাকআপ ডাউনলোড হয়েছে। ফাইলটি নিরাপদে রাখুন।"));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDownloading(false);
    }
  }

  async function runChunkLoop(initialRes: PurgeJobStatus, estBytes: number) {
    let cur = initialRes;
    setJobState({
      running: !cur.done,
      jobId: cur.jobId,
      totalDeleted: cur.totalDeleted,
      estimatedBytes: estBytes,
      done: cur.done,
      verified: cur.postCheck?.verified,
    });
    while (!cur.done) {
      cur = await api<PurgeJobStatus>(`/api/system/purge/continue?jobId=${encodeURIComponent(cur.jobId)}`, {
        method: "POST",
        body: {},
      });
      setJobState({
        running: !cur.done,
        jobId: cur.jobId,
        totalDeleted: cur.totalDeleted,
        estimatedBytes: estBytes,
        done: cur.done,
        verified: cur.postCheck?.verified,
      });
    }
    setSelected([]);
    setBackup(null);
    setReason("");
    setConfirmText("");
    setAlsoDeleteAudit(false);
    toast.success(tr("Old months purged and balances verified unchanged", "পুরনো মাসের ডেটা মুছে ফেলা হয়েছে এবং ব্যালেন্স অপরিবর্তিত আছে"));
    void qc.invalidateQueries();
    onPurgeComplete();
  }

  async function handleStartPurge() {
    if (!backupReady || !backup) return;
    const estBytes = selectedTotalBytes;
    setConfirmOpen(false);
    setJobState({ running: true, totalDeleted: 0, estimatedBytes: estBytes, done: false });
    try {
      const first = await api<PurgeJobStatus>("/api/system/purge", {
        method: "POST",
        body: {
          months: sortedSelected,
          reason: reason.trim(),
          confirmText: confirmText.trim(),
          backupToken: backup.token,
          alsoDeleteAudit,
        },
      });
      await runChunkLoop(first, estBytes);
    } catch (e) {
      setJobState((prev) => ({
        running: false,
        jobId: prev?.jobId,
        totalDeleted: prev?.totalDeleted ?? 0,
        estimatedBytes: prev?.estimatedBytes ?? estBytes,
        done: false,
        error: errMsg(e),
      }));
      toast.error(errMsg(e));
    }
  }

  async function handleResume() {
    if (!jobState?.jobId) return;
    const estBytes = jobState.estimatedBytes;
    setJobState((prev) => (prev ? { ...prev, running: true, error: undefined } : prev));
    try {
      const first = await api<PurgeJobStatus>(`/api/system/purge/continue?jobId=${encodeURIComponent(jobState.jobId)}`, {
        method: "POST",
        body: {},
      });
      await runChunkLoop(first, estBytes);
    } catch (e) {
      setJobState((prev) =>
        prev ? { ...prev, running: false, error: errMsg(e) } : prev,
      );
      toast.error(errMsg(e));
    }
  }

  return (
    <>
      <Card className="mt-4 border-amber-200">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-primary" aria-hidden />
              {tr("Data cleanup (Root Admin only)", "ডেটা পরিষ্কার (শুধু রুট অ্যাডমিন)")}
            </span>
          }
          action={<Badge tone="orange">{tr("Irreversible", "অপরিবর্তনীয়")}</Badge>}
        />
        <CardBody className="space-y-4">
          <p className="text-xs text-muted">
            {tr(
              "Permanently delete detailed records from old finalized months to free MongoDB Atlas space. Member balances, Meal Pool carry-over, and Mess Fund balance remain exact.",
              "MongoDB Atlas-এর জায়গা খালি করতে পুরনো চূড়ান্ত মাসের বিস্তারিত রেকর্ড স্থায়ীভাবে মুছে ফেলুন। সদস্যদের ব্যালেন্স, মিল পুলের জের এবং মেস ফান্ডের ব্যালেন্স অপরিবর্তিত থাকবে।",
            )}
          </p>

          {storage && storage.usedBytes != null && (
            <div className="rounded-xl border border-border bg-background/70 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-muted">{tr("Current storage usage", "বর্তমান স্টোরেজ ব্যবহার")}</span>
                <span className="font-semibold">
                  {formatBytes(storage.usedBytes)} / {formatBytes(storage.limitBytes)} ({storage.usedPercent}%)
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200">
                <div
                  className={`h-full ${storage.level === "ok" ? "bg-success" : storage.level === "warn70" ? "bg-warning" : "bg-danger"}`}
                  style={{ width: `${Math.min(100, storage.usedPercent ?? 0)}%` }}
                />
              </div>
            </div>
          )}

          {jobState && (
            <div
              role="status"
              className={`rounded-xl border p-3 text-xs ${
                jobState.error
                  ? "border-red-200 bg-red-50 text-red-800"
                  : jobState.done
                    ? "border-green-200 bg-green-50 text-green-800"
                    : "border-orange-200 bg-primary-soft text-foreground"
              }`}
            >
              {jobState.running && (
                <div className="flex items-center gap-2 font-medium">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                  <span>
                    {tr("Purging in chunks…", "ধাপে ধাপে ডেটা মুছে ফেলা হচ্ছে…")} ({jobState.totalDeleted.toLocaleString()} {tr("documents deleted so far", "টি ডকুমেন্ট মোছা হয়েছে")})
                  </span>
                </div>
              )}
              {jobState.done && (
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                  <div>
                    <p className="font-semibold">
                      {tr("Cleanup completed", "ডেটা পরিষ্কার সম্পন্ন")} — {jobState.totalDeleted.toLocaleString()} {tr("documents deleted", "টি ডকুমেন্ট মোছা হয়েছে")} (~{formatBytes(jobState.estimatedBytes)})
                    </p>
                    {jobState.verified && (
                      <p className="mt-0.5">{tr("All member balances, Meal Pool, and Mess Fund verified unchanged.", "সব সদস্য ব্যালেন্স, মিল পুল ও মেস ফান্ড অপরিবর্তিত রয়েছে।")}</p>
                    )}
                  </div>
                </div>
              )}
              {jobState.error && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{tr("Purge paused / incomplete", "প্রক্রিয়া অসম্পূর্ণ")}</p>
                    <p>{jobState.error}</p>
                  </div>
                  {jobState.jobId && (
                    <Button size="sm" variant="outline" onClick={() => void handleResume()}>
                      <Play className="h-3.5 w-3.5" aria-hidden />
                      {tr("Resume", "পুনরায় চালু করুন")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {previewQ.isLoading ? (
            <PageSkeleton />
          ) : previewQ.isError || !previewQ.data ? (
            <ErrorState message={errMsg(previewQ.error)} onRetry={() => previewQ.refetch()} />
          ) : previewQ.data.months.length === 0 ? (
            <Empty title={tr("No months found", "কোনো মাস পাওয়া যায়নি")} />
          ) : (
            <div className="space-y-2">
              {previewQ.data.months.map((m) => {
                const checked = sortedSelected.includes(m.month);
                return (
                  <label
                    key={m.month}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-sm ${
                      m.eligible ? "cursor-pointer border-border bg-surface hover:border-primary/60" : "border-border bg-gray-50/70 opacity-70"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="mt-1"
                        disabled={!m.eligible || !!jobState?.running}
                        checked={checked}
                        onChange={(e) => toggleMonth(m.month, e.target.checked)}
                      />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{m.month}</span>
                          {m.purged && <Badge tone="gray">{tr("Archived", "সংরক্ষিত")}</Badge>}
                          {m.incomplete && <Badge tone="red">{tr("Purge incomplete", "অসম্পূর্ণ")}</Badge>}
                          {!m.purged && !m.eligible && m.reason && <span className="text-xs text-muted">{m.reason}</span>}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          {m.totalDocs.toLocaleString()} {tr("docs", "ডকুমেন্ট")} (~{formatBytes(m.estimatedBytes)})
                          {m.eligible && (
                            <>
                              {" · "}
                              {tr("Pool closing:", "পুল জের:")} <Money poisha={m.fold.poolRemainingPoisha} signed />
                              {" · "}
                              {tr("Members folded:", "সদস্য সমন্বয়:")} {m.fold.memberClosingCount}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {sortedSelected.length > 0 && (
            <div className="space-y-3 rounded-xl border border-border bg-background/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  {tr("Selected:", "নির্বাচিত:")} <strong>{sortedSelected.join(", ")}</strong> ({selectedTotalDocs.toLocaleString()} {tr("docs", "ডকুমেন্ট")}, ~{formatBytes(selectedTotalBytes)})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant={backupReady ? "outline" : "primary"}
                  loading={downloading}
                  disabled={!!jobState?.running}
                  onClick={() => void handleDownloadBackup()}
                >
                  <Download className="h-4 w-4" aria-hidden />
                  {backupReady ? tr("Backup downloaded ✓", "ব্যাকআপ ডাউনলোড সম্পন্ন ✓") : tr("Step 1: Download backup", "ধাপ ১: ব্যাকআপ ডাউনলোড করুন")}
                </Button>

                <Button
                  type="button"
                  variant="danger"
                  disabled={!backupReady || !!jobState?.running}
                  onClick={() => setConfirmOpen(true)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  {tr("Step 2: Delete selected months", "ধাপ ২: নির্বাচিত মাস মুছুন")}
                </Button>
              </div>

              {backupReady ? (
                <p className="text-xs text-green-700">
                  {tr(
                    "Backup exported. Note: the app cannot verify the file was saved on your device — please keep it safe before deleting.",
                    "ব্যাকআপ ডাউনলোড হয়েছে। লক্ষ্য করুন: ফাইলটি আপনার ডিভাইসে সংরক্ষিত হয়েছে কিনা অ্যাপ যাচাই করতে পারে না — মুছে ফেলার আগে ফাইলটি নিরাপদে রাখুন।",
                  )}
                </p>
              ) : (
                <p className="text-xs text-muted">
                  {tr("Step 1 (mandatory backup) must finish before deletion is enabled.", "মুছে ফেলার আগে ধাপ ১ (বাধ্যতামূলক ব্যাকআপ) সম্পন্ন করতে হবে।")}
                </p>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      <Modal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={tr("Confirm permanent data cleanup", "স্থায়ীভাবে ডেটা মোছা নিশ্চিত করুন")}
        description={tr("This action is irreversible. Detailed records for the selected months will be permanently deleted.", "এই কাজটি অপরিবর্তনীয়। নির্বাচিত মাসগুলোর বিস্তারিত রেকর্ড স্থায়ীভাবে মুছে যাবে।")}
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-900">
            <p className="flex items-center gap-1.5 font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
              {tr("Permanently deleted:", "স্থায়ীভাবে মুছে যাবে:")}
            </p>
            <p className="mt-1">
              {tr(
                "Daily meal entries, meal point/rate history, meal requests, payment records, detailed ledger rows, expense rows (per-category history will no longer be available), fund transactions, bazar lists/assignments/purchases, and notifications.",
                "দৈনিক মিল এন্ট্রি, পয়েন্ট ও রেট ইতিহাস, মিল অনুরোধ, পেমেন্ট রেকর্ড, বিস্তারিত লেজার, খরচের তালিকা (খাতভিত্তিক ইতিহাস আর পাওয়া যাবে না), ফান্ড লেনদেন, বাজার তালিকা/ক্রয় হিসাব এবং নোটিফিকেশন।",
              )}
            </p>
          </div>

          <div className="rounded-xl border border-green-200 bg-green-50 p-3 text-green-900">
            <p className="font-semibold">{tr("Preserved (unchanged):", "অপরিবর্তিত থাকবে:")}</p>
            <p className="mt-1">
              {tr(
                "All member balances (folded into one archive adjustment per member), Meal Pool carry-over, Mess Fund available balance (folded into one Archived adjustment), and monthly summary reports & rates.",
                "সব সদস্যের ব্যালেন্স, মিল পুলের জের, মেস ফান্ডের উপলব্ধ ব্যালেন্স এবং মাসিক রিপোর্ট ও রেট।",
              )}
            </p>
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input type="checkbox" checked={alsoDeleteAudit} onChange={(e) => setAlsoDeleteAudit(e.target.checked)} />
            {tr("Also delete audit logs of selected months (excluding this purge log)", "নির্বাচিত মাসগুলোর অডিট লগও মুছুন (এই লগটি থাকবে)")}
          </label>

          <Field label={tr("Reason (min 5 characters)", "কারণ (কমপক্ষে ৫ অক্ষর)")}>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              placeholder={tr("e.g. Freeing Atlas M0 space for old months", "যেমন: পুরনো মাসের ডেটা সরিয়ে স্টোরেজ খালি করা")}
            />
          </Field>

          <Field
            label={tr(`Type "${expectedPhrase}" to confirm`, `নিশ্চিত করতে "${expectedPhrase}" লিখুন`)}
          >
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={expectedPhrase}
              autoComplete="off"
            />
          </Field>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              {tr("Cancel", "বাতিল")}
            </Button>
            <Button
              variant="danger"
              disabled={!backupReady || reason.trim().length < 5 || confirmText.trim() !== expectedPhrase}
              onClick={() => void handleStartPurge()}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              {tr("Permanently delete", "স্থায়ীভাবে মুছুন")}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
