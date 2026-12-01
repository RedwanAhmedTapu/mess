import ExcelJS from "exceljs";
import { dayName } from "@/lib/domain/cutoff";

export interface SheetExportData {
  messName: string;
  month: string; // YYYY-MM
  days: string[];
  ratePoisha: number | null;
  finalized: boolean;
  rows: { name: string; cells: Record<string, { b: boolean; l: boolean; d: boolean; pointsH: number }>; totalPointsH: number; chargePoisha: number }[];
  totalPointsH: number;
  totalChargePoisha: number;
}

const ORANGE = "FFF85606";
const SOFT = "FFFFF1EA";
const border: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE5E7EB" } },
  left: { style: "thin", color: { argb: "FFE5E7EB" } },
  bottom: { style: "thin", color: { argb: "FFE5E7EB" } },
  right: { style: "thin", color: { argb: "FFE5E7EB" } },
};

export const monthLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })} ${y}`;
};

export function mealSheetFileName(month: string): string {
  return `Mess_Meal_Sheet_${monthLabel(month).replace(" ", "_")}.xlsx`;
}

export async function buildMealSheetWorkbook(d: SheetExportData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = d.messName;
  wb.created = new Date();
  const ws = wb.addWorksheet("Meal Sheet", { views: [{ state: "frozen", xSplit: 1, ySplit: 6 }] });

  const lastCol = 1 + d.days.length + 3;
  ws.mergeCells(1, 1, 1, lastCol);
  const title = ws.getCell(1, 1);
  title.value = d.messName;
  title.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ORANGE } };
  title.alignment = { vertical: "middle", horizontal: "left" };
  ws.getRow(1).height = 28;

  ws.getCell(2, 1).value = "Month";
  ws.getCell(2, 2).value = monthLabel(d.month);
  ws.getCell(3, 1).value = "Generated";
  ws.getCell(3, 2).value = new Date().toISOString().slice(0, 10);
  ws.getCell(4, 1).value = "Meal rate (৳/point)";
  ws.getCell(4, 2).value = d.ratePoisha == null ? "Not set" : d.ratePoisha / 100;
  ws.getCell(4, 2).numFmt = "#,##0.00";
  ws.getCell(5, 1).value = "Status";
  ws.getCell(5, 2).value = d.finalized ? "Finalized" : "Provisional";
  for (let r = 2; r <= 5; r++) ws.getCell(r, 1).font = { bold: true };

  const header = ["Member", ...d.days.map((x) => `${x.slice(8)} ${dayName(x)}`), "Total Points", "Rate (৳)", "Charge (৳)"];
  const hr = ws.getRow(6);
  header.forEach((h, i) => {
    const c = hr.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ORANGE } };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = border;
  });
  hr.height = 30;

  d.rows.forEach((r, idx) => {
    const row = ws.getRow(7 + idx);
    row.getCell(1).value = r.name;
    d.days.forEach((day, i) => {
      const cell = r.cells[day];
      const c = row.getCell(2 + i);
      c.value = cell ? `${cell.b ? "B" : "-"}${cell.l ? "L" : "-"}${cell.d ? "D" : "-"} (${cell.pointsH / 100})` : "";
      c.alignment = { horizontal: "center" };
    });
    const t = row.getCell(2 + d.days.length);
    t.value = r.totalPointsH / 100;
    t.numFmt = "0.00";
    const rate = row.getCell(3 + d.days.length);
    rate.value = d.ratePoisha == null ? null : d.ratePoisha / 100;
    rate.numFmt = "#,##0.00";
    const ch = row.getCell(4 + d.days.length);
    ch.value = r.chargePoisha / 100;
    ch.numFmt = "#,##0.00";
    for (let c = 1; c <= lastCol; c++) {
      row.getCell(c).border = border;
      if (idx % 2 === 1) row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAFAFA" } };
    }
  });

  const sr = ws.getRow(7 + d.rows.length);
  sr.getCell(1).value = "TOTAL";
  sr.getCell(2 + d.days.length).value = d.totalPointsH / 100;
  sr.getCell(2 + d.days.length).numFmt = "0.00";
  sr.getCell(4 + d.days.length).value = d.totalChargePoisha / 100;
  sr.getCell(4 + d.days.length).numFmt = "#,##0.00";
  for (let c = 1; c <= lastCol; c++) {
    const cell = sr.getCell(c);
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SOFT } };
    cell.border = border;
  }

  ws.getColumn(1).width = 24;
  for (let i = 0; i < d.days.length; i++) ws.getColumn(2 + i).width = 11;
  ws.getColumn(2 + d.days.length).width = 13;
  ws.getColumn(3 + d.days.length).width = 11;
  ws.getColumn(4 + d.days.length).width = 14;
  ws.addRow([]);
  ws.addRow(["Legend: B = Breakfast, L = Lunch, D = Dinner, - = OFF. Number in brackets = daily meal points."]);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export interface StatementExportRow {
  name: string;
  openingBalancePoisha: number;
  depositsPoisha: number;
  refundsPoisha: number;
  bazarCreditPoisha: number;
  positiveAdjustmentsPoisha: number;
  mealChargePoisha: number;
  duesPoisha: number;
  negativeAdjustmentsPoisha: number;
  monthNetPoisha: number;
  closingBalancePoisha: number;
}

export interface StatementExportData {
  messName: string;
  month: string;
  finalized: boolean;
  rows: StatementExportRow[];
}

export function statementFileName(month: string): string {
  return `Mess_Statement_${monthLabel(month).replace(" ", "_")}.xlsx`;
}

export async function buildStatementWorkbook(d: StatementExportData): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = d.messName;
  wb.created = new Date();
  const ws = wb.addWorksheet("Monthly Statement", { views: [{ state: "frozen", xSplit: 1, ySplit: 6 }] });

  const headers = [
    "Member",
    "Opening Balance (৳)",
    "+ Deposits (৳)",
    "+ Refunds (৳)",
    "+ Bazar Credit (৳)",
    "+ Pos. Adj (৳)",
    "− Meal Charge (৳)",
    "− Other Dues (৳)",
    "− Neg. Adj (৳)",
    "Month Net (৳)",
    "Closing Balance (৳)",
  ];
  const lastCol = headers.length;
  ws.mergeCells(1, 1, 1, lastCol);
  const title = ws.getCell(1, 1);
  title.value = `${d.messName} — Monthly Statement`;
  title.font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ORANGE } };
  title.alignment = { vertical: "middle", horizontal: "left" };
  ws.getRow(1).height = 28;

  ws.getCell(2, 1).value = "Month";
  ws.getCell(2, 2).value = monthLabel(d.month);
  ws.getCell(3, 1).value = "Generated";
  ws.getCell(3, 2).value = new Date().toISOString().slice(0, 10);
  ws.getCell(4, 1).value = "Status";
  ws.getCell(4, 2).value = d.finalized ? "Final" : "Provisional";
  for (let r = 2; r <= 4; r++) ws.getCell(r, 1).font = { bold: true };

  const hr = ws.getRow(6);
  headers.forEach((h, i) => {
    const c = hr.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ORANGE } };
    c.alignment = { horizontal: i === 0 ? "left" : "right", vertical: "middle", wrapText: true };
    c.border = border;
  });
  hr.height = 30;

  d.rows.forEach((r, idx) => {
    const row = ws.getRow(7 + idx);
    const nums = [
      r.openingBalancePoisha / 100,
      r.depositsPoisha / 100,
      r.refundsPoisha / 100,
      r.bazarCreditPoisha / 100,
      r.positiveAdjustmentsPoisha / 100,
      r.mealChargePoisha / 100,
      r.duesPoisha / 100,
      r.negativeAdjustmentsPoisha / 100,
      r.monthNetPoisha / 100,
      r.closingBalancePoisha / 100,
    ];
    row.getCell(1).value = r.name;
    nums.forEach((val, i) => {
      const cell = row.getCell(i + 2);
      cell.value = val;
      cell.numFmt = "#,##0.00";
    });
    for (let c = 1; c <= lastCol; c++) {
      row.getCell(c).border = border;
      if (idx % 2 === 1) row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAFAFA" } };
    }
  });

  const sr = ws.getRow(7 + d.rows.length);
  sr.getCell(1).value = "TOTAL";
  const sumKeys: (keyof StatementExportRow)[] = [
    "openingBalancePoisha",
    "depositsPoisha",
    "refundsPoisha",
    "bazarCreditPoisha",
    "positiveAdjustmentsPoisha",
    "mealChargePoisha",
    "duesPoisha",
    "negativeAdjustmentsPoisha",
    "monthNetPoisha",
    "closingBalancePoisha",
  ];
  sumKeys.forEach((k, i) => {
    const cell = sr.getCell(i + 2);
    cell.value = d.rows.reduce((s, r) => s + Number(r[k]), 0) / 100;
    cell.numFmt = "#,##0.00";
  });
  for (let c = 1; c <= lastCol; c++) {
    const cell = sr.getCell(c);
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SOFT } };
    cell.border = border;
  }

  ws.getColumn(1).width = 24;
  for (let c = 2; c <= lastCol; c++) ws.getColumn(c).width = 16;

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
