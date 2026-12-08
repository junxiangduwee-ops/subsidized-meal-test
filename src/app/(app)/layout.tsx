import { redirect } from 'next/navigation';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';

import { requireUser } from '@/lib/session';
import { can, ROLE_LABEL } from '@/lib/rbac';
import { getSiteSettings } from '@/lib/settings';
import { MobileNav, SideNav, type NavGroup } from '@/components/nav';
import { toDateKey } from '@/lib/cycle';
import { SidebarScroll } from '@/components/sidebar-scroll';
import { WindowScrollObserver } from '@/components/window-scroll-observer';
import { UserMenu } from '@/components/user-menu';
import { Suspense } from 'react';
import { NotificationBell } from '@/components/notification-bell';
import { Alert } from '@/components/ui';
import { logoutAction } from '@/app/login/actions';
import { SidebarLanguageSwitcher } from '@/components/language-switcher';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  // ── First-login profile gate ─────────────────────────────────────────────
  // Always read from the DB (not the session JWT) so it takes effect the
  // moment the server action marks profileCompleted = true, even inside the
  // Joget iframe where the embedded session cookie is reused across requests.
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { profileCompleted: true, companyId: true, superAdmin: true },
  });
  if (!dbUser?.profileCompleted) {
    redirect('/complete-profile');
  }
  // ─────────────────────────────────────────────────────────────────────────

  // ── Company assignment gate ───────────────────────────────────────────────
  // Super-admins are exempt — they manage the whole system and don't belong
  // to any single entity.
  if (!dbUser?.superAdmin && !dbUser?.companyId) {
    redirect('/select-company');
  }
  // ─────────────────────────────────────────────────────────────────────────

  const t = await getTranslations('nav');
  const settings = await getSiteSettings();

  // Kitchen "not received" badge — only computed for users who can see /kitchen
  let kitchenBadge = false;
  if (user.superAdmin || can(user.role, 'kitchen:view')) {
    const cookieStore = await cookies();
    const lastViewedStr = cookieStore.get('kitchen_nr_viewed_at')?.value;
    const lastViewed = lastViewedStr ? new Date(parseInt(lastViewedStr, 10)) : new Date(0);
    const todayUtc = new Date(toDateKey(new Date()) + 'T00:00:00.000Z');
    const newCount = await prisma.orderItem.count({
      where: {
        notReceivedAt: { not: null, gt: lastViewed },
        serviceDate: todayUtc,
        order: { status: 'PAID' },
      },
    });
    kitchenBadge = newCount > 0;
  }

  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: { id: true, title: true, body: true, link: true, read: true, createdAt: true },
    }),
    prisma.notification.count({ where: { userId: user.id, read: false } }),
  ]);

  const isSuperAdmin = user.superAdmin;
  const groups: NavGroup[] = [];

  if (isSuperAdmin) {
    // System Admin sees every section and every item — no capability checks.
    groups.push({
      heading: t('order'),
      items: [
        { href: '/dashboard', label: t('dashboard') },
        { href: '/menu', label: t('nextWeeksMenu') },
        { href: '/my-meals', label: t('myMeals') },
        { href: '/orders', label: t('myOrders') },
      ],
    });
    groups.push({
      heading: t('administration'),
      items: [
        { href: '/admin/cycles', label: t('weeklyMenus') },
        { href: '/admin/restaurants', label: t('restaurants') },
        { href: '/admin/delivery-sites', label: t('deliverySites') },
        { href: '/admin/dishes', label: t('dishesPrices') },
        { href: '/admin/invoices', label: 'Vendor Invoices' },
        { href: '/admin/subsidies', label: t('subsidies') },
        { href: '/admin/users', label: t('usersRoles') },
        { href: '/admin/bulk-refund', label: t('bulkRefund') },
        { href: '/admin/companies', label: 'Companies' },
        { href: '/admin/settings', label: t('settings') },
        { href: '/admin/audit', label: 'Audit Log' },
      ],
    });
    groups.push({
      heading: t('insights'),
      items: [
        { href: '/analytics', label: t('analytics') },
        { href: '/finance', label: t('finance') },
        { href: '/kitchen', label: t('kitchenCounts'), badge: kitchenBadge },
        { href: '/receipt', label: 'Receipt Confirmation' },
      ],
    });
    groups.push({
      heading: t('reception'),
      items: [{ href: '/reception', label: t('receptionDeliveries') }],
    });
  } else {
    // Role-based nav for everyone else.
    if (can(user.role, 'order:place')) {
      groups.push({
        heading: t('order'),
        items: [
          { href: '/dashboard', label: t('dashboard') },
          { href: '/menu', label: t('nextWeeksMenu') },
          { href: '/my-meals', label: t('myMeals') },
          { href: '/orders', label: t('myOrders') },
        ],
      });
    }
    if (can(user.role, 'menu:plan')) {
      groups.push({
        heading: t('administration'),
        items: [
          { href: '/admin/cycles', label: t('weeklyMenus') },
          ...(can(user.role, 'catalogue:manage') ? [
            { href: '/admin/restaurants', label: t('restaurants') },
            { href: '/admin/delivery-sites', label: t('deliverySites') },
            { href: '/admin/dishes', label: t('dishesPrices') },
          ] : []),
          ...(can(user.role, 'invoice:manage') ? [{ href: '/admin/invoices', label: 'Vendor Invoices' }] : []),
          ...(can(user.role, 'subsidy:manage') ? [{ href: '/admin/subsidies', label: t('subsidies') }] : []),
          ...(can(user.role, 'users:manage') ? [{ href: '/admin/users', label: t('usersRoles') }] : []),
          { href: '/admin/bulk-refund', label: t('bulkRefund') },
          ...(can(user.role, 'settings:manage') ? [
            { href: '/admin/companies', label: 'Companies' },
            { href: '/admin/settings', label: t('settings') },
          ] : []),
          ...(can(user.role, 'audit:view') ? [{ href: '/admin/audit', label: 'Audit Log' }] : []),
        ],
      });
    }
    const insights: NavGroup = { heading: t('insights'), items: [] };
    if (can(user.role, 'analytics:view')) insights.items.push({ href: '/analytics', label: t('analytics') });
    if (can(user.role, 'finance:view')) insights.items.push({ href: '/finance', label: t('finance') });
    if ((can(user.role, 'invoice:manage') || can(user.role, 'invoice:pay')) && !can(user.role, 'menu:plan'))
      insights.items.push({ href: '/admin/invoices', label: 'Vendor Invoices' });
    if (can(user.role, 'audit:view') && !can(user.role, 'menu:plan'))
      insights.items.push({ href: '/admin/audit', label: 'Audit Log' });
    if (can(user.role, 'kitchen:view'))
      insights.items.push({ href: '/kitchen', label: t('kitchenCounts'), badge: kitchenBadge });
    if (can(user.role, 'analytics:view'))
      insights.items.push({ href: '/receipt', label: 'Receipt Confirmation' });
    if (insights.items.length) groups.push(insights);
    if (can(user.role, 'delivery:confirm')) {
      groups.push({
        heading: t('reception'),
        items: [{ href: '/reception', label: t('receptionDeliveries') }],
      });
    }
  }

  groups.push({
    heading: 'Account',
    items: [{ href: '/profile', label: 'My Profile' }],
  });

  const initials = user.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="min-h-screen">
      {!user.embed ? (
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4 px-4 py-3">
            <Link href="/" className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={settings.logoUrl} alt={settings.siteName} className="h-8 w-auto object-contain" />
              <span className="font-semibold text-slate-900">{settings.siteName}</span>
            </Link>

            <div className="flex items-center gap-3">
              <Suspense fallback={null}>
                <NotificationBell
                  notifications={notifications.map((n) => ({
                    ...n,
                    createdAt: n.createdAt.toISOString(),
                  }))}
                  unreadCount={unreadCount}
                />
              </Suspense>
              <UserMenu
                name={user.name}
                roleLabel={user.superAdmin ? 'System Admin' : ROLE_LABEL[user.role]}
                initials={initials}
                canViewOrders={isSuperAdmin || can(user.role, 'order:place')}
                onLogout={logoutAction}
              />
            </div>
          </div>

          <MobileNav groups={groups} />
        </header>
      ) : (
        <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
          <MobileNav groups={groups} />
        </div>
      )}

      <WindowScrollObserver />

      {settings.maintenanceMessage ? (
        <div className="mx-auto max-w-[1400px] px-4 pt-4">
          <Alert tone="warning">{settings.maintenanceMessage}</Alert>
        </div>
      ) : null}

      <div className="mx-auto flex max-w-[1400px] gap-6 px-4 py-6">
        <aside className="hidden w-56 shrink-0 lg:block">
          <div className={`sticky overflow-hidden ${user.embed ? 'top-12 h-[calc(100vh-3rem)]' : 'top-20 h-[calc(100vh-5rem)]'}`}>
            <SidebarScroll>
              {user.embed ? <SidebarLanguageSwitcher /> : null}
              <SideNav groups={groups} />
            </SidebarScroll>
          </div>
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
