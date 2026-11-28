/** Money is always stored as integer poisha (1 BDT = 100 poisha). Never use floats. */
export type Poisha = number;

const BDT_RE = /^\d{1,9}(\.\d{1,2})?$/;

/** Parse a decimal BDT string ("65", "65.5", "1200.25") into integer poisha without float math. */
export function parseBdtToPoisha(input: string): Poisha | null {
  const s = input.trim().replace(/,/g, "");
  if (!BDT_RE.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function formatBdt(p: Poisha): string {
  const sign = p < 0 ? "-" : "";
  const abs = Math.abs(p);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}৳${whole}.${frac}`;
}

export function isValidPoisha(n: unknown): n is Poisha {
  return typeof n === "number" && Number.isSafeInteger(n);
}
