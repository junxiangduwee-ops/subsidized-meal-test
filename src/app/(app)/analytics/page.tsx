import { getLocale, getTranslations } from 'next-intl/server';

import { Prisma } from '@prisma/client';

import { requireCapability } from '@/lib/session';
import { formatSen } from '@/lib/money';
import { getAnalyticsDashboard } from '@/lib/cache';
import { prisma } from '@/lib/prisma';
import { isEntityConfigured, getEntityCredentials } from '@/lib/entity-config';
import { PageHeader, Section, Stat, EmptyState } from '@/components/ui';

import { RestaurantShareChart, SpendChart, WeekdayChart, WeeklyDemandChart } from './charts';
import { EntityTabs } from './entity-tabs';

export const dynamic = 'force-dynamic';

const RANGES = [4, 8, 12, 26, 0] as const; // 0 = all time

// ── HitPay balance fetch ──────────────────────────────────────────────────────
type HitPayWallet = {
  available: number;
  pending: number;
  reserve: number;
};

async function fetchHitPayBalance(apiKey: string, mode: string): Promise<HitPayWallet | null> {
  const base =
    mode === 'live'
      ? 'https://api.hit-pay.com/v1'
      : 'https://api.sandbox.hit-pay.com/v1';

  try {
    const res = await fetch(`${base}/balances`, {
      headers: { 'X-BUSINESS-API-KEY': apiKey, Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;

    const data = (await res.json()) as Array<{ currency: string; wallets: HitPayWallet }>;
    const entry = data.find((d) => d.currency.toUpperCase() === 'MYR') ?? data[0];
    return entry?.wallets ?? null;
  } catch {
    return null;
  }
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ weeks?: string; entity?: string }>;
}) {
  await requireCapability('analytics:view');
  const params = await searchParams;
  const t = await getTranslations('analyticsAdmin');
  const locale = await getLocale();

  const requested = Number.parseInt(params.weeks ?? '', 10);
  const weeks = (RANGES as readonly number[]).includes(requested) ? requested : 12;
  // 0 = "all time" in the URL; pass a large sentinel so trailingWeeks() doesn't flip the date range
  const analyticsWeeks = weeks === 0 ? 9999 : weeks;

  // All entities become tabs; only configured ones show a wallet balance
  const allEntities = await prisma.entity.findMany({
    orderBy: { name: 'asc' },
    select: { code: true, name: true, hitpayKeyEncrypted: true, hitpaySaltEncrypted: true },
  });
  const configuredEntities = allEntities.filter((e) =>
    isEntityConfigured(e.code, !!(e.hitpayKeyEncrypted && e.hitpaySaltEncrypted)),
  );

  // Validate the ?entity= param against all entity codes (not just configured)
  const entityParam = params.entity ?? null;
  const activeEntity =
    entityParam && allEntities.some((e) => e.code === entityParam) ? entityParam : null;

  const cutoffDate = weeks === 0 ? null : new Date(Date.now() - weeks * 7 * 24 * 60 * 60 * 1000);
  const whereClause = cutoffDate
    ? Prisma.sql`WHERE mc."serviceWeekStart" >= ${cutoffDate}`
    : Prisma.sql``;

  const topRatedRaw = await prisma.$queryRaw<
    Array<{ dishId: string; avg: number; count: number }>
  >`
    SELECT dr."dishId", AVG(dr.value)::float AS avg, COUNT(*)::int AS count
    FROM "DishRating" dr
    JOIN "OrderItem" oi ON oi.id = dr."orderItemId"
    JOIN "Order" o      ON o.id  = oi."orderId"
    JOIN "MenuCycle" mc ON mc.id = o."cycleId"
    ${whereClause}
    GROUP BY dr."dishId"
    ORDER BY avg DESC
    LIMIT 5
  `;

  const topRatedDishIds = topRatedRaw.map((r) => r.dishId);
  const topRatedDishDetails = topRatedDishIds.length
    ? await prisma.dish.findMany({
        where: { id: { in: topRatedDishIds } },
        select: { id: true, name: true, restaurant: { select: { name: true } } },
      })
    : [];

  const dishDetailMap = new Map(topRatedDishDetails.map((d) => [d.id, d]));
  const topRatedDishes = topRatedRaw
    .map((r) => {
      const detail = dishDetailMap.get(r.dishId);
      if (!detail) return null;
      return {
        name: detail.name,
        restaurantName: detail.restaurant.name,
        avg: Number(r.avg),
        count: Number(r.count),
      };
    })
    .filter(Boolean) as Array<{ name: string; restaurantName: string; avg: number; count: number }>;

  const [{ weekly, dishes, restaurants, weekday, departments, take }, entityBalances] =
    await Promise.all([
      getAnalyticsDashboard(analyticsWeeks, locale, activeEntity ?? undefined),
      // Fetch wallet balance(s) — one entity when on an entity tab, all when on All tab
      Promise.all(
        (activeEntity ? configuredEntities.filter((e) => e.code === activeEntity) : configuredEntities).map(
          async (e) => {
            try {
              const { apiKey, mode } = await getEntityCredentials(e.code);
              const balance = await fetchHitPayBalance(apiKey, mode);
              return { code: e.code, name: e.name, balance, mode };
            } catch {
              return { code: e.code, name: e.name, balance: null, mode: 'sandbox' };
            }
          },
        ),
      ),
    ]);

  const totalMeals = weekly.reduce((s, w) => s + w.meals, 0);
  const totalOrders = weekly.reduce((s, w) => s + w.orders, 0);
  const totalGross = weekly.reduce((s, w) => s + w.grossSen, 0);
  const weeksWithData = weekly.filter((w) => w.orders > 0).length;

  const walletsWithBalance = entityBalances.filter((e) => e.balance !== null);

  const rangeSwitcher = (
    <form method="get" className="flex items-center gap-2">
      {activeEntity && <input type="hidden" name="entity" value={activeEntity} />}
      <label htmlFor="weeks" className="text-xs text-slate-500">
        {t('range')}
      </label>
      <select id="weeks" name="weeks" defaultValue={String(weeks)} className="input !w-32 !py-1 text-xs">
        {RANGES.map((r) => (
          <option key={r} value={r}>
            {r === 0 ? 'All time' : t('lastNWeeks', { count: r })}
          </option>
        ))}
      </select>
      <button type="submit" className="btn-secondary btn-sm">
        {t('apply')}
      </button>
    </form>
  );

  const activeEntityName = activeEntity
    ? configuredEntities.find((e) => e.code === activeEntity)?.name ?? activeEntity
    : null;

  return (
    <>
      <PageHeader
        title={t('title')}
        subtitle={
          activeEntityName
            ? `${activeEntityName} · ${weeks === 0 ? 'all time' : `last ${weeks} weeks`}`
            : t('subtitlePaid', { weeks })
        }
        action={rangeSwitcher}
      />

      {/* ── Entity tabs ──────────────────────────────────────────────── */}
      {allEntities.length > 0 && (
        <EntityTabs
          entities={allEntities.map((e) => ({ code: e.code, name: e.name }))}
          activeEntity={activeEntity}
          weeks={weeks}
        />
      )}

      {/* ── HitPay Wallet Balances ────────────────────────────────────── */}
      {walletsWithBalance.length > 0 && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-700">HitPay Wallet</h2>
            {walletsWithBalance.some((e) => e.mode !== 'live') && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                Sandbox
              </span>
            )}
          </div>
          <div className={`grid gap-6 ${walletsWithBalance.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {walletsWithBalance.map((e) => (
              <div key={e.code}>
                {walletsWithBalance.length > 1 && (
                  <p className="mb-2 text-xs font-semibold text-slate-600">{e.name}</p>
                )}
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Available</p>
                    <p className="mt-0.5 text-lg font-semibold text-emerald-700">
                      RM {e.balance!.available.toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Pending</p>
                    <p className="mt-0.5 text-lg font-semibold text-amber-600">
                      RM {e.balance!.pending.toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Reserve</p>
                    <p className="mt-0.5 text-lg font-semibold text-slate-700">
                      RM {e.balance!.reserve.toFixed(2)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-400">Live from HitPay · Refreshes on every page load</p>
        </div>
      )}

      {/* ── Empty state ───────────────────────────────────────────────── */}
      {totalOrders === 0 && (
        <EmptyState
          title={t('noOrdersInRange')}
          hint={
            activeEntity
              ? `No paid orders found for ${activeEntityName} in the last ${weeks} weeks.`
              : t('noOrdersInRangeHint')
          }
        />
      )}

      {totalOrders > 0 && (
        <>
          {/* ── 4 stat boxes ───────────────────────────────────────────── */}
          <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label={t('mealsServed')} value={totalMeals.toLocaleString()} hint={t('ordersHint', { count: totalOrders })} />
            <Stat
              label={t('participation')}
              value={`${Math.round(take.rate * 100)}%`}
              hint={t('participationHint', { ordered: take.ordered, eligible: take.eligible })}
            />
            <Stat
              label={t('avgMealsPerWeek')}
              value={weeksWithData ? Math.round(totalMeals / weeksWithData).toLocaleString() : '0'}
              hint={t('weeksWithOrders', { count: weeksWithData })}
            />
            <Stat
              label={t('avgMealValue')}
              value={totalMeals ? formatSen(Math.round(totalGross / totalMeals)) : formatSen(0)}
              hint={t('grossBeforeSubsidy')}
            />
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-2">
            <Section title={t('demandByWeek')} description={t('demandByWeekDesc')}>
              <div className="p-4">
                <WeeklyDemandChart
                  data={weekly.map((w) => ({ label: w.label.split(' - ')[0], meals: w.meals, orders: w.orders }))}
                />
              </div>
            </Section>

            <Section title={t('whoPaysWhat')} description={t('whoPaysWhatDesc')}>
              <div className="p-4">
                <SpendChart
                  data={weekly.map((w) => ({
                    label: w.label.split(' - ')[0],
                    staff: w.netSen,
                    company: w.subsidySen,
                  }))}
                />
              </div>
            </Section>

            <Section title={t('demandByWeekday')} description={t('demandByWeekdayDesc')}>
              <div className="p-4">
                <WeekdayChart data={weekday} />
              </div>
            </Section>

            <Section title={t('restaurantShare')} description={t('restaurantShareDesc')}>
              <div className="p-4">
                <RestaurantShareChart data={restaurants.slice(0, 7)} />
              </div>
            </Section>
          </div>

          <div className="mb-6 grid gap-6 xl:grid-cols-2">
            <Section title={t('mostOrderedDishes')} description={t('mostOrderedDishesDesc')}>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('dish')}</th>
                      <th>{t('restaurant')}</th>
                      <th className="text-center">{t('portions')}</th>
                      <th className="num">{t('foodValue')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dishes.map((d) => (
                      <tr key={`${d.restaurantName}-${d.dishName}`}>
                        <td className="font-medium text-slate-900">{d.dishName}</td>
                        <td className="text-slate-600">{d.restaurantName}</td>
                        <td className="text-center text-slate-900">{d.quantity}</td>
                        <td className="num text-slate-600">{formatSen(d.grossSen)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section title={t('byDepartment')} description={t('byDepartmentDesc')}>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('department')}</th>
                      <th className="text-center">{t('people')}</th>
                      <th className="text-center">{t('orders')}</th>
                      <th className="num">{t('foodValue')}</th>
                      <th className="num">{t('subsidy')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {departments.map((d) => (
                      <tr key={d.department}>
                        <td className="font-medium text-slate-900">{d.department}</td>
                        <td className="text-center text-slate-600">{d.people}</td>
                        <td className="text-center text-slate-600">{d.orders}</td>
                        <td className="num text-slate-900">{formatSen(d.grossSen)}</td>
                        <td className="num text-emerald-700">{formatSen(d.subsidySen)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </div>

          {/* ── Top rated dishes (all-time) ──────────────────────────── */}
          <Section
            title="Top Rated Dishes"
            description={topRatedDishes.length > 0
              ? weeks === 0
                ? 'All-time highest-rated, by staff ratings'
                : `Last ${weeks} weeks of service · highest-rated, by staff ratings`
              : undefined}
          >
            {topRatedDishes.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-400">No ratings yet — ratings appear here once staff start rating their meals.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th className="w-6">#</th>
                      <th>Dish</th>
                      <th>Restaurant</th>
                      <th className="text-center">Avg Rating</th>
                      <th className="text-center">Ratings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topRatedDishes.map((d, i) => (
                      <tr key={`${d.restaurantName}-${d.name}`}>
                        <td className="text-xs font-semibold text-slate-400">{i + 1}</td>
                        <td className="font-medium text-slate-900">{d.name}</td>
                        <td className="text-slate-600">{d.restaurantName}</td>
                        <td className="text-center">
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-500">
                            ★ {d.avg.toFixed(1)}
                          </span>
                        </td>
                        <td className="text-center text-slate-500 text-sm">{d.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </>
  );
}
