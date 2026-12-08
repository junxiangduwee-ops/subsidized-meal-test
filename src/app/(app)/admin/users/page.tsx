import { getLocale, getTranslations } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { containsInsensitive } from '@/lib/db-compat';
import { ROLE_LABEL } from '@/lib/rbac';
import { formatDateTime } from '@/lib/cycle';
import { PageHeader, Section, EmptyState, Alert } from '@/components/ui';
import { InlineSubmit } from '@/components/action-form';
import { Pagination, parsePage, parsePageSize } from '@/components/pagination';
import { getDepartments, getActiveDeliverySites } from '@/lib/cache';

import { toggleUserActive } from './actions';
import { AddUserButton, EditUserDialog, ResetPasswordDialog } from './user-forms';

export const dynamic = 'force-dynamic';

const ROLE_STYLE: Record<string, string> = {
  ADMIN: 'bg-brand-100 text-brand-800',
  FINANCE: 'bg-emerald-100 text-emerald-800',
  ANALYTICS: 'bg-sky-100 text-sky-800',
  RECEPTION: 'bg-amber-100 text-amber-800',
  USER: 'bg-slate-100 text-slate-700',
};

/**
 * Human-readable label for the authProvider column.
 * JOGET users sign in through the Joget iframe — showing "JOGET" raw is
 * confusing for admins who aren't familiar with the internals.
 */
const PROVIDER_LABEL: Record<string, string> = {
  JOGET: 'EMBEDDED',
};

