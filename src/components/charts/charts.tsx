"use client";

import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const ORANGE = "#F85606";
const GREEN = "#16A34A";
const RED = "#DC2626";
const BLUE = "#2563EB";

export function MealTrendChart({ data }: { data: { date: string; pointsH: number }[] }) {
  const d = data.map((x) => ({ day: x.date.slice(5), points: x.pointsH / 100 }));
  return (
    <div className="h-56 w-full" role="img" aria-label="Daily meal points trend">
      <ResponsiveContainer>
        <LineChart data={d} margin={{ left: -16, right: 8, top: 8 }}>
          <CartesianGrid stroke="#E5E7EB" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Line type="monotone" dataKey="points" stroke={ORANGE} strokeWidth={2} dot={false} name="Meal points" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ExpenseChart({ data }: { data: { month: string; incomePoisha: number; expensePoisha: number }[] }) {
  const d = data.map((x) => ({ month: x.month.slice(2), Income: x.incomePoisha / 100, Expense: x.expensePoisha / 100 }));
  return (
    <div className="h-56 w-full" role="img" aria-label="Monthly fund income and expenses">
      <ResponsiveContainer>
        <BarChart data={d} margin={{ left: -8, right: 8, top: 8 }}>
          <CartesianGrid stroke="#E5E7EB" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey="Income" fill={GREEN} radius={[4, 4, 0, 0]} />
          <Bar dataKey="Expense" fill={ORANGE} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BalanceChart({ data }: { data: { name: string; balancePoisha: number }[] }) {
  const d = data.map((x) => ({ name: x.name.split(" ")[0], balance: x.balancePoisha / 100 }));
  return (
    <div className="h-56 w-full" role="img" aria-label="Member balances">
      <ResponsiveContainer>
        <BarChart data={d} margin={{ left: -8, right: 8, top: 8 }}>
          <CartesianGrid stroke="#E5E7EB" vertical={false} />
          <XAxis dataKey="name" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey="balance" radius={[4, 4, 0, 0]}>
            {d.map((x, i) => (
              <Cell key={i} fill={x.balance < 0 ? RED : GREEN} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PoolChart({ data }: { data: { month: string; depositsPoisha: number; bazarPoisha: number; remainingPoisha: number }[] }) {
  const d = data.map((x) => ({
    month: x.month.slice(2),
    Collected: x.depositsPoisha / 100,
    Bazar: x.bazarPoisha / 100,
    Remaining: x.remainingPoisha / 100,
  }));
  return (
    <div className="h-60 w-full" role="img" aria-label="12-month Meal Pool deposits, bazar spent and remaining balance">
      <ResponsiveContainer>
        <ComposedChart data={d} margin={{ left: -8, right: 8, top: 8 }}>
          <CartesianGrid stroke="#E5E7EB" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          <Bar dataKey="Collected" fill={GREEN} radius={[4, 4, 0, 0]} />
          <Bar dataKey="Bazar" fill={ORANGE} radius={[4, 4, 0, 0]} />
          <Line type="monotone" dataKey="Remaining" stroke={BLUE} strokeWidth={2} dot={{ r: 2 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
