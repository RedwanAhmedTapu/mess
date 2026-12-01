import type { ObjectId } from "mongodb";
import type { MealFlags, MealPoints } from "@/lib/domain/points";
import type { CutoffConfig } from "@/lib/domain/cutoff";

export type Role = "root" | "manager" | "member";

export interface Base {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

export interface UserDoc {
  _id: ObjectId;
  uid: string;
  email: string;
  name: string;
  phone?: string;
  photoURL?: string;
  status: "active" | "suspended";
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date;
}

export interface NotificationPrefs {
  email: boolean;
  payment: boolean;
  bazar: boolean;
  mealOverride: boolean;
  lowBalance: boolean;
}

export interface SettingsDoc {
  _id: "main";
  messName: string;
  logoUrl?: string;
  currency: string;
  timezone: string;
  dateFormat: string;
  language: "en" | "bn";
  contact: { phone?: string; email?: string; address?: string };
  defaultMeal: MealFlags;
  points: MealPoints;
  guestPoints?: Partial<MealPoints>;
  cutoff: CutoffConfig;
  nextMonthPlanningTime: string;
  bazarBuyerCredit: boolean;
  lowBalanceThresholdPoisha: number;
  notifications: NotificationPrefs;
  managerUid: string | null;
  storageLimitMB: number;
  updatedAt: Date;
}

export interface ManagerHistoryDoc {
  _id: ObjectId;
  managerUid: string | null;
  managerName?: string;
  appointedBy: string;
  from: Date;
  to: Date | null;
  reason?: string;
}

export interface MealEntryDoc {
  _id: ObjectId;
  memberUid: string;
  date: string;
  breakfast?: boolean;
  lunch?: boolean;
  dinner?: boolean;
  updatedBy: string;
  updatedAt: Date;
  late?: boolean;
}

export interface MemberMealDefaultDoc {
  _id: ObjectId;
  memberUid: string;
  effectiveFrom: string; // YYYY-MM-DD
  flags: Partial<MealFlags>;
  setBy: string;
  setAt: Date;
  reason?: string;
}

export interface MemberPointProfileDoc {
  _id: ObjectId;
  memberUid: string;
  points: Partial<MealPoints>;
  updatedBy: string;
  updatedAt: Date;
}

export interface MemberDailyPointDoc {
  _id: ObjectId;
  memberUid: string;
  date: string;
  points: Partial<MealPoints>;
  updatedBy: string;
  updatedAt: Date;
}

export interface GuestMealDoc {
  _id: ObjectId;
  hostUid: string;
  date: string;
  meal: "breakfast" | "lunch" | "dinner";
  count: number;
  updatedBy: string;
  updatedAt: Date;
}

export interface GuestRequestDoc {
  _id: ObjectId;
  hostUid: string;
  hostName: string;
  date: string;
  meal: "breakfast" | "lunch" | "dinner";
  targetCount: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: Date;
  decidedBy?: string;
  decidedAt?: Date;
  decisionNote?: string;
}

export interface MealRequestDoc {
  _id: ObjectId;
  memberUid: string;
  memberName: string;
  date: string;
  meals: Partial<MealFlags>;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: Date;
  decidedBy?: string;
  decidedAt?: Date;
  decisionNote?: string;
}

export interface MonthlyMealSettingDoc {
  _id: ObjectId;
  month: string;
  points: Partial<MealPoints>;
  updatedBy: string;
  updatedAt: Date;
}

export interface DailyMealSettingDoc {
  _id: ObjectId;
  date: string;
  points: Partial<MealPoints>;
  updatedBy: string;
  updatedAt: Date;
}

export interface RateDoc {
  _id: ObjectId;
  month: string;
  /** optional date-specific rate */
  date?: string;
  ratePoisha: number;
  active: boolean;
  setBy: string;
  setAt: Date;
  supersededAt?: Date;
}

export interface MonthlyReportDoc {
  _id: ObjectId;
  month: string;
  status: "finalized" | "reopened";
  finalizedAt: Date;
  finalizedBy: string;
  snapshot: {
    ratePoisha: number | null;
    dateRates: Record<string, number>;
    totalPointsH: number;
    totalChargePoisha: number;
    members: { uid: string; name: string; pointsH: number; chargePoisha: number }[];
  };
  reopenedAt?: Date;
  reopenedBy?: string;
  reopenReason?: string;
  purged?: boolean;
  purgedAt?: Date;
}

export interface MonthlySummaryDoc {
  _id: ObjectId;
  month: string;
  memberUid: string;
  memberName: string;
  pointsH: number;
  chargePoisha: number;
  finalizedAt: Date;
}

export interface PaymentDoc {
  _id: ObjectId;
  memberUid: string;
  amountPoisha: number;
  paymentDate: string;
  method: "cash" | "bkash" | "nagad" | "bank" | "other";
  reference?: string;
  notes?: string;
  clientRequestId: string;
  reversed: boolean;
  reversedAt?: Date;
  reversalReason?: string;
  createdAt: Date;
  createdBy: string;
}

export type LedgerBucket = "deposit" | "refund" | "due" | "adjustment";

export interface LedgerDoc {
  _id: ObjectId;
  memberUid: string;
  bucket: LedgerBucket;
  kind: "entry" | "reversal";
  /** signed effect on member balance */
  effectPoisha: number;
  refId?: ObjectId;
  idempotencyKey: string;
  note?: string;
  date: string;
  createdAt: Date;
  createdBy: string;
}

export interface FundTxDoc {
  _id: ObjectId;
  type: "opening" | "contribution" | "income" | "expense" | "refund" | "adjustment" | "bazar" | "reversal";
  direction: "in" | "out";
  amountPoisha: number;
  date: string;
  category: string;
  description: string;
  attachmentRef?: string;
  sourceType?: "expense" | "bazar" | "manual";
  sourceKey?: string;
  legacy?: boolean;
  legacyReason?: string;
  legacyAt?: Date;
  clientRequestId?: string;
  createdAt: Date;
  createdBy: string;
  createdByName: string;
}

export interface ExpenseDoc {
  _id: ObjectId;
  title: string;
  category: string;
  amountPoisha: number;
  date: string;
  description?: string;
  paidBy?: string;
  paymentSource?: string;
  notes?: string;
  voided: boolean;
  voidReason?: string;
  clientRequestId: string;
  createdAt: Date;
  createdBy: string;
}

export interface BazarCategoryDoc {
  _id: ObjectId;
  slug: string;
  name: string;
  nameBn?: string;
  active: boolean;
  builtin: boolean;
}

export interface BazarItemDoc {
  _id: ObjectId;
  name: string;
  nameBn?: string;
  categorySlug: string;
  defaultUnit: string;
  active: boolean;
  deleted: boolean;
  createdAt: Date;
}

export interface BazarListItem {
  itemId: string;
  name: string;
  unit: string;
  requiredQtyMilli: number;
  categorySlug: string;
}

export interface BazarEntryItem {
  name: string;
  categorySlug?: string;
  unit?: string;
  qtyMilli?: number;
  unitPricePoisha?: number;
  totalPoisha?: number;
}

export interface BazarEntryDoc {
  _id: ObjectId;
  buyerUid: string;
  date: string; // YYYY-MM-DD shopping date
  totalPoisha: number;
  items?: BazarEntryItem[];
  note?: string;
  status: "pending" | "approved" | "rejected" | "voided";
  rejectionReason?: string;
  approvedBy?: string;
  approvedAt?: Date;
  voidedBy?: string;
  voidedAt?: Date;
  voidReason?: string;
  clientRequestId: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

export interface BazarListDoc {
  _id: ObjectId;
  shoppingDate: string;
  items: BazarListItem[];
  assigneeUids: string[];
  instructions?: string;
  status: "draft" | "published" | "submitted" | "approved";
  totalPoisha?: number;
  approvedBy?: string;
  approvedAt?: Date;
  createdAt: Date;
  createdBy: string;
}

export interface BazarAssignmentDoc {
  _id: ObjectId;
  listId: ObjectId;
  memberUid: string;
  itemIds: string[];
  status: "pending" | "submitted";
  submittedAt?: Date;
  createdAt: Date;
}

export interface BazarPurchaseDoc {
  _id: ObjectId;
  listId: ObjectId;
  assignmentId: ObjectId;
  buyerUid: string;
  itemId: string;
  name: string;
  unit: string;
  requiredQtyMilli: number;
  purchasedQtyMilli: number;
  unitPricePoisha: number | null;
  totalPoisha: number;
  unavailable: boolean;
  extra: boolean;
  notes?: string;
  receiptRef?: string;
  createdAt: Date;
}

export interface NotificationDoc {
  _id: ObjectId;
  userUid: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  dedupeKey?: string;
  emailStatus: "none" | "pending" | "sent" | "failed";
  email?: { to: string; subject: string; html: string };
  emailError?: string;
  emailAttempts: number;
  createdAt: Date;
}

export interface AuditDoc {
  _id: ObjectId;
  actorUid: string;
  actorName: string;
  actorRole: Role;
  action: string;
  targetType: string;
  targetId?: string;
  /** member this action concerns, so members can view their own history */
  subjectUid?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  ip?: string;
  createdAt: Date;
}

export interface PurgedMonthDoc {
  _id: ObjectId;
  month: string;
  purgedAt: Date;
  purgedBy: string;
  reason: string;
  counts: Record<string, number>;
  totals: {
    depositsPoisha: number;
    refundsPoisha: number;
    duesPoisha: number;
    adjustmentsPoisha: number;
    chargesPoisha: number;
    bazarApprovedPoisha: number;
    fundInPoisha: number;
    fundOutPoisha: number;
    ratePoisha: number | null;
    totalPointsH: number;
    managerUid: string | null;
    managerName: string | null;
  };
  memberClosing: { uid: string; name: string; netPoisha: number }[];
  poolRemainingPoisha: number;
  incomplete?: boolean;
}

export interface PurgeTokenDoc {
  _id: ObjectId;
  tokenHash: string;
  months: string[];
  uid: string;
  ready: boolean;
  createdAt: Date;
  expiresAt: Date;
  usedAt?: Date;
}

export interface PurgeJobDoc {
  _id: ObjectId;
  months: string[];
  reason: string;
  alsoDeleteAudit: boolean;
  status: "running" | "done" | "failed";
  actorUid: string;
  actorName: string;
  auditId?: ObjectId;
  foldedMonths: string[];
  preCheck: {
    balances: Record<string, number>;
    poolRemainingPoisha: number;
    fundAvailablePoisha: number;
  };
  postCheck?: {
    verified: boolean;
    balancesMatch: boolean;
    poolMatch: boolean;
    fundMatch: boolean;
  };
  progress: Record<string, Record<string, number>>;
  totalDeleted: number;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
}