const DEFAULT_PAGE_SIZE = 25;

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; role?: string; page?: string; pageSize?: string; sort?: string; dir?: string }>;
}) {
  const me = await requireCapability('users:manage');
  const params = await searchParams;
  const t = await getTranslations('usersAdmin');
  const locale = await getLocale();
  const page = parsePage(params.page);
  const pageSize = parsePageSize(params.pageSize, DEFAULT_PAGE_SIZE);
  const sort = params.sort ?? '';
  const dir: 'asc' | 'desc' = params.dir === 'desc' ? 'desc' : 'asc';

  const where = {
    role: params.role && params.role !== 'all' ? (params.role as never) : undefined,
    OR: params.q
      ? [
          { name: containsInsensitive(params.q) },
          { email: containsInsensitive(params.q) },
          { staffId: containsInsensitive(params.q) },
          { phone: containsInsensitive(params.q) },
        ]
      : undefined,
  };

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      orderBy: (sort === 'name'     ? { name: dir }
              : sort === 'staffId'  ? { staffId: dir }
              : sort === 'dept'     ? { department: dir }
              : sort === 'role'     ? { role: dir }
              : sort === 'lastSeen' ? { lastLoginAt: dir }
              : [{ active: 'desc' }, { role: 'asc' }, { name: 'asc' }]) as any,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        defaultDeliverySite: { select: { name: true } },
        receptionSite: { select: { name: true } },
        company: { select: { name: true } },
      },
      // Include phone + profileCompleted so we can show status in the table
    }),
  ]);

  const [departments, deliverySites, companies] = await Promise.all([
    getDepartments(),
    getActiveDeliverySites(),
    prisma.companyInfo.findMany({
      where: { entitlement: { enabled: true } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
  ]);

  function colHref(col: string) {
    const p = new URLSearchParams();
    if (params.q) p.set('q', params.q);
    if (params.role) p.set('role', params.role);
    p.set('sort', col);
    p.set('dir', sort === col && dir === 'asc' ? 'desc' : 'asc');
    return `?${p.toString()}`;
  }
  function SortTh({ col, label, className }: { col: string; label: string; className?: string }) {
    const active = sort === col;
    return (
      <th className={className}>
        <a href={colHref(col)} className={`inline-flex items-center gap-0.5 hover:text-brand-600 transition-colors whitespace-nowrap ${active ? 'text-brand-600 font-semibold' : 'text-slate-500'}`}>
          {label}
          <span className={`text-xs ${active ? 'text-brand-500' : 'text-slate-300'}`}>
            {active ? (dir === 'asc' ? ' ↑' : ' ↓') : ' ↕'}
          </span>
        </a>
      </th>
    );
  }

  return (
    <>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        action={<AddUserButton departments={departments} deliverySites={deliverySites} companies={companies} currentUserIsSuperAdmin={me.superAdmin} />}
      />

      <div className="mb-6">
        <Alert tone="info">{t('rolesInfo')}</Alert>
      </div>

      <Section
        title={t('accounts')}
        description={t('shownCount', { count: total })}
        action={
          <form method="get" className="flex gap-2">
            <select name="role" defaultValue={params.role ?? 'all'} className="input !w-32 !py-1 text-xs">
              <option value="all">{t('allRoles')}</option>
              <option value="ADMIN">{t('roleAdmin')}</option>
              <option value="ANALYTICS">{t('roleAnalytics')}</option>
              <option value="FINANCE">{t('roleFinance')}</option>
              <option value="RECEPTION">{t('roleReception')}</option>
              <option value="USER">{t('roleEmployee')}</option>
            </select>
            <input
              name="q"
              defaultValue={params.q ?? ''}
              placeholder={t('searchPlaceholder')}
              className="input !w-44 !py-1 text-xs"
            />
            <button type="submit" className="btn-secondary btn-sm">
              {t('filter')}
            </button>
          </form>
        }
      >
        {users.length === 0 ? (
          <EmptyState title={t('noAccountsMatch')} hint={t('noAccountsMatchHint')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <SortTh col="name" label={t('name')} />
                  <SortTh col="staffId" label={t('staffId')} />
                  <SortTh col="dept" label={t('department')} />
                  <th>{t('phone')}</th>
                  <th>{t('defaultDeliverySite')}</th>
                  <SortTh col="role" label={t('role')} />
                  <th>Company</th>
                  <th>{t('signIn')}</th>
                  <SortTh col="lastSeen" label={t('lastSeen')} />
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={u.active ? undefined : 'opacity-60'}>
                    <td>
                      <div className="font-medium text-slate-900">
                        {u.name}
                        {u.id === me.id ? <span className="ml-1 text-xs text-slate-400">{t('you')}</span> : null}
                      </div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                      {/* Warn admin if this user hasn't filled in contact details yet */}
                      {!(u as any).profileCompleted ? (
                        <div className="mt-0.5 text-xs text-amber-600">{t('profilePending')}</div>
                      ) : null}
                    </td>
                    <td className="text-slate-600">{u.staffId ?? '—'}</td>
                    <td className="text-slate-600">{u.department ?? '—'}</td>
                    <td className="text-slate-600 text-xs">
                      {(u as any).phone ?? <span className="text-slate-400">—</span>}
                    </td>
                    <td className="text-slate-600">
                      {u.defaultDeliverySite ? (
                        <>
                          {u.defaultDeliverySite.name}{' '}
                          <span className="text-xs text-slate-400">
                            {u.defaultDeliverySiteLocked
                              ? `(${t('defaultDeliverySitePinnedBadge')})`
                              : `(${t('defaultDeliverySiteAutoBadge')})`}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1">
                        {u.superAdmin ? (
                          <span className="badge bg-purple-100 text-purple-800">System Admin</span>
                        ) : (
                          <span className={`badge ${ROLE_STYLE[u.role]}`}>{ROLE_LABEL[u.role]}</span>
                        )}
                      </div>
                      {u.role === 'RECEPTION' ? (
                        <div className="mt-1 whitespace-nowrap text-xs text-slate-500">
                          {u.receptionSite ? u.receptionSite.name : t('receptionSiteBadgeAll')}
                        </div>
                      ) : null}
                    </td>
                    <td className="text-xs text-slate-600">
                      {u.superAdmin ? (
                        <span className="text-slate-400">—</span>
                      ) : u.company ? (
                        u.company.name
                      ) : (
                        <span className="text-amber-600">Not assigned</span>
                      )}
                    </td>
                    {/* Use human-readable label instead of raw enum value */}
                    <td className="text-xs text-slate-500">
                      {PROVIDER_LABEL[u.authProvider] ?? u.authProvider}
                    </td>
                    <td className="text-xs text-slate-500">
                      {u.lastLoginAt ? formatDateTime(u.lastLoginAt, locale) : t('never')}
                    </td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <EditUserDialog
                          user={{
                            id: u.id,
                            name: u.name,
                            email: u.email,
                            staffId: u.staffId,
                            department: u.department,
                            role: u.role,
                            authProvider: u.authProvider,
                            defaultDeliverySiteId: u.defaultDeliverySiteId,
                            defaultDeliverySiteLocked: u.defaultDeliverySiteLocked,
                            receptionSiteId: u.receptionSiteId,
                            companyId: u.companyId,
                            superAdmin: u.superAdmin,
                          }}
                          departments={departments}
                          deliverySites={deliverySites}
                          companies={companies}
                          currentUserIsSuperAdmin={me.superAdmin}
                        />
                        <ResetPasswordDialog user={{ id: u.id, name: u.name }} />
                        {u.id === me.id ? null : (
                          <form action={toggleUserActive}>
                            <input type="hidden" name="id" value={u.id} />
                            <InlineSubmit
                              label={u.active ? t('deactivate') : t('activate')}
                              variant={u.active ? 'danger' : 'secondary'}
                            />
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <Pagination
              basePath="/admin/users"
              page={page}
              pageSize={pageSize}
              total={total}
              searchParams={{ q: params.q, role: params.role, sort: params.sort, dir: params.dir }}
            />
          </div>
        )}
      </Section>
    </>
  );
}
