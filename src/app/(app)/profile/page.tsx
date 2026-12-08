import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/session';
import { ROLE_LABEL } from '@/lib/rbac';
import { PageHeader, Section } from '@/components/ui';
import { ActionForm } from '@/components/action-form';
import { changePassword } from './actions';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const user = await requireUser();

  const dbUser = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: {
      name: true,
      email: true,
      staffId: true,
      department: true,
      role: true,
      superAdmin: true,
      authProvider: true,
      lastLoginAt: true,
    },
  });

  const canChangePassword = dbUser.authProvider === 'LOCAL';
  const roleLabel = dbUser.superAdmin ? 'System Admin' : ROLE_LABEL[dbUser.role];

  return (
    <>
      <PageHeader title="My Profile" />

      <div className="max-w-xl space-y-6">
        <Section title="Account Details">
          <dl className="divide-y divide-slate-100">
            {[
              { label: 'Name', value: dbUser.name },
              { label: 'Email', value: dbUser.email ?? '—' },
              { label: 'Staff ID', value: dbUser.staffId ?? '—' },
              { label: 'Department', value: dbUser.department ?? '—' },
              { label: 'Role', value: roleLabel },
              {
                label: 'Last login',
                value: dbUser.lastLoginAt
                  ? new Intl.DateTimeFormat('en-MY', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(dbUser.lastLoginAt)
                  : '—',
              },
            ].map(({ label, value }) => (
              <div key={label} className="flex items-baseline gap-4 px-5 py-3">
                <dt className="w-28 shrink-0 text-xs font-medium text-slate-500">{label}</dt>
                <dd className="text-sm text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
        </Section>

        {canChangePassword ? (
          <Section title="Change Password">
            <div className="px-5 py-4">
              <ActionForm action={changePassword} submitLabel="Update Password">
                <div className="space-y-4">
                  <div>
                    <label className="label" htmlFor="currentPassword">
                      Current password
                    </label>
                    <input
                      id="currentPassword"
                      name="currentPassword"
                      type="password"
                      autoComplete="current-password"
                      required
                      className="input mt-1"
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="newPassword">
                      New password
                    </label>
                    <input
                      id="newPassword"
                      name="newPassword"
                      type="password"
                      autoComplete="new-password"
                      required
                      className="input mt-1"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      At least 10 characters with uppercase, lowercase and a number.
                    </p>
                  </div>
                  <div>
                    <label className="label" htmlFor="confirmPassword">
                      Confirm new password
                    </label>
                    <input
                      id="confirmPassword"
                      name="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      required
                      className="input mt-1"
                    />
                  </div>
                </div>
              </ActionForm>
            </div>
          </Section>
        ) : (
          <Section title="Password">
            <p className="px-5 py-4 text-sm text-slate-500">
              Your password is managed by your organisation's directory. Contact IT to reset it.
            </p>
          </Section>
        )}
      </div>
    </>
  );
}
