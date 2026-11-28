import { formatBdt } from "@/lib/domain/money";
import { formatPoints } from "@/lib/domain/points";

export type AuditCategory = "meal" | "payment" | "fund" | "bazar" | "month" | "member" | "settings" | "other";
export type BadgeTone = "gray" | "orange" | "green" | "red" | "yellow" | "blue";

export interface AuditEntry {
  _id: string;
  actorUid: string;
  actorName: string;
  actorRole: "root" | "manager" | "member";
  action: string;
  targetType: string;
  targetId?: string;
  subjectUid?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  createdAt: string;
}

export interface AuditHighlight {
  label?: string;
  value: string;
  tone?: BadgeTone;
}

export interface AuditChangeRow {
  label: string;
  before?: string;
  after?: string;
  changed: boolean;
}

export interface AuditMemberSnapshot {
  uid: string;
  name: string;
  points: string;
  charge: string;
}

export interface FormattedAudit {
  category: AuditCategory;
  tone: BadgeTone;
  title: string;
  targetLabel?: string;
  highlights: AuditHighlight[];
  changes: AuditChangeRow[];
  memberSnapshots?: AuditMemberSnapshot[];
}

export type MemberResolver = (uid?: string | null) => string | undefined;

const FIELD_LABELS: Record<string, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  amountPoisha: "Amount",
  effectPoisha: "Balance Effect",
  ratePoisha: "Meal Rate",
  totalPoisha: "Total Amount",
  totalChargePoisha: "Total Meal Charge",
  totalPointsH: "Total Points",
  lowBalanceThresholdPoisha: "Low Balance Threshold",
  method: "Payment Method",
  reference: "Reference",
  date: "Date",
  shoppingDate: "Shopping Date",
  paymentDate: "Payment Date",
  direction: "Direction",
  category: "Category",
  categorySlug: "Category",
  title: "Title",
  name: "Name",
  nameBn: "Name (Bangla)",
  phone: "Phone",
  status: "Status",
  active: "Active",
  defaultUnit: "Default Unit",
  items: "Items",
  assignees: "Assignees",
  members: "Members",
  bucket: "Entry Type",
  managerUid: "Manager",
  messName: "Mess Name",
  currency: "Currency",
  timezone: "Timezone",
  dateFormat: "Date Format",
  language: "Language",
  openDaysBefore: "Open Days Before",
  openTime: "Opens At",
  closeTime: "Closes At",
  email: "Email Alerts",
  payment: "Payment Alerts",
  bazar: "Bazar Alerts",
  mealOverride: "Meal Override Alerts",
  lowBalance: "Low Balance Alerts",
  address: "Address",
  notes: "Notes",
};

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  bkash: "bKash",
  nagad: "Nagad",
  bank: "Bank Transfer",
  other: "Other",
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export function fmtShortDate(isoDate: string): string {
  if (!DATE_RE.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtMonth(ym: string): string {
  if (!MONTH_RE.test(ym)) return ym;
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

function humanizeKey(key: string): string {
  const leaf = key.split(".").pop() ?? key;
  if (FIELD_LABELS[leaf]) return FIELD_LABELS[leaf];
  return leaf
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_.-]/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

function flattenObject(obj: unknown, prefix = ""): Record<string, unknown> {
  if (!isPlainObject(obj)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v)) {
      const nested = flattenObject(v, path);
      Object.assign(out, nested);
    } else if (!Array.isArray(v)) {
      out[path] = v;
    }
  }
  return out;
}

function formatFieldValue(key: string, value: unknown, action: string, resolveMember: MemberResolver): string {
  if (value === undefined) return "—";
  if (value === null) return key.endsWith("Uid") ? "None" : "Not set";

  const leaf = key.split(".").pop() ?? key;

  if (key === "managerUid" || leaf === "managerUid") {
    return typeof value === "string" ? (resolveMember(value) ?? value) : "None";
  }
  if ((leaf.endsWith("Poisha") || key.startsWith("dateRates.")) && typeof value === "number") {
    return formatBdt(value);
  }
  if ((leaf.endsWith("PointsH") || key.startsWith("points.") || action.startsWith("meal_points")) && typeof value === "number") {
    return `${formatPoints(value)} pts`;
  }
  if (typeof value === "boolean") {
    if (leaf === "breakfast" || leaf === "lunch" || leaf === "dinner") return value ? "ON" : "OFF";
    if (leaf === "active") return value ? "Active" : "Inactive";
    return value ? "Enabled" : "Disabled";
  }
  if (typeof value === "number") {
    return value.toLocaleString("en-US");
  }
  if (typeof value === "string") {
    if (DATE_RE.test(value)) return fmtShortDate(value);
    if (MONTH_RE.test(value)) return fmtMonth(value);
    if (leaf === "method" && METHOD_LABELS[value]) return METHOD_LABELS[value];
    if (leaf === "language") return value === "bn" ? "বাংলা (Bengali)" : "English";
    if (leaf === "direction") return value === "in" ? "Money In" : value === "out" ? "Money Out" : value;
    if (leaf === "status" || leaf === "bucket") return value.charAt(0).toUpperCase() + value.slice(1);
    return value;
  }
  return String(value);
}

function extractTargetLabel(entry: AuditEntry): string | undefined {
  const tid = entry.targetId;
  if (!tid) return undefined;
  if (tid.includes("|")) {
    const [, datePart] = tid.split("|");
    if (datePart && DATE_RE.test(datePart)) return fmtShortDate(datePart);
  }
  if (DATE_RE.test(tid)) return fmtShortDate(tid);
  if (MONTH_RE.test(tid)) return fmtMonth(tid);
  if (entry.targetType === "bazar_category") return tid.replace(/-/g, " ");
  return undefined;
}

function getActionMeta(entry: AuditEntry, subjectName?: string): { category: AuditCategory; tone: BadgeTone; title: string } {
  const who = subjectName ?? "member";
  const a = entry.action;

  switch (a) {
    case "meal.self_change":
      return { category: "meal", tone: "orange", title: "Updated own meals" };
    case "meal.manager_change":
      return {
        category: "meal",
        tone: "orange",
        title: entry.subjectUid === entry.actorUid ? "Updated own meals" : `Updated meals for ${who}`,
      };
    case "meal.exception_request":
      return { category: "meal", tone: "yellow", title: "Requested a meal exception" };
    case "meal.exception_approve":
      return { category: "meal", tone: "green", title: `Approved meal request for ${who}` };
    case "meal.exception_reject":
      return { category: "meal", tone: "red", title: `Rejected meal request for ${who}` };
    case "meal_points.monthly":
      return { category: "meal", tone: "orange", title: "Updated monthly meal points" };
    case "meal_points.daily":
      return { category: "meal", tone: "orange", title: "Updated daily meal points" };
    case "meal_rate.set":
      return { category: "meal", tone: "blue", title: "Updated monthly meal rate" };
    case "meal_rate.date_set":
      return { category: "meal", tone: "blue", title: "Updated date-specific meal rate" };

    case "ledger.deposit":
      return { category: "payment", tone: "green", title: `Recorded deposit for ${who}` };
    case "ledger.refund":
      return { category: "payment", tone: "yellow", title: `Issued refund for ${who}` };
    case "ledger.due":
      return { category: "payment", tone: "red", title: `Added due for ${who}` };
    case "ledger.adjustment":
      return { category: "payment", tone: "blue", title: `Adjusted balance for ${who}` };
    case "ledger.reverse":
      return { category: "payment", tone: "red", title: `Reversed ledger entry for ${who}` };

    case "fund.contribution":
      return { category: "fund", tone: "green", title: "Added mess fund contribution" };
    case "fund.transfer":
      return { category: "fund", tone: "blue", title: "Recorded fund transfer" };
    case "fund.other_income":
      return { category: "fund", tone: "green", title: "Recorded other fund income" };
    case "fund.other_expense":
      return { category: "fund", tone: "yellow", title: "Recorded other fund expense" };
    case "expense.create":
      return { category: "fund", tone: "yellow", title: "Recorded mess expense" };
    case "expense.void":
      return { category: "fund", tone: "red", title: "Voided mess expense" };

    case "bazar.category_create":
      return { category: "bazar", tone: "blue", title: "Created bazar category" };
    case "bazar.item_create":
      return { category: "bazar", tone: "green", title: "Added bazar item" };
    case "bazar.item_update":
      return { category: "bazar", tone: "blue", title: "Updated bazar item" };
    case "bazar.item_delete":
    case "bazar.item_soft_delete":
      return { category: "bazar", tone: "red", title: "Removed bazar item" };
    case "bazar.list_create":
      return { category: "bazar", tone: "gray", title: "Created bazar list" };
    case "bazar.list_publish":
      return { category: "bazar", tone: "orange", title: "Published bazar list" };
    case "bazar.purchase_submit":
      return { category: "bazar", tone: "blue", title: "Submitted bazar purchases" };
    case "bazar.approve":
      return { category: "bazar", tone: "green", title: "Approved bazar list" };

    case "month.finalize":
      return { category: "month", tone: "green", title: "Finalized monthly meal sheet" };
    case "month.reopen":
      return { category: "month", tone: "yellow", title: "Reopened monthly meal sheet" };

    case "member.active":
      return { category: "member", tone: "green", title: `Activated ${who}` };
    case "member.suspended":
      return { category: "member", tone: "red", title: `Suspended ${who}` };
    case "member.profile_update":
      return { category: "member", tone: "blue", title: `Updated profile for ${who}` };
    case "manager.appoint":
      return { category: "member", tone: "orange", title: `Appointed ${who} as Manager` };
    case "manager.remove":
      return { category: "member", tone: "yellow", title: "Removed Manager role" };

    case "settings.update":
      return { category: "settings", tone: "gray", title: "Updated mess settings" };

    default: {
      const cat: AuditCategory = a.startsWith("meal")
        ? "meal"
        : a.startsWith("ledger")
          ? "payment"
          : a.startsWith("fund") || a.startsWith("expense")
            ? "fund"
            : a.startsWith("bazar")
              ? "bazar"
              : a.startsWith("month")
                ? "month"
                : a.startsWith("member") || a.startsWith("manager")
                  ? "member"
                  : a.startsWith("settings")
                    ? "settings"
                    : "other";
      const label = a.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
      return { category: cat, tone: "gray", title: label };
    }
  }
}

function buildHighlights(entry: AuditEntry, resolveMember: MemberResolver): AuditHighlight[] {
  const highlights: AuditHighlight[] = [];
  const before = isPlainObject(entry.before) ? entry.before : undefined;
  const after = isPlainObject(entry.after) ? entry.after : undefined;

  if (entry.action === "meal.self_change" || entry.action === "meal.manager_change") {
    for (const m of ["breakfast", "lunch", "dinner"] as const) {
      const prev = before?.[m];
      const next = after?.[m];
      if (typeof prev === "boolean" && typeof next === "boolean" && prev !== next) {
        highlights.push({
          label: FIELD_LABELS[m],
          value: `${prev ? "ON" : "OFF"} → ${next ? "ON" : "OFF"}`,
          tone: next ? "green" : "red",
        });
      }
    }
    return highlights;
  }

  if (entry.action.startsWith("meal.exception_") && after) {
    if (typeof after.date === "string") highlights.push({ label: "For", value: fmtShortDate(after.date), tone: "gray" });
    if (isPlainObject(after.meals)) {
      for (const m of ["breakfast", "lunch", "dinner"] as const) {
        if (typeof after.meals[m] === "boolean") {
          highlights.push({
            label: FIELD_LABELS[m],
            value: after.meals[m] ? "ON" : "OFF",
            tone: after.meals[m] ? "green" : "red",
          });
        }
      }
    }
    return highlights;
  }

  if (entry.action.startsWith("meal_points.") && after) {
    for (const m of ["breakfast", "lunch", "dinner"] as const) {
      if (typeof after[m] === "number") {
        highlights.push({ label: FIELD_LABELS[m], value: `${formatPoints(after[m] as number)} pts`, tone: "orange" });
      }
    }
    return highlights;
  }

  if (entry.action.startsWith("meal_rate.") && after && typeof after.ratePoisha === "number") {
    highlights.push({ label: "Rate", value: formatBdt(after.ratePoisha), tone: "blue" });
    return highlights;
  }

  if (entry.action.startsWith("ledger.") && entry.action !== "ledger.reverse" && after) {
    if (typeof after.amountPoisha === "number") {
      const isNegative = entry.action === "ledger.due" || (typeof after.effectPoisha === "number" && after.effectPoisha < 0);
      highlights.push({
        label: "Amount",
        value: formatBdt(after.amountPoisha),
        tone: isNegative ? "red" : "green",
      });
    }
    if (typeof after.method === "string") highlights.push({ label: "Method", value: METHOD_LABELS[after.method] ?? after.method, tone: "gray" });
    if (typeof after.date === "string") highlights.push({ label: "Date", value: fmtShortDate(after.date), tone: "gray" });
    return highlights;
  }

  if (entry.action === "ledger.reverse" && before) {
    if (typeof before.bucket === "string") highlights.push({ label: "Type", value: before.bucket, tone: "gray" });
    if (typeof before.effectPoisha === "number") highlights.push({ label: "Reversed", value: formatBdt(Math.abs(before.effectPoisha)), tone: "red" });
    return highlights;
  }

  if ((entry.action.startsWith("fund.") || entry.action === "expense.create") && after) {
    if (typeof after.title === "string") highlights.push({ value: after.title, tone: "gray" });
    if (typeof after.amountPoisha === "number") {
      const out = after.direction === "out" || entry.action === "expense.create" || entry.action === "fund.other_expense";
      highlights.push({ label: "Amount", value: formatBdt(after.amountPoisha), tone: out ? "yellow" : "green" });
    }
    if (typeof after.category === "string") highlights.push({ label: "Category", value: after.category, tone: "gray" });
    if (typeof after.date === "string") highlights.push({ label: "Date", value: fmtShortDate(after.date), tone: "gray" });
    return highlights;
  }

  if (entry.action === "expense.void" && before) {
    if (typeof before.title === "string") highlights.push({ value: before.title, tone: "gray" });
    if (typeof before.amountPoisha === "number") highlights.push({ label: "Voided", value: formatBdt(before.amountPoisha), tone: "red" });
    return highlights;
  }

  if (entry.action.startsWith("bazar.")) {
    const src = after ?? before;
    if (src) {
      if (typeof src.name === "string") highlights.push({ value: src.name, tone: "gray" });
      if (typeof src.shoppingDate === "string") highlights.push({ label: "Shopping", value: fmtShortDate(src.shoppingDate), tone: "orange" });
      if (typeof src.items === "number") highlights.push({ value: `${src.items} item${src.items === 1 ? "" : "s"}`, tone: "gray" });
      if (typeof src.assignees === "number") highlights.push({ value: `${src.assignees} buyer${src.assignees === 1 ? "" : "s"}`, tone: "gray" });
      if (typeof src.totalPoisha === "number") highlights.push({ label: "Total", value: formatBdt(src.totalPoisha), tone: "green" });
    }
    return highlights;
  }

  if (entry.action === "month.finalize" && after) {
    if (typeof after.ratePoisha === "number") highlights.push({ label: "Rate", value: formatBdt(after.ratePoisha), tone: "blue" });
    if (typeof after.totalChargePoisha === "number") highlights.push({ label: "Total", value: formatBdt(after.totalChargePoisha), tone: "green" });
    if (typeof after.members === "number") highlights.push({ value: `${after.members} members`, tone: "gray" });
    return highlights;
  }

  if (entry.action === "month.reopen" && before) {
    if (typeof before.ratePoisha === "number") highlights.push({ label: "Rate", value: formatBdt(before.ratePoisha), tone: "blue" });
    if (typeof before.totalChargePoisha === "number") highlights.push({ label: "Total", value: formatBdt(before.totalChargePoisha), tone: "yellow" });
    if (Array.isArray(before.members)) highlights.push({ value: `${before.members.length} members`, tone: "gray" });
    return highlights;
  }

  if (entry.action === "manager.appoint" || entry.action === "manager.remove") {
    const prevName = typeof before?.managerUid === "string" ? resolveMember(before.managerUid) : undefined;
    const nextName = typeof after?.managerUid === "string" ? resolveMember(after.managerUid) : undefined;
    if (prevName && nextName && prevName !== nextName) {
      highlights.push({ value: `${prevName} → ${nextName}`, tone: "orange" });
    } else if (nextName) {
      highlights.push({ label: "New Manager", value: nextName, tone: "orange" });
    } else if (prevName) {
      highlights.push({ label: "Previous", value: prevName, tone: "gray" });
    }
    return highlights;
  }

  return highlights;
}

export function formatAuditEntry(entry: AuditEntry, resolveMember: MemberResolver): FormattedAudit {
  const subjectName = entry.subjectUid ? (resolveMember(entry.subjectUid) ?? entry.subjectUid) : undefined;
  const meta = getActionMeta(entry, subjectName);
  const targetLabel = extractTargetLabel(entry);
  const highlights = buildHighlights(entry, resolveMember);

  const flatBefore = flattenObject(entry.before);
  const flatAfter = flattenObject(entry.after);
  const keys = [...new Set([...Object.keys(flatBefore), ...Object.keys(flatAfter)])];

  const changes: AuditChangeRow[] = [];
  for (const key of keys) {
    // Skip redundant internal fields if there are cleaner ones, or format cleanly
    if (key === "dateRates" && Object.keys(flatAfter).length === 0 && Object.keys(flatBefore).length === 0) continue;
    const hasBefore = Object.prototype.hasOwnProperty.call(flatBefore, key);
    const hasAfter = Object.prototype.hasOwnProperty.call(flatAfter, key);
    const bStr = hasBefore ? formatFieldValue(key, flatBefore[key], entry.action, resolveMember) : undefined;
    const aStr = hasAfter ? formatFieldValue(key, flatAfter[key], entry.action, resolveMember) : undefined;
    const changed = hasBefore && hasAfter ? bStr !== aStr : true;
    changes.push({
      label: key.startsWith("dateRates.") ? `Rate (${fmtShortDate(key.slice("dateRates.".length))})` : humanizeKey(key),
      before: bStr,
      after: aStr,
      changed,
    });
  }

  let memberSnapshots: AuditMemberSnapshot[] | undefined;
  if (isPlainObject(entry.before) && Array.isArray(entry.before.members)) {
    const rows = entry.before.members
      .filter((m): m is { uid?: string; name?: string; pointsH?: number; chargePoisha?: number } => isPlainObject(m))
      .map((m) => ({
        uid: String(m.uid ?? m.name ?? ""),
        name: String(m.name ?? resolveMember(m.uid) ?? "Member"),
        points: typeof m.pointsH === "number" ? `${formatPoints(m.pointsH)} pts` : "—",
        charge: typeof m.chargePoisha === "number" ? formatBdt(m.chargePoisha) : "—",
      }));
    if (rows.length) memberSnapshots = rows;
  }

  return {
    ...meta,
    targetLabel,
    highlights,
    changes,
    memberSnapshots,
  };
}
