import type { WindowStatus } from "./cutoff";
import { MEALS, type Meal, type MealFlags, type MealPoints, type PointsH } from "./points";

export interface BoardMember {
  uid: string;
  name: string;
  joinDate: string; // YYYY-MM-DD
  customPoints?: boolean;
}

export interface BoardMemberLite {
  uid: string;
  name: string;
  customPoints?: boolean;
}

export interface BoardGuestEntry {
  hostUid: string;
  hostName: string;
  count: number;
  pointsH: PointsH;
}

export interface BoardSessionSummary {
  on: BoardMemberLite[];
  off: BoardMemberLite[];
  guests: BoardGuestEntry[];
  guestCount: number;
}

export interface BoardDay {
  date: string;
  status: WindowStatus;
  points: MealPoints;
  meals: Record<Meal, BoardSessionSummary>;
  totalMeals: number;
  totalGuestMeals: number;
  totalPointsH: PointsH;
}

export interface MealBoardData {
  month: string;
  days: BoardDay[];
  totals: {
    breakfast: number;
    lunch: number;
    dinner: number;
    guestMeals: number;
    pointsH: PointsH;
  };
}

export interface BuildMealBoardInput {
  month: string;
  days: { date: string; status: WindowStatus; points: MealPoints }[];
  members: BoardMember[];
  resolveFlags: (uid: string, date: string) => MealFlags;
  resolveMemberPoints?: (uid: string, date: string) => MealPoints;
  guestsForDay?: (date: string) => Record<Meal, BoardGuestEntry[]>;
}

/**
 * Pure Daily Meal Board aggregation.
 * Only active members passed in are included, and only for dates >= member.joinDate.
 * Within each session, `on` lists all ON members and `off` lists all OFF members,
 * and `guests` lists host breakdown for that date & session.
 */
export function buildMealBoard(input: BuildMealBoardInput): MealBoardData {
  const totals = { breakfast: 0, lunch: 0, dinner: 0, guestMeals: 0, pointsH: 0 };

  const days: BoardDay[] = input.days.map((d) => {
    const dayGuests = input.guestsForDay?.(d.date);
    const meals: Record<Meal, BoardSessionSummary> = {
      breakfast: { on: [], off: [], guests: dayGuests?.breakfast ?? [], guestCount: 0 },
      lunch: { on: [], off: [], guests: dayGuests?.lunch ?? [], guestCount: 0 },
      dinner: { on: [], off: [], guests: dayGuests?.dinner ?? [], guestCount: 0 },
    };
    let totalMeals = 0;
    let totalGuestMeals = 0;
    let totalPointsH = 0;

    for (const m of input.members) {
      if (m.joinDate > d.date) continue;
      const flags = input.resolveFlags(m.uid, d.date);
      const pts = input.resolveMemberPoints ? input.resolveMemberPoints(m.uid, d.date) : d.points;
      const lite: BoardMemberLite = m.customPoints ? { uid: m.uid, name: m.name, customPoints: true } : { uid: m.uid, name: m.name };
      for (const session of MEALS) {
        if (flags[session]) {
          meals[session].on.push(lite);
          totalMeals += 1;
          totalPointsH += pts[session];
          totals[session] += 1;
        } else {
          meals[session].off.push(lite);
        }
      }
    }

    for (const session of MEALS) {
      const gList = meals[session].guests;
      let gCount = 0;
      for (const g of gList) {
        gCount += g.count;
        totalMeals += g.count;
        totalGuestMeals += g.count;
        totalPointsH += g.pointsH;
        totals.guestMeals += g.count;
      }
      meals[session].guestCount = gCount;
    }

    totals.pointsH += totalPointsH;
    return {
      date: d.date,
      status: d.status,
      points: d.points,
      meals,
      totalMeals,
      totalGuestMeals,
      totalPointsH,
    };
  });

  return { month: input.month, days, totals };
}
