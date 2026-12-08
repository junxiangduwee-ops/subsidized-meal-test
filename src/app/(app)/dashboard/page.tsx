import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { formatSen } from '@/lib/money';
import { todayInAppTz, toDateKey, formatDate, formatWeekRange, formatDateTime, cyclePhase } from '@/lib/cycle';
import { PageHeader, Section, EmptyState, StatusBadge } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const user = await requireCapability('order:place');
  const params = await searchParams;
  const locale = await getLocale();
  const t = await getTranslations('dashboard');

  const now = todayInAppTz();
  const currentDatetime = new Date(); // actual current time for orderOpenAt comparisons
  const todayUtc = new Date(toDateKey(now) + 'T00:00:00.000Z');
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const selectedMonth = params.month ?? currentMonth;

  const [year, month] = selectedMonth.split('-').map(Number);
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 1));

  const monthLabel = monthStart.toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  // Prefer the most recent cycle where ordering has already opened.
  // Falls back to the latest published cycle if none has opened yet (e.g. a future cycle was published early).
  const activeCycle =
    (await prisma.menuCycle.findFirst({
      where: { status: 'PUBLISHED', orderOpenAt: { lte: currentDatetime } },
      orderBy: { serviceWeekStart: 'desc' },
      select: { id: true, serviceWeekStart: true, orderOpenAt: true, orderCutoffAt: true, status: true },
    })) ??
    (await prisma.menuCycle.findFirst({
      where: { status: 'PUBLISHED' },
      orderBy: { serviceWeekStart: 'desc' },
      select: { id: true, serviceWeekStart: true, orderOpenAt: true, orderCutoffAt: true, status: true },
    }));

  const [upcomingItems, recentOrders, monthOrders] = await Promise.all([
    prisma.orderItem.findMany({
      where: {
        serviceDate: { gte: todayUtc },
        order: { userId: user.id, status: 'PAID' },
      },
      orderBy: { serviceDate: 'asc' },
      take: 5,
      select: {
        id: true,
        dishName: true,
        restaurantName: true,
        serviceDate: true,
        menuItem: { select: { dish: { select: { imageUrl: true } } } },
      },
    }),

    prisma.order.findMany({
      where: { userId: user.id, status: { not: 'CART' as const } },
      orderBy: { createdAt: 'desc' },
      take: 3,
      select: {
        reference: true,
        status: true,
        netSen: true,
        cycle: { select: { serviceWeekStart: true } },
      },
    }),

    prisma.order.findMany({
      where: {
        userId: user.id,
        status: 'PAID',
        paidAt: { gte: monthStart, lt: monthEnd },
      },
      select: {
        items: { select: { dishName: true, restaurantName: true, quantity: true } },
      },
    }),
  ]);

  const phase = activeCycle ? cyclePhase(activeCycle) : null;
  const isOrderingOpen = phase === 'OPEN';

  const totalOrders = monthOrders.length;
  const restaurantMap = new Map<string, number>();
  const dishMap = new Map<string, number>();
  for (const order of monthOrders) {
    for (const item of order.items) {
      restaurantMap.set(item.restaurantName, (restaurantMap.get(item.restaurantName) ?? 0) + item.quantity);
      dishMap.set(item.dishName, (dishMap.get(item.dishName) ?? 0) + item.quantity);
    }
  }

  const topRestaurants = [...restaurantMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topDishes = [...dishMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  return (
    <>
      <PageHeader
        title={t('title')}
        subtitle={user.name}
        action={
          <form method="get" className="flex items-center gap-2">
            <input
              type="month"
              name="month"
              defaultValue={selectedMonth}
              max={currentMonth}
              className="input !w-36 !py-1 text-xs"
            />
            <button type="submit" className="btn-secondary btn-sm">
              {t('view')}
            </button>
          </form>
        }
      />

      {/* ── Ordering open banner ───────────────────────────────────────────── */}
      {activeCycle && isOrderingOpen ? (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-amber-900">
                Ordering is open — {formatWeekRange(activeCycle.serviceWeekStart, locale)}
              </p>
              {activeCycle.orderCutoffAt ? (
                <p className="mt-0.5 text-xs text-amber-700">
                  Closes {formatDateTime(activeCycle.orderCutoffAt, locale)}
                </p>
              ) : null}
            </div>
            <Link href="/menu" className="btn-primary btn-sm shrink-0">
              Order Now
            </Link>
          </div>
        </div>
      ) : null}

      {/* ── Upcoming meals + Recent orders ────────────────────────────────── */}
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Section title="Upcoming Meals" action={<Link href="/my-meals" className="text-xs text-brand-600 hover:underline">View All</Link>}>
          {upcomingItems.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">No upcoming meals scheduled.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {upcomingItems.map((item) => {
                const imageUrl = item.menuItem?.dish?.imageUrl;
                return (
                  <div key={item.id} className="flex items-center gap-3 px-5 py-3">
                    {imageUrl ? (
                      <img
                        src={imageUrl}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-300">
                        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M8 2v5" />
                          <path d="M11 2v5" />
                          <path d="M14 2v5" />
                          <path d="M8 7a3 3 0 0 0 6 0" />
                          <path d="M11 10v12" />
                        </svg>
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{item.dishName}</p>
                      <p className="truncate text-xs text-slate-500">{item.restaurantName}</p>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500">
                      {formatDate(item.serviceDate, 'full', locale)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        <Section title="Recent Orders" action={<Link href="/orders" className="text-xs text-brand-600 hover:underline">View All</Link>}>
          {recentOrders.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">No orders yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentOrders.map((o) => (
                <Link
                  key={o.reference}
                  href={`/orders/${o.reference}`}
                  className="flex items-center justify-between gap-4 px-5 py-3 transition-colors hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-medium text-slate-900">
                      {o.reference}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {formatWeekRange(o.cycle.serviceWeekStart, locale)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="tabular-nums text-sm text-slate-900">{formatSen(o.netSen)}</p>
                    <StatusBadge status={o.status} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Section>
      </div>

      {/* ── Top restaurants + dishes (monthly) ────────────────────────────── */}
      {totalOrders === 0 ? (
        <EmptyState
          title={t('noOrders')}
          hint={t('noOrdersHint')}
          action={
            selectedMonth === currentMonth ? (
              <Link href="/menu" className="btn-primary">
                {t('browseMenu')}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t('topRestaurants')}>
            <div className="divide-y divide-slate-100">
              {topRestaurants.map(([name, count], i) => (
                <div key={name} className="flex items-center justify-between px-5 py-3 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="w-4 text-xs font-semibold text-slate-400">{i + 1}</span>
                    <span className="text-slate-900">{name}</span>
                  </div>
                  <span className="text-xs text-slate-500">{t('mealCount', { count })}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section title={t('topDishes')}>
            <div className="divide-y divide-slate-100">
              {topDishes.map(([name, count], i) => (
                <div key={name} className="flex items-center justify-between px-5 py-3 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="w-4 text-xs font-semibold text-slate-400">{i + 1}</span>
                    <span className="text-slate-900">{name}</span>
                  </div>
                  <span className="text-xs text-slate-500">{t('mealCount', { count })}</span>
                </div>
              ))}
            </div>
          </Section>
        </div>
      )}
    </>
  );
}
