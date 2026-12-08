import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { formatSen } from '@/lib/money';
import {
  addWeeks,
  cyclePhase,
  dateOnly,
  formatDate,
  formatDateTime,
  formatWeekRange,
  timeUntil,
  toDateKey,
  toLocalInputValue,
} from '@/lib/cycle';
import { PageHeader, PhaseBadge, Section, Stat, Alert } from '@/components/ui';
import { InlineSubmit } from '@/components/action-form';
import type { DayTab } from '@/components/day-tabs';

import { cancelCycle, closeCycle, copyPreviousWeek, publishCycle, unpublishCycle } from '../actions';
import { DayPlanner, type DishOption, type PlannerItem } from './planner';
import { ImportMenuDialog } from './import-dialog';
import { ScheduleForm } from './schedule-form';

export const dynamic = 'force-dynamic';

export default async function CycleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ day?: string }>;
}) {
  await requireCapability('menu:plan');
  const { id } = await params;
  const { day: requestedDay } = await searchParams;
  const t = await getTranslations('cyclesAdmin');
  const locale = await getLocale();

  const cycle = await prisma.menuCycle.findUnique({ where: { id } });
  if (!cycle) notFound();

  const phase = cyclePhase(cycle);
  const editable = cycle.status === 'DRAFT';

  // Tabs need dates and counts only - dishes are loaded for one day below.
  const days = await prisma.menuDay.findMany({
    where: { cycleId: id },
    orderBy: { serviceDate: 'asc' },
    select: { id: true, serviceDate: true, _count: { select: { items: true } } },
  });

  const totalItems = days.reduce((n, d) => n + d._count.items, 0);
  const emptyDays = days.filter((d) => d._count.items === 0);

  const [orderStats, committedOrders, previousWeek] = await Promise.all([
    prisma.order.aggregate({
      where: { cycleId: id, status: 'PAID' },
      _count: { _all: true },
      _sum: { grossSen: true, subsidySen: true, netSen: true },
    }),
    prisma.order.count({
      where: { cycleId: id, status: { in: ['AWAITING_PAYMENT', 'PAID'] } },
    }),
    prisma.menuCycle.findFirst({
      where: {
        serviceWeekStart: { lt: cycle.serviceWeekStart },
        status: { not: 'CANCELLED' },
      },
      orderBy: { serviceWeekStart: 'desc' },
      select: { id: true },
    }),
  ]);

  const header = (
    <>
      <div className="mb-4">
        <Link href="/admin/cycles" className="text-sm text-slate-500 hover:text-slate-800">
          {t('allWeeklyMenus')}
        </Link>
      </div>

      <PageHeader
        title={formatWeekRange(cycle.serviceWeekStart, locale)}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <PhaseBadge phase={phase} />
            {cycle.title ? <span>{cycle.title}</span> : null}
            {phase === 'OPEN' ? (
              <span className="font-medium text-emerald-700">
                {t('cutoffIn', { time: timeUntil(cycle.orderCutoffAt) })}
              </span>
            ) : null}
          </span>
        }
        action={
          <div className="flex flex-wrap gap-2">
            {editable ? <ImportMenuDialog cycleId={cycle.id} /> : null}

            {editable && previousWeek ? (
              <form action={copyPreviousWeek}>
                <input type="hidden" name="id" value={cycle.id} />
                <InlineSubmit label={t('copyLastWeek')} />
              </form>
            ) : null}

            {editable ? (
              <form action={publishCycle}>
                <input type="hidden" name="id" value={cycle.id} />
                <button type="submit" className="btn-primary btn-sm" disabled={totalItems === 0}>
                  {t('publishMenu')}
                </button>
              </form>
            ) : null}

            {cycle.status === 'PUBLISHED' && committedOrders === 0 ? (
              <form action={unpublishCycle}>
                <input type="hidden" name="id" value={cycle.id} />
                <InlineSubmit label={t('unpublish')} confirm={t('unpublishConfirm')} />
              </form>
            ) : null}

            {cycle.status === 'PUBLISHED' ? (
              <form action={closeCycle}>
                <input type="hidden" name="id" value={cycle.id} />
                <InlineSubmit label={t('closeOrderingNow')} confirm={t('closeOrderingConfirm')} />
              </form>
            ) : null}

            {cycle.status !== 'CANCELLED' && cycle.status !== 'FULFILLED' ? (
              <form action={cancelCycle}>
                <input type="hidden" name="id" value={cycle.id} />
                <InlineSubmit
                  label={t('cancelWeek')}
                  variant="danger"
                  confirm={t('cancelWeekConfirm')}
                />
              </form>
            ) : null}
          </div>
        }
      />
    </>
  );

  if (days.length === 0) {
    return (
      <>
        {header}
        <Alert tone="warning">{t('noServiceDays')}</Alert>
      </>
    );
  }

  const fallback = days.find((d) => d._count.items > 0) ?? days[0];
  const activeDay = days.find((d) => toDateKey(d.serviceDate) === requestedDay) ?? fallback;
  const activeDayKey = toDateKey(activeDay.serviceDate);

  const tabs: DayTab[] = days.map((d) => ({
    key: toDateKey(d.serviceDate),
    label: formatDate(d.serviceDate, 'weekday', locale).slice(0, 3),
    sublabel: formatDate(d.serviceDate, undefined, locale),
    badge: d._count.items || null,
    muted: d._count.items === 0,
  }));

  // ---- Dishes for the open tab only. ----
  const menuItems = await prisma.menuItem.findMany({
    where: { menuDayId: activeDay.id },
    orderBy: { sortOrder: 'asc' },
    include: { dish: { include: { restaurant: { select: { name: true } } } } },
  });

  const committed = await prisma.orderItem.groupBy({
    by: ['menuItemId'],
    where: {
      menuItemId: { in: menuItems.map((i) => i.id) },
      order: { status: { in: ['AWAITING_PAYMENT', 'PAID'] } },
    },
    _sum: { quantity: true },
  });
  const orderedByItem = new Map(committed.map((c) => [c.menuItemId, c._sum.quantity ?? 0]));

  const items: PlannerItem[] = menuItems.map((item) => ({
    id: item.id,
    dishId: item.dishId,
    dishName: item.dish.name,
    restaurantName: item.dish.restaurant.name,
    priceSen: item.priceSen,
    catalogPriceSen: item.dish.priceSen,
    capacity: item.capacity,
    ordered: orderedByItem.get(item.id) ?? 0,
  }));

  // The picker is only needed while the menu is still editable.
  const dishOptions: DishOption[] = editable
    ? (
        await prisma.dish.findMany({
          where: { active: true, restaurant: { active: true } },
          orderBy: [{ restaurant: { name: 'asc' } }, { name: 'asc' }],
          select: { id: true, name: true, priceSen: true, restaurant: { select: { name: true } } },
        })
      ).map((d) => ({
        id: d.id,
        name: d.name,
        priceSen: d.priceSen,
        restaurantName: d.restaurant.name,
      }))
    : [];

  // 3-step lifecycle stepper: Draft(0) → Published(1) → Closed(2)
  const statusToIdx: Record<string, number> = { DRAFT: 0, PUBLISHED: 1, CLOSED: 2 };
  const activeIdx = statusToIdx[cycle.status] ?? 0;
  const isCancelled = cycle.status === 'CANCELLED';
  const cancelledAtIdx = isCancelled
    ? (cycle.closedAt ? 2 : cycle.publishedAt ? 1 : 0)
    : -1;
  function stepState(idx: number): 'done' | 'current' | 'pending' | 'cancelled' {
    if (isCancelled) {
      if (idx < cancelledAtIdx) return 'done';
      if (idx === cancelledAtIdx) return 'cancelled';
      return 'pending';
    }
    if (idx < activeIdx) return 'done';
    if (idx === activeIdx) return 'current';
    return 'pending';
  }

  return (
    <>
      {header}

      {/* ── 4-step lifecycle stepper ──────────────────────────────────────── */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Cycle status</p>
          {isCancelled && (
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">Cancelled</span>
          )}
        </div>
        <div className="flex items-start">

          {/* Step 1 — Draft */}
          <div className="flex w-24 shrink-0 flex-col items-center text-center">
            <div className={`flex h-9 w-9 items-center justify-center rounded-full ${
              stepState(0) === 'done'      ? 'bg-emerald-500 text-white'
              : stepState(0) === 'current' ? 'bg-brand-600 text-white ring-4 ring-brand-100'
              : stepState(0) === 'cancelled' ? 'bg-red-100 text-red-500'
              : 'bg-slate-100 text-slate-400'
            }`}>
              {stepState(0) === 'done' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
              ) : stepState(0) === 'cancelled' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              ) : (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487zm0 0L19.5 7.125" /></svg>
              )}
            </div>
            <p className={`mt-1.5 text-xs font-semibold ${
              stepState(0) === 'done' ? 'text-emerald-700'
              : stepState(0) === 'current' ? 'text-brand-700'
              : stepState(0) === 'cancelled' ? 'text-red-600'
              : 'text-slate-400'
            }`}>Draft</p>
            <p className="mt-0.5 text-[11px] leading-tight text-slate-400">
              {stepState(0) === 'done' ? 'Menu planned' : stepState(0) === 'cancelled' ? 'Cancelled' : 'Add dishes & schedule'}
            </p>
          </div>

          {/* Connector 1→2 */}
          <div className={`mt-4 h-0.5 flex-1 ${stepState(0) === 'done' ? 'bg-emerald-200' : 'bg-slate-200'}`} />

          {/* Step 2 — Published */}
          <div className="flex w-24 shrink-0 flex-col items-center text-center">
            <div className={`flex h-9 w-9 items-center justify-center rounded-full ${
              stepState(1) === 'done'      ? 'bg-emerald-500 text-white'
              : stepState(1) === 'current' ? 'bg-brand-600 text-white ring-4 ring-brand-100'
              : stepState(1) === 'cancelled' ? 'bg-red-100 text-red-500'
              : 'bg-slate-100 text-slate-400'
            }`}>
              {stepState(1) === 'done' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
              ) : stepState(1) === 'cancelled' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              ) : (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.581-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z" /></svg>
              )}
            </div>
            <p className={`mt-1.5 text-xs font-semibold ${
              stepState(1) === 'done' ? 'text-emerald-700'
              : stepState(1) === 'current' ? 'text-brand-700'
              : stepState(1) === 'cancelled' ? 'text-red-600'
              : 'text-slate-400'
            }`}>Published</p>
            <p className="mt-0.5 text-[11px] leading-tight text-slate-400">
              {stepState(1) === 'done' ? 'Ordering opened'
              : stepState(1) === 'current' ? 'Open for ordering'
              : stepState(1) === 'cancelled' ? 'Cancelled'
              : 'Publish when ready'}
            </p>
          </div>

          {/* Connector 2→3 */}
          <div className={`mt-4 h-0.5 flex-1 ${stepState(1) === 'done' ? 'bg-emerald-200' : 'bg-slate-200'}`} />

          {/* Step 3 — Closed */}
          <div className="flex w-24 shrink-0 flex-col items-center text-center">
            <div className={`flex h-9 w-9 items-center justify-center rounded-full ${
              stepState(2) === 'done'      ? 'bg-emerald-500 text-white'
              : stepState(2) === 'current' ? 'bg-brand-600 text-white ring-4 ring-brand-100'
              : stepState(2) === 'cancelled' ? 'bg-red-100 text-red-500'
              : 'bg-slate-100 text-slate-400'
            }`}>
              {stepState(2) === 'done' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
              ) : stepState(2) === 'cancelled' ? (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              ) : (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg>
              )}
            </div>
            <p className={`mt-1.5 text-xs font-semibold ${
              stepState(2) === 'done' ? 'text-emerald-700'
              : stepState(2) === 'current' ? 'text-brand-700'
              : stepState(2) === 'cancelled' ? 'text-red-600'
              : 'text-slate-400'
            }`}>Closed</p>
            <p className="mt-0.5 text-[11px] leading-tight text-slate-400">
              {stepState(2) === 'done' ? 'Ordering closed'
              : stepState(2) === 'current' ? 'Meals being served'
              : stepState(2) === 'cancelled' ? 'Cancelled'
              : 'Closes after cutoff'}
            </p>
          </div>


        </div>
      </div>

      <div className="mb-6 space-y-3">
        {editable && totalItems === 0 ? (
          <Alert>{t('addDishBeforePublish')}</Alert>
        ) : null}

        {editable && totalItems > 0 && emptyDays.length > 0 ? (
          <Alert tone="warning">
            {t('nothingPlannedFor', {
              days: emptyDays.map((d) => formatDate(d.serviceDate, 'weekday', locale)).join(', '),
            })}
          </Alert>
        ) : null}

        {!editable ? (
          <Alert tone="info">
            {t('menuLockedNotice', {
              status: cycle.status.toLowerCase(),
              committed: committedOrders > 0 ? t('ordersAlreadyCommitted', { count: committedOrders }) : '.',
            })}
          </Alert>
        ) : null}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t('dishesPlanned')} value={totalItems} hint={t('acrossDays', { count: days.length })} />
        <Stat label={t('paidOrders')} value={orderStats._count._all} hint={t('committedCount', { count: committedOrders })} />
        <Stat label={t('staffPays')} value={formatSen(orderStats._sum.netSen ?? 0)} />
        <Stat
          label={t('companySubsidy')}
          value={formatSen(orderStats._sum.subsidySen ?? 0)}
          tone="positive"
          hint={t('ofGross', { amount: formatSen(orderStats._sum.grossSen ?? 0) })}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <DayPlanner
          tabs={tabs}
          activeDay={activeDayKey}
          dayHeading={formatDate(activeDay.serviceDate, 'full', locale)}
          menuDayId={activeDay.id}
          items={items}
          dishes={dishOptions}
          editable={editable}
        />

        <div className="space-y-4">
          <Section title={t('schedule')}>
            <div className="p-5">
              <ScheduleForm
                cycleId={cycle.id}
                title={cycle.title}
                notes={cycle.notes}
                orderOpenAt={toLocalInputValue(cycle.orderOpenAt)}
                orderCutoffAt={toLocalInputValue(cycle.orderCutoffAt)}
                disabled={cycle.status === 'CANCELLED' || cycle.status === 'FULFILLED'}
              />
            </div>
          </Section>

          <Section title={t('timeline')}>
            <dl className="divide-y divide-slate-100 text-sm">
              <Row label={t('orderingOpens')} value={formatDateTime(cycle.orderOpenAt, locale)} />
              <Row label={t('orderingCloses')} value={formatDateTime(cycle.orderCutoffAt, locale)} />
              <Row label={t('firstServiceDay')} value={formatDate(days[0].serviceDate, 'long', locale)} />
              <Row label={t('published')} value={cycle.publishedAt ? formatDateTime(cycle.publishedAt, locale) : t('notYet')} />
              <Row label={t('closed')} value={cycle.closedAt ? formatDateTime(cycle.closedAt, locale) : '—'} />
            </dl>
          </Section>
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900">{value}</dd>
    </div>
  );
}
