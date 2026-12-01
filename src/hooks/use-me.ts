"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client-api";

export interface Me {
  user: { uid: string; email: string; name: string; photoURL?: string; phone?: string; status: string; role: "root" | "manager" | "member" };
  permissions: string[];
  settings: {
    messName: string;
    currency: string;
    timezone: string;
    language: "en" | "bn";
    points: { breakfast: number; lunch: number; dinner: number };
    guestPoints?: Partial<{ breakfast: number; lunch: number; dinner: number }>;
    defaultMeal: { breakfast: boolean; lunch: boolean; dinner: boolean };
    cutoff: { openDaysBefore: number; openTime: string; closeTime: string };
    nextMonthPlanningTime?: string;
    bazarBuyerCredit?: boolean;
    lowBalanceThresholdPoisha: number;
  };
}

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me"), staleTime: 60_000 });
}

export interface MemberLite {
  uid: string;
  name: string;
  photoURL?: string;
  status: "active" | "suspended";
  role: "root" | "manager" | "member";
  customPoints?: boolean;
  email?: string;
  phone?: string;
}

export function useMembers() {
  return useQuery({ queryKey: ["members"], queryFn: () => api<MemberLite[]>("/api/members"), staleTime: 60_000 });
}

export const isStaffRole = (r?: string) => r === "root" || r === "manager";
