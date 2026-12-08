import { getLocale } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { containsInsensitive } from '@/lib/db-compat';
import { autoConfirmPastMeals, isCutoffPassed } from '@/lib/meal-receipt';
import { getSiteSettings, formatCutoffHour } from '@/lib/settings';
import { todayInAppTz, toDateKey, addDays, formatDate, formatDateTime, formatWeekRange } from '@/lib/cycle';
import { PageHeader, Section, EmptyState } from '@/components/ui';
import { MealReceiptButton } from '@/components/meal-receipt-button';
import { MealsTable } from './meals-table';
import type { MealRow } from './meals-table';
import { StarPicker } from './star-picker';

export const dynamic = 'force-dynamic';

const STATUS_OPTIONS = [
  { value: '1', label: 'Upcoming' },
  { value: '2', label: 'Confirmed' },
  { value: '3', label: 'Auto' },
  { value: '4', label: 'Pending' },
  { value: '5', label: 'Missing' },
];

function computeItemStatus(item: {
  serviceDate: Date;
  receivedAt: Date | null;
  receivedBySystem: boolean;
  notReceivedAt: Date | null;
}, todayKey: string): number {
  if (item.notReceivedAt !== null) return 5;
  if (item.receivedAt) return item.receivedBySystem ? 3 : 2;
  if (toDateKey(item.serviceDate) < todayKey) return 4;
  return 1;
}

