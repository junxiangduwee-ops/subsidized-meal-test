import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { decodeTags } from '@/lib/db-compat';
import { employeePriceFor } from '@/lib/subsidy';
import { formatDate, formatDateTime, formatWeekRange, timeUntil, toDateKey } from '@/lib/cycle';
import { enforceCartMealsPerDay, remainingCapacityMap, subsidyRulesForCycle } from '@/lib/orders';
import { getActiveDeliverySites } from '@/lib/cache';
import { PageHeader, EmptyState, Alert } from '@/components/ui';
import type { DayTab } from '@/components/day-tabs';

import { MenuOrdering, type CartLine, type MenuDish } from './menu-ordering';

export const dynamic = 'force-dynamic';

export default async function MenuPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>;
}) {
  const now = new Date();

  const [user, cycle, deliverySites, t, locale, { day: requestedDay }] = await Promise.all([
    requireCapability('order:place'),
    prisma.menuCycle.findFirst({
      where: { status: 'PUBLISHED', orderOpenAt: { lte: now }, orderCutoffAt: { gt: now } },
      orderBy: { serviceWeekStart: 'asc' },
    }),
    getActiveDeliverySites(),
    getTranslations('menu'),
    getLocale(),
    searchParams,
  ]);

  // Fetch the employee's default delivery site separately — it is not part of
  // SessionUser (kept small for the JWT) so we read it directly from the DB.
  const userProfile = await prisma.user.findUnique({
    where: { id: user.id },
    select: { defaultDeliverySiteId: true },
  });

  if (!cycle) {
    const upcoming = await prisma.menuCycle.findFirst({
      where: { status: 'PUBLISHED', orderOpenAt: { gt: now } },
      orderBy: { serviceWeekStart: 'asc' },
    });

    return (
      <>
        <PageHeader title={t('nextWeeksMenu')} />
        <EmptyState
          title={t('closedTitle')}
          hint={
            upcoming
              ? t('closedHintWithUpcoming', {
                  week: formatWeekRange(upcoming.serviceWeekStart, locale),
                  date: formatDateTime(upcoming.orderOpenAt, locale),
                })
              : t('closedHintDefault')
          }
          action={
            <Link href="/orders" className="btn-secondary">
              {t('viewPastOrders')}
            </Link>
          }
        />
      </>
    );
  }

  // Silently trim the cart if the admin lowered the meals-per-day limit
  // since the cart was built. Must run before reading order items below.
  await enforceCartMealsPerDay(user.id, cycle.id);

  const rules = await subsidyRulesForCycle(cycle);

  const [orders, days] = await Promise.all([
    prisma.order.findMany({
      where: { userId: user.id, cycleId: cycle.id },
      include: { items: { orderBy: [{ serviceDate: 'asc' }, { dishName: 'asc' }] } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.menuDay.findMany({
      where: { cycleId: cycle.id },
      orderBy: { serviceDate: 'asc' },
      select: { id: true, serviceDate: true, _count: { select: { items: true } } },
    }),
  ]);

  const cart = orders.find((o) => o.status === 'CART');
  const settledOrders = orders.filter((o) => o.status === 'PAID' || o.status === 'AWAITING_PAYMENT');

  const activeStatuses = new Set(['CART', 'PAID', 'AWAITING_PAYMENT']);
  const orderItems = orders
    .filter((o) => activeStatuses.has(o.status))
    .flatMap((o) => o.items.map((item) => ({ ...item, orderStatus: o.status, orderReference: o.reference })));

  if (days.length === 0) {
    return (
      <>
        <PageHeader
          title={t('title', { range: formatWeekRange(cycle.serviceWeekStart, locale) })}
          action={
            <Link href="/orders" className="btn-secondary">
              {t('myOrdersLink')}
            </Link>
          }
        />
        <EmptyState title={t('noDays')} />
      </>
    );
  }

  const chosenMenuItemIds = new Set(orderItems.map((item) => item.menuItemId));
  const orderStatusByMenuItemId = new Map(orderItems.map((item) => [item.menuItemId, item.orderStatus]));
  const lockedDayKeys = new Set(
    orderItems.filter((item) => item.orderStatus !== 'CART').map((item) => toDateKey(item.serviceDate)),
  );
  const chosenDayKeys = new Set(orderItems.map((item) => toDateKey(item.serviceDate)));

  const lockedItems = orderItems.filter((item) => item.orderStatus !== 'CART');
  const anyLockedAwaitingPayment = lockedItems.some((item) => item.orderStatus === 'AWAITING_PAYMENT');

  const header = (
    <PageHeader
      title={t('title', { range: formatWeekRange(cycle.serviceWeekStart, locale) })}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          {anyLockedAwaitingPayment ? (
            <span className="badge bg-amber-100 text-amber-800">{t('awaitingPayment')}</span>
          ) : (
            <>
              <span className="badge bg-emerald-100 text-emerald-800">{t('orderingOpen')}</span>
              <span>
                {t('closes', { date: formatDateTime(cycle.orderCutoffAt, locale) })} ·{' '}
                <span className="font-medium text-slate-700">{timeUntil(cycle.orderCutoffAt)}</span>
              </span>
            </>
          )}
        </span>
      }
      action={
        <Link href="/orders" className="btn-secondary">
          {t('myOrdersLink')}
        </Link>
      }
    />
  );

  const fallback =
    days.find((d) => d._count.items > 0 && !lockedDayKeys.has(toDateKey(d.serviceDate))) ??
    days.find((d) => d._count.items > 0) ??
    days[0];
  const activeDay = days.find((d) => toDateKey(d.serviceDate) === requestedDay) ?? fallback;
  const activeDayKey = toDateKey(activeDay.serviceDate);
  const activeDayLocked = lockedDayKeys.has(activeDayKey);

  const tabs: DayTab[] = days.map((d) => ({
    key: toDateKey(d.serviceDate),
    label: formatDate(d.serviceDate, 'weekday', locale).slice(0, 3),
    sublabel: formatDate(d.serviceDate, undefined, locale),
    check: chosenDayKeys.has(toDateKey(d.serviceDate)),
    muted: d._count.items === 0,
  }));

  const menuItems = await prisma.menuItem.findMany({
    where: { menuDayId: activeDay.id },
    orderBy: { sortOrder: 'asc' },
    include: { dish: { include: { restaurant: { select: { name: true, isHalal: true } } } } },
  });

  const dishIds = menuItems.map((i) => i.dishId);

  const [remaining, lovedRatingsRaw] = await Promise.all([
    activeDayLocked
      ? Promise.resolve(new Map<string, number | null>())
      : remainingCapacityMap(
          menuItems.map((i) => ({ id: i.id, capacity: i.capacity })),
          cart?.id,
        ),
    dishIds.length > 0
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (prisma as any).dishRating.findMany({
          where: { userId: user.id, dishId: { in: dishIds }, value: { gte: 4 } },
          select: { dishId: true },
        })
      : Promise.resolve([]),
  ]);

  const lovedDishIds = new Set<string>(
    (lovedRatingsRaw as Array<{ dishId: string }>).map((r) => r.dishId),
  );

  const dishes: MenuDish[] = menuItems.map((item) => ({
    menuItemId: item.id,
    dishName: item.dish.name,
    restaurantName: item.dish.restaurant.name,
    isHalal: item.dish.restaurant.isHalal,
    description: item.dish.description,
    imageUrl: item.dish.imageUrl,
    tags: decodeTags(item.dish.tags),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ratingAvg: (item.dish as any).ratingAvg ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ratingCount: (item.dish as any).ratingCount ?? 0,
    userLoved: lovedDishIds.has(item.dishId),
    priceSen: employeePriceFor(item.priceSen, activeDay.serviceDate, rules, user.department),
    remaining: remaining.get(item.id) ?? null,
    orderStatus: orderStatusByMenuItemId.get(item.id) ?? null,
    chosen: chosenMenuItemIds.has(item.id),
  }));

  const cartLines: CartLine[] = orderItems.map((item) => ({
    id: item.id,
    dayKey: toDateKey(item.serviceDate),
    dayLabel: `${formatDate(item.serviceDate, 'weekday', locale)} · ${formatDate(item.serviceDate, undefined, locale)}`,
    dishName: item.dishName,
    netSen: item.netSen,
    status: item.orderStatus,
    locked: item.orderStatus !== 'CART',
  }));

  const awaitingPayment = settledOrders.some((o) => o.status === 'AWAITING_PAYMENT');

  return (
    <>
      {header}

      {awaitingPayment ? (
        <div className="mb-4">
          <Alert tone="warning">{t('awaitingPaymentBanner')}</Alert>
        </div>
      ) : null}

      <MenuOrdering
        cycleId={cycle.id}
        tabs={tabs}
        activeDay={activeDayKey}
        dayHeading={formatDate(activeDay.serviceDate, 'full', locale)}
        dishes={dishes}
        cartLines={cartLines}
        notes={cycle.notes}
        totalSen={cart?.netSen ?? 0}
        readOnly={activeDayLocked}
        hasSettledOrders={settledOrders.length > 0}
        deliverySites={deliverySites}
        selectedDeliverySiteId={cart?.deliverySiteId ?? null}
        defaultDeliverySiteId={userProfile?.defaultDeliverySiteId ?? null}
        needsReceiptEmail={!user.email}
        isEmbed={user.embed}
      />
    </>
  );
}
