'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Role, AuthProvider } from '@prisma/client';

import { ActionForm } from '@/components/action-form';
import { Dialog } from '@/components/dialog';

import { createUser, resetPassword, updateUser } from './actions';

type UserFields = {
  id: string;
  name: string;
  email: string | null;
  staffId: string | null;
  department: string | null;
  role: Role;
  authProvider: AuthProvider;
  defaultDeliverySiteId: string | null;
  defaultDeliverySiteLocked: boolean;
  receptionSiteId: string | null;
  companyId: string | null;
  superAdmin: boolean;
};

type DeliverySiteOption = { id: string; name: string };
type CompanyOption = { id: string; name: string };

function useRoleOptions() {
  const t = useTranslations('usersAdmin');
  return [
    { value: 'USER', label: t('roleUserOption') },
    { value: 'ADMIN', label: t('roleAdminOption') },
    { value: 'ANALYTICS', label: t('roleAnalyticsOption') },
    { value: 'FINANCE', label: t('roleFinanceOption') },
    { value: 'RECEPTION', label: t('roleReceptionOption') },
  ] as const;
}

function CreateUserFields({
  departments,
  deliverySites,
  companies,
  currentUserIsSuperAdmin,
}: {
  departments: string[];
  deliverySites: DeliverySiteOption[];
  companies: CompanyOption[];
  currentUserIsSuperAdmin: boolean;
}) {
  const t = useTranslations('usersAdmin');
  const roleOptions = useRoleOptions();
  const [role, setRole] = useState('USER');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  return (
    <>
      <div>
        <label className="label">{t('workEmail')}</label>
        <input name="email" type="email" className="input" placeholder="name@mrdiy.com" />
        <p className="mt-1 text-xs text-slate-500">{t('emailOrStaffIdHint')}</p>
      </div>
      <div>
        <label className="label">{t('fullName')}</label>
        <input name="name" required className="input" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">{t('staffId')}</label>
          <input name="staffId" className="input" placeholder={t('staffIdPlaceholder')} />
        </div>
        <div>
          <label className="label">{t('department')}</label>
          <input name="department" list="dept-list" className="input" />
          <datalist id="dept-list">
            {departments.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </div>
      </div>
      <div>
        <label className="label">{t('role_')}</label>
        <select name="role" value={role} onChange={(e) => setRole(e.target.value)} className="input">
          {roleOptions.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      {currentUserIsSuperAdmin ? (
        <div className="flex items-center gap-2">
          <input
            id="create-superAdmin"
            name="superAdmin"
            type="checkbox"
            value="true"
            checked={isSuperAdmin}
            onChange={(e) => setIsSuperAdmin(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          />
          <label htmlFor="create-superAdmin" className="label mb-0 cursor-pointer">
            System Admin <span className="text-xs font-normal text-slate-500">(bypasses all capability checks; no company required)</span>
          </label>
        </div>
      ) : null}
      {!isSuperAdmin ? (
        <div>
          <label className="label">Company <span className="text-red-500">*</span></label>
          <select name="companyId" required className="input">
            <option value="">Select company…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          {companies.length === 0 ? (
            <p className="mt-1 text-xs text-amber-600">No enabled companies. Go to Admin → Companies to enable one first.</p>
          ) : null}
        </div>
      ) : null}
      <div>
        <label className="label">{t('defaultDeliverySite')}</label>
        <select name="defaultDeliverySiteId" defaultValue="" className="input">
          <option value="">{t('defaultDeliverySiteNoneOption')}</option>
          {deliverySites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">{t('defaultDeliverySiteHint')}</p>
      </div>
      {role === 'RECEPTION' ? (
        <div>
          <label className="label">{t('receptionSite')}</label>
          <select name="receptionSiteId" defaultValue="" className="input">
            <option value="">{t('receptionSiteAllOption')}</option>
            {deliverySites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">{t('receptionSiteHint')}</p>
        </div>
      ) : null}
      <div>
        <label className="label">{t('temporaryPassword')}</label>
        <input name="password" type="password" required className="input" autoComplete="new-password" />
        <p className="mt-1 text-xs text-slate-500">{t('passwordHint')}</p>
      </div>
    </>
  );
}

export function AddUserButton({
  departments,
  deliverySites,
  companies,
  currentUserIsSuperAdmin,
}: {
  departments: string[];
  deliverySites: DeliverySiteOption[];
  companies: CompanyOption[];
  currentUserIsSuperAdmin: boolean;
}) {
  const t = useTranslations('usersAdmin');
  return (
    <Dialog
      title={t('addAUser')}
      trigger={(open) => (
        <button type="button" className="btn-primary" onClick={open}>
          {t('addUser')}
        </button>
      )}
    >
      {(close) => (
        <ActionForm
          action={createUser}
          submitLabel={t('createUser')}
          className="space-y-3"
          onSuccess={close}
        >
          <CreateUserFields departments={departments} deliverySites={deliverySites} companies={companies} currentUserIsSuperAdmin={currentUserIsSuperAdmin} />
        </ActionForm>
      )}
    </Dialog>
  );
}

export function EditUserDialog({
  user,
  departments,
  deliverySites,
  companies,
  currentUserIsSuperAdmin,
}: {
  user: UserFields;
  departments: string[];
  deliverySites: DeliverySiteOption[];
  companies: CompanyOption[];
  currentUserIsSuperAdmin: boolean;
}) {
  const t = useTranslations('usersAdmin');
  const c = useTranslations('adminCommon');
  const roleOptions = useRoleOptions();
  const [role, setRole] = useState(user.role);
  const [isSuperAdmin, setIsSuperAdmin] = useState(user.superAdmin);
  // Only an already-*locked* default is the admin's business here - an
  // auto-learned one (from the person's own last order) should show as
  // "no pin set", so saving this form for an unrelated reason (say, just
  // changing department) resubmits blank and doesn't accidentally lock in
  // whatever they happened to pick for themselves most recently. See
  // updateUser in actions.ts, which always treats this field as "pin to
  // this" / "unlock", never "leave unchanged". A stored default can never
  // point at an inactive/deleted site (see deleteDeliverySite and
  // toggleDeliverySiteActive, which both clear it back to null/unlocked
  // the moment that happens), so it's always safe to look it up directly
  // in the active `deliverySites` list passed in below.
  const pinnedDeliverySiteId = user.defaultDeliverySiteLocked ? user.defaultDeliverySiteId ?? '' : '';
  return (
    <Dialog
      title={t('editUser', { name: user.name })}
      trigger={(open) => (
        <button type="button" className="btn-secondary btn-sm" onClick={open}>
          {c('edit')}
        </button>
      )}
    >
      {(close) => (
        <ActionForm
          action={updateUser}
          submitLabel={c('saveChanges')}
          resetOnSuccess={false}
          className="space-y-3"
          onSuccess={close}
        >
          <input type="hidden" name="id" value={user.id} />
          <div>
            <label className="label">{t('email')}</label>
            <input value={user.email ?? t('noEmailOnFile')} disabled className="input" />
            <p className="mt-1 text-xs text-slate-500">
              {t('signsInWith', {
                provider: user.authProvider === 'LOCAL' ? t('localPassword') : user.authProvider,
              })}
            </p>
          </div>
          <div>
            <label className="label">{t('fullName')}</label>
            <input name="name" required defaultValue={user.name} className="input" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">{t('staffId')}</label>
              <input name="staffId" defaultValue={user.staffId ?? ''} className="input" />
            </div>
            <div>
              <label className="label">{t('department')}</label>
              <input name="department" list="dept-list-edit" defaultValue={user.department ?? ''} className="input" />
              <datalist id="dept-list-edit">
                {departments.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
          </div>
          <div>
            <label className="label">{t('role_')}</label>
            <select
              name="role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="input"
            >
              {roleOptions.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          {currentUserIsSuperAdmin ? (
            <div className="flex items-center gap-2">
              <input
                id={`edit-superAdmin-${user.id}`}
                name="superAdmin"
                type="checkbox"
                value="true"
                checked={isSuperAdmin}
                onChange={(e) => setIsSuperAdmin(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
              />
              <label htmlFor={`edit-superAdmin-${user.id}`} className="label mb-0 cursor-pointer">
                System Admin <span className="text-xs font-normal text-slate-500">(bypasses all capability checks; no company required)</span>
              </label>
            </div>
          ) : null}
          {!isSuperAdmin ? (
            <div>
              <label className="label">Company <span className="text-red-500">*</span></label>
              <select name="companyId" required defaultValue={user.companyId ?? ''} className="input">
                <option value="">Select company…</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {companies.length === 0 ? (
                <p className="mt-1 text-xs text-amber-600">No enabled companies. Go to Admin → Companies to enable one first.</p>
              ) : null}
            </div>
          ) : null}
          <div>
            <label className="label">{t('defaultDeliverySite')}</label>
            <select name="defaultDeliverySiteId" defaultValue={pinnedDeliverySiteId} className="input">
              <option value="">{t('defaultDeliverySiteNoneOption')}</option>
              {deliverySites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              {user.defaultDeliverySiteLocked
                ? t('defaultDeliverySiteLockedHint')
                : user.defaultDeliverySiteId
                  ? t('defaultDeliverySiteLearnedHint')
                  : t('defaultDeliverySiteHint')}
            </p>
          </div>
          {role === 'RECEPTION' ? (
            <div>
              <label className="label">{t('receptionSite')}</label>
              <select name="receptionSiteId" defaultValue={user.receptionSiteId ?? ''} className="input">
                <option value="">{t('receptionSiteAllOption')}</option>
                {deliverySites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">{t('receptionSiteHint')}</p>
            </div>
          ) : null}
        </ActionForm>
      )}
    </Dialog>
  );
}

export function ResetPasswordDialog({ user }: { user: Pick<UserFields, 'id' | 'name'> }) {
  const t = useTranslations('usersAdmin');
  return (
    <Dialog
      title={t('resetPasswordFor', { name: user.name })}
      width="max-w-sm"
      trigger={(open) => (
        <button type="button" className="btn-secondary btn-sm" onClick={open}>
          {t('resetPassword')}
        </button>
      )}
    >
      {() => (
        <ActionForm action={resetPassword} submitLabel={t('reset')} resetOnSuccess={false} className="space-y-3">
          <input type="hidden" name="id" value={user.id} />
          <div>
            <label className="label">{t('newTemporaryPassword')}</label>
            <input name="password" type="password" required className="input" autoComplete="new-password" />
            <p className="mt-1 text-xs text-slate-500">{t('resetPasswordHint')}</p>
          </div>
        </ActionForm>
      )}
    </Dialog>
  );
}
