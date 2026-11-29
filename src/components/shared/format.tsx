"use client";

import { formatBdt } from "@/lib/domain/money";
import { formatPoints } from "@/lib/domain/points";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function Money({ poisha, signed, className }: { poisha: number; signed?: boolean; className?: string }) {
  return <span className={cn("tabular-nums", poisha < 0 && signed && "font-semibold text-danger", className)}>{formatBdt(poisha)}</span>;
}

export function Pts({ h }: { h: number }) {
  return <span className="tabular-nums">{formatPoints(h)}</span>;
}

export function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  const { lang, tr } = useI18n();
  const [y, m] = value.split("-").map(Number);
  const years = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - 3 + i);
  const monthsEn = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthsBn = ["জানু", "ফেব", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্ট", "অক্টো", "নভে", "ডিসে"];
  const months = lang === "bn" ? monthsBn : monthsEn;
  const sel = "min-h-10 rounded-xl border border-border bg-surface px-2 text-sm";
  return (
    <div className="flex gap-2">
      <select className={sel} aria-label={tr("Month", "মাস")} value={m} onChange={(e) => onChange(`${y}-${String(e.target.value).padStart(2, "0")}`)}>
        {months.map((n, i) => (
          <option key={monthsEn[i]} value={i + 1}>
            {n}
          </option>
        ))}
      </select>
      <select className={sel} aria-label={tr("Year", "বছর")} value={y} onChange={(e) => onChange(`${e.target.value}-${String(m).padStart(2, "0")}`)}>
        {years.map((yy) => (
          <option key={yy} value={yy}>
            {yy}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Parses user-typed BDT into poisha with the same integer-safe parser as the server. */
export { parseBdtToPoisha } from "@/lib/domain/money";
