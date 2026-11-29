import type { WindowStatus } from "./cutoff";
import { MEALS, type Meal, type MealFlags, type MealPoints, type PointsH } from "./points";

export interface BoardMember {
  uid: string;
  name: string;
  joinDate: string; // YYYY-MM-DD
}

export interface BoardMemberLite {
  uid: string;
  name: string;
}

export interface BoardSessionSummary {
  on: BoardMemberLite[];
  off: BoardMemberLite[];
}

export interface BoardDay {
  date: string;
  status: WindowStatus;
  points: MealPoints;
  meals: Record<Meal, BoardSessionSummary>;
  totalMeals: number;
  totalPointsH: PointsH;
}

export interface MealBoardData {
  month: string;
  days: BoardDay[];
  totals: {
    breakfast: number;
    lunch: number;
    dinner: number;
    pointsH: PointsH;
  };
}

export interface BuildMealBoardInput {
  month: string;
  days: { date: string; status: WindowStatus; points: MealPoints }[];
  members: BoardMember[];
  resolveFlags: (uid: string, date: string) => MealFlags;
}

/**
 * Pure Daily Meal Board aggregation.
 * Only active members passed in are included, and only for dates >= member.joinDate.
 * Within each session, `on` lists all ON members and `off` lists all OFF members.
 */
export function buildMealBoard(input: BuildMealBoardInput): MealBoardData {
  const totals = { breakfast: 0, lunch: 0, dinner: 0, pointsH: 0 };

  const days: BoardDay[] = input.days.map((d) => {
    const meals: Record<Meal, BoardSessionSummary> = {
      breakfast: { on: [], off: [] },
      lunch: { on: [], off: [] },
      dinner: { on: [], off: [] },
    };
    let totalMeals = 0;
    let totalPointsH = 0;

    for (const m of input.members) {
      if (m.joinDate > d.date) continue;
      const flags = input.resolveFlags(m.uid, d.date);
      const lite: BoardMemberLite = { uid: m.uid, name: m.name };
      for (const session of MEALS) {
        if (flags[session]) {
          meals[session].on.push(lite);
          totalMeals += 1;
          totalPointsH += d.points[session];
          totals[session] += 1;
        } else {
          meals[session].off.push(lite);
        }
      }
    }

    totals.pointsH += totalPointsH;
    return {
      date: d.date,
      status: d.status,
      points: d.points,
      meals,
      totalMeals,
      totalPointsH,
    };
  });

  return { month: input.month, days, totals };
}
