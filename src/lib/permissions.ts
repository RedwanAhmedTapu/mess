import type { Role } from "@/models/types";

export const PERMISSIONS = {
  "manager.appoint": ["root"],
  "settings.write": ["root", "manager"],
  "members.manage": ["root", "manager"],
  "meals.override": ["root", "manager"],
  "meals.configure": ["root", "manager"],
  "rates.manage": ["root", "manager"],
  "payments.write": ["root", "manager"],
  "fund.write": ["root", "manager"],
  "expenses.write": ["root", "manager"],
  "bazar.manage": ["root", "manager"],
  "reports.export": ["root", "manager"],
  "audit.all": ["root", "manager"],
  "system.storage": ["root", "manager"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, perm: Permission): boolean {
  return (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export function isStaff(role: Role): boolean {
  return role === "root" || role === "manager";
}