export default async function MyMealsPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string; restaurant?: string; status?: string }>;
}) {
  const user = await requireCapability('order:place');
  const locale = await getLocale();
  const params = await searchParams;
  const selectedWeek = params.week ?? '';
  const selectedRestaurant = params.restaurant ?? '';
  const selectedStatus = params.status ?? '';

  await autoConfirmPastMeals(user.id);

  const today = todayInAppTz();
  const todayKey = toDateKey(today);
  const tomorrow = addDays(today, 1);
  const tomorrowKey = toDateKey(tomorrow);

  const selectedWeekDate = selectedWeek ? new Date(selectedWeek + 'T00:00:00.000Z') : null;
  const weekFilter = selectedWeekDate ? { cycle: { serviceWeekStart: selectedWeekDate } } : {};
  const restaurantFilter = selectedRestaurant
    ? { restaurantName: containsInsensitive(selectedRestaurant) }
    : {};

  const commonSelect = {
    id: true,
    dishName: true,
    restaurantName: true,
    serviceDate: true,
    receivedAt: true,
    receivedBySystem: true,
    notReceivedAt: true,
    order: {
      select: {
        cycle: { select: { serviceWeekStart: true } },
        paidAt: true,
        submittedAt: true,
      },
    },
  };

  const [settings, availableWeeks, userRestaurants, todayItems, allOtherItems] = await Promise.all([
    getSiteSettings(),
    prisma.menuCycle.findMany({
      where: { orders: { some: { userId: user.id, status: 'PAID' } } },
      select: { serviceWeekStart: true },
      orderBy: { serviceWeekStart: 'desc' },
    }),
    prisma.orderItem.findMany({
      where: { order: { userId: user.id, status: 'PAID' } },
      select: { restaurantName: true },
      distinct: ['restaurantName'],
      orderBy: { restaurantName: 'asc' },
    }),
    prisma.orderItem.findMany({
      where: {
        serviceDate: new Date(todayKey + 'T00:00:00.000Z'),
        ...restaurantFilter,
        order: { userId: user.id, status: 'PAID' },
      },
      select: commonSelect,
      orderBy: { dishName: 'asc' },
    }),
    prisma.orderItem.findMany({
      where: {
        OR: [
          { serviceDate: { lt: new Date(todayKey + 'T00:00:00.000Z') } },
          { serviceDate: { gte: new Date(tomorrowKey + 'T00:00:00.000Z') } },
        ],
        ...restaurantFilter,
        order: { userId: user.id, status: 'PAID', ...weekFilter },
      },
      select: commonSelect,
      orderBy: { serviceDate: 'desc' },
      take: 200,
    }),
  ]);

  // Fetch ratings for all displayed items in a single query
  const allItemIds = [...allOtherItems.map((i) => i.id), ...todayItems.map((i) => i.id)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ratingsRaw = allItemIds.length > 0 ? await (prisma as any).dishRating.findMany({
    where: { orderItemId: { in: allItemIds }, userId: user.id },
    select: { orderItemId: true, value: true },
  }) : [];
  const ratingsByItemId = new Map<string, number>(
    (ratingsRaw as Array<{ orderItemId: string; value: number }>).map((r) => [r.orderItemId, r.value])
  );

  const statusNum = selectedStatus ? parseInt(selectedStatus, 10) : null;
  const filteredOtherItems = statusNum !== null
    ? allOtherItems.filter(item => computeItemStatus(item, todayKey) === statusNum)
    : allOtherItems;

  const cutoffPassed = await isCutoffPassed(todayKey);
  const cutoffLabel = formatCutoffHour(settings.mealReceiptCutoffHour);

  // Group by week
  const byWeek = new Map<string, typeof allOtherItems>();
  for (const item of filteredOtherItems) {
    const weekKey = toDateKey(item.order.cycle.serviceWeekStart);
    const bucket = byWeek.get(weekKey);
    if (bucket) bucket.push(item);
    else byWeek.set(weekKey, [item]);
  }

  const sortedWeeks = [...byWeek.entries()].sort(([a], [b]) => {
    const aDate = new Date(a + 'T00:00:00.000Z');
    const bDate = new Date(b + 'T00:00:00.000Z');
    const aFuture = aDate >= tomorrow;
    const bFuture = bDate >= tomorrow;
    if (aFuture && bFuture) return aDate.getTime() - bDate.getTime();
    if (!aFuture && !bFuture) return bDate.getTime() - aDate.getTime();
    return aFuture ? -1 : 1;
  });

  return (
    <>
      <PageHeader
        title="My Meals"
        subtitle="Confirm you received your meal. Your upcoming and past meals are shown below."
      />

      {/* ── Filters ───────────────────────────────────────────────────── */}
      {availableWeeks.length > 0 && (
        <div className="mb-6">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Service Week</span>
              <select name="week" defaultValue={selectedWeek} className="input !py-1 text-sm">
                <option value="">All weeks</option>
                {availableWeeks.map((c) => {
                  const key = toDateKey(c.serviceWeekStart);
                  return <option key={key} value={key}>{formatWeekRange(c.serviceWeekStart, locale)}</option>;
                })}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Status</span>
              <select name="status" defaultValue={selectedStatus} className="input !py-1 text-sm">
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map(({ value, label }) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            {userRestaurants.length > 1 && (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">Restaurant</span>
                <select name="restaurant" defaultValue={selectedRestaurant} className="input !py-1 text-sm">
                  <option value="">All restaurants</option>
                  {userRestaurants.map(({ restaurantName }) => (
                    <option key={restaurantName} value={restaurantName}>{restaurantName}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button type="submit" className="btn-secondary btn-sm">Filter</button>
              {(selectedWeek || selectedStatus || selectedRestaurant) && (
                <a href="/my-meals" className="text-xs text-slate-400 hover:text-slate-600 underline">Clear</a>
              )}
            </div>
          </form>
        </div>
      )}

      {/* ── Today's meals ─────────────────────────────────────────────── */}
      {todayItems.length === 0 ? (
        <div className="mb-6 rounded-xl border border-slate-200 bg-slate-50 px-5 py-8 text-center">
          <p className="text-sm font-medium text-slate-700">No paid meals for today</p>
          <p className="mt-1 text-xs text-slate-400">{formatDate(today, 'full', locale)}</p>
        </div>
      ) : (
        <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="mb-3 flex items-center gap-2">
            <svg className="h-5 w-5 text-emerald-600" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round"
                d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 9v7.5" />
            </svg>
            <h2 className="text-sm font-semibold text-emerald-900">
              Today &mdash; {formatDate(today, 'full', locale)}
            </h2>
          </div>

          {todayItems.every((i) => i.receivedAt !== null) ? (
            <p className="mb-3 text-xs text-emerald-700">All your meals for today are confirmed. Thank you!</p>
          ) : (
            <p className="mb-3 text-xs text-emerald-700">
              Please confirm you received your meal. If you don&rsquo;t, it will be
              automatically confirmed at <strong>{cutoffLabel}</strong>.
            </p>
          )}

          <ul className="space-y-3">
            {todayItems.map((item) => (
              <li key={item.id}
                className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-slate-900">{item.dishName}</p>
                  <p className="text-xs text-slate-500">{item.restaurantName}</p>
                  {item.receivedAt && !item.notReceivedAt && (
                    <div className="mt-1.5">
                      <StarPicker
                        orderItemId={item.id}
                        initialValue={ratingsByItemId.get(item.id) ?? null}
                      />
                    </div>
                  )}
                </div>
                <MealReceiptButton
                  orderItemId={item.id}
                  receivedAt={item.receivedAt}
                  receivedBySystem={item.receivedBySystem}
                  notReceivedAt={item.notReceivedAt}
                  canUndo={!cutoffPassed && !item.receivedBySystem && (item.receivedAt !== null || item.notReceivedAt !== null)}
                  receivedAtLabel={item.receivedAt ? formatDateTime(item.receivedAt, locale) : undefined}
                />
              </li>
            ))}
          </ul>

          {todayItems.some((i) => i.receivedAt === null) && (
            <p className="mt-3 text-xs text-slate-400">Auto-confirm runs at {cutoffLabel}.</p>
          )}
        </section>
      )}

      {/* ── All other meals grouped by week ───────────────────────────── */}
      {sortedWeeks.length === 0 ? (
        <EmptyState
          title={selectedWeek || selectedStatus || selectedRestaurant ? 'No meals match your filters' : 'No meals found'}
          hint={selectedWeek || selectedStatus || selectedRestaurant ? 'Try adjusting or clearing your filters.' : 'Your meal history will appear here.'}
        />
      ) : (
        <div className="grid gap-6">
          {sortedWeeks.map(([weekKey, items]) => {
            const weekStart = new Date(weekKey + 'T00:00:00.000Z');
            const isUpcoming = toDateKey(weekStart) >= tomorrowKey;
            const confirmedCount = items.filter((i) => i.receivedAt !== null).length;
            const description = isUpcoming
              ? `${items.length} meal${items.length !== 1 ? 's' : ''} upcoming`
              : `${confirmedCount} of ${items.length} confirmed`;

            const rows: MealRow[] = items.map((item) => ({
              id: item.id,
              dishName: item.dishName,
              restaurantName: item.restaurantName,
              serviceDate: item.serviceDate.toISOString(),
              submittedAt: item.order.submittedAt?.toISOString() ?? null,
              paidAt: item.order.paidAt?.toISOString() ?? null,
              receivedAt: item.receivedAt?.toISOString() ?? null,
              receivedBySystem: item.receivedBySystem,
              hasNotReceived: item.notReceivedAt !== null,
              serviceDateKey: toDateKey(item.serviceDate),
              ratingValue: ratingsByItemId.get(item.id) ?? null,
            }));

            return (
              <Section key={weekKey} title={formatWeekRange(weekStart, locale)} description={description}>
                <MealsTable rows={rows} todayKey={todayKey} locale={locale} />
              </Section>
            );
          })}
        </div>
      )}
    </>
  );
}
