'use client';

import { useState } from 'react';
import { formatDate, formatDateTime } from '@/lib/cycle';
import { StarPicker } from './star-picker';

export type MealRow = {
  id: string;
  dishName: string;
  restaurantName: string;
  serviceDate: string;       // ISO
  submittedAt: string | null;
  paidAt: string | null;
  receivedAt: string | null;
  receivedBySystem: boolean;
  hasNotReceived: boolean;
  serviceDateKey: string;    // YYYY-MM-DD, for status
  ratingValue: number | null;
};

type SortCol = 'date' | 'dish' | 'restaurant' | 'orderDate' | 'paymentDate' | 'status' | 'confirmedDate' | 'rating';

const STATUS_BADGE: Record<number, { label: string; cls: string }> = {
  1: { label: 'Upcoming',  cls: 'bg-blue-100 text-blue-700' },
  2: { label: 'Confirmed', cls: 'bg-emerald-100 text-emerald-700' },
  3: { label: 'Auto',      cls: 'bg-slate-100 text-slate-600' },
  4: { label: 'Pending',   cls: 'bg-amber-100 text-amber-700' },
  5: { label: 'Missing',   cls: 'bg-red-100 text-red-700' },
};

function getStatusNum(row: MealRow, todayKey: string): number {
  if (row.hasNotReceived) return 5;
  if (row.receivedAt) return row.receivedBySystem ? 3 : 2;
  if (row.serviceDateKey < todayKey) return 4;
  return 1;
}

function nullsLast(a: string | null, b: string | null, m: number): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return m * a.localeCompare(b);
}

function sortRows(rows: MealRow[], sort: SortCol, dir: 'asc' | 'desc', todayKey: string): MealRow[] {
  const m = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    switch (sort) {
      case 'dish':          return m * a.dishName.localeCompare(b.dishName);
      case 'restaurant':    return m * a.restaurantName.localeCompare(b.restaurantName);
      case 'status':        return m * (getStatusNum(a, todayKey) - getStatusNum(b, todayKey));
      case 'orderDate':     return nullsLast(a.submittedAt, b.submittedAt, m);
      case 'paymentDate':   return nullsLast(a.paidAt, b.paidAt, m);
      case 'confirmedDate': return nullsLast(a.receivedAt, b.receivedAt, m);
      case 'rating':        return m * ((a.ratingValue ?? 0) - (b.ratingValue ?? 0));
      default:              return m * a.serviceDate.localeCompare(b.serviceDate);
    }
  });
}

export function MealsTable({
  rows,
  todayKey,
  locale,
}: {
  rows: MealRow[];
  todayKey: string;
  locale: string;
}) {
  const [sort, setSort] = useState<SortCol>('date');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');

  function handleSort(col: SortCol) {
    if (sort === col) {
      setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSort(col);
      setDir('asc');
    }
  }

  function Th({ col, label }: { col: SortCol; label: string }) {
    const active = sort === col;
    return (
      <th>
        <button
          onClick={() => handleSort(col)}
          className={`inline-flex items-center gap-0.5 transition-colors hover:text-brand-600 ${active ? 'font-semibold text-brand-600' : 'text-slate-500'}`}
        >
          {label}
          <span className={`text-xs ${active ? 'text-brand-500' : 'text-slate-300'}`}>
            {active ? (dir === 'asc' ? ' ↑' : ' ↓') : ' ↕'}
          </span>
        </button>
      </th>
    );
  }

  const sorted = sortRows(rows, sort, dir, todayKey);

  return (
    <div>
      <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <Th col="date" label="Meal Date" />
            <Th col="dish" label="Dish" />
            <Th col="restaurant" label="Restaurant" />
            <Th col="orderDate" label="Order Date" />
            <Th col="paymentDate" label="Payment Date" />
            <Th col="status" label="Status" />
            <Th col="confirmedDate" label="Receive Confirmation Date" />
            <Th col="rating" label="Rating" />
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const sn = getStatusNum(row, todayKey);
            const { label, cls } = STATUS_BADGE[sn];
            return (
              <tr key={row.id}>
                <td className="whitespace-nowrap text-slate-700">
                  {formatDate(new Date(row.serviceDate), 'long', locale)}
                </td>
                <td className="font-medium text-slate-900">{row.dishName}</td>
                <td className="text-slate-600">{row.restaurantName}</td>
                <td className="whitespace-nowrap text-xs text-slate-500">
                  {row.submittedAt ? formatDateTime(new Date(row.submittedAt), locale) : '—'}
                </td>
                <td className="whitespace-nowrap text-xs text-slate-500">
                  {row.paidAt ? formatDateTime(new Date(row.paidAt), locale) : '—'}
                </td>
                <td>
                  <span className={`badge ${cls}`}>{label}</span>
                </td>
                <td className="whitespace-nowrap text-xs text-slate-500">
                  {row.receivedAt ? formatDateTime(new Date(row.receivedAt), locale) : '—'}
                </td>
                <td>
                  {(sn === 2 || sn === 3) ? (
                    <StarPicker orderItemId={row.id} initialValue={row.ratingValue} />
                  ) : (
                    <span className="text-slate-300 text-xs">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}
