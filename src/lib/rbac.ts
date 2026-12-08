import type { Role } from '@prisma/client';

/**
 * Capability-based access control. Pages and server actions check a
 * capability, never a role literal, so adding a role later is a one-line
 * change to this table.
 */
export const CAPABILITIES = [
  'catalogue:manage', // restaurants, dishes, prices
  'menu:plan', // create/edit/publish weekly cycles
  'users:manage', // create users, change roles
  'subsidy:manage', // create/edit company subsidy rules
  'order:place', // build a cart and check out
  'analytics:view', // demand, participation, popularity dashboards
  'finance:view', // revenue, subsidy cost, payment reconciliation
  'finance:export', // download settlement / payroll files
  'invoice:manage', // upload, approve, dispute and delete vendor invoices (Admin)
  'invoice:pay',    // mark approved invoices as paid (Finance)
  'kitchen:view', // per-restaurant production counts after cutoff
  'settings:manage', // site branding, favicon, support email, maintenance banner
  'delivery:confirm', // reception marks a site's delivery as received, with optional photo proof
  'audit:view', // view the system audit log
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  ADMIN: [
    'catalogue:manage',
    'invoice:manage',
    'menu:plan',
    'users:manage',
    'subsidy:manage',
    'order:place',
    'analytics:view',
    'kitchen:view',
    'settings:manage',
    'delivery:confirm',
    'audit:view',
  ],
  ANALYTICS: ['analytics:view', 'kitchen:view', 'audit:view', 'order:place'],
  FINANCE: ['finance:view', 'finance:export', 'invoice:pay', 'kitchen:view', 'analytics:view', 'audit:view', 'order:place'],
  RECEPTION: ['delivery:confirm', 'order:place'],
  USER: ['order:place'],
};

export function can(role: Role | undefined | null, capability: Capability): boolean {
  if (!role) return false;
  return ROLE_CAPABILITIES[role]?.includes(capability) ?? false;
}

export function canAny(role: Role | undefined | null, capabilities: Capability[]): boolean {
  return capabilities.some((c) => can(role, c));
}

export function capabilitiesFor(role: Role): readonly Capability[] {
  return ROLE_CAPABILITIES[role] ?? [];
}

/** Where each role lands after signing in. */
export function landingPathFor(role: Role): string {
  switch (role) {
    case 'ADMIN':
      return '/analytics';
    case 'ANALYTICS':
      return '/analytics';
    case 'FINANCE':
      return '/finance';
    case 'RECEPTION':
      return '/reception';
    default:
      return '/dashboard';
  }
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Operations Admin',
  ANALYTICS: 'Analytics',
  FINANCE: 'Finance',
  RECEPTION: 'Reception',
  USER: 'Employee',
};

/**
 * Maps directory group names (Joget group names, lower-cased) to a Role.
 * Configured via JOGET_GROUP_ROLE_MAP, e.g.
 *   "Admin:ADMIN,Finance:FINANCE,Analytics:ANALYTICS"
 * Groups not listed fall through to USER. Parsed once per process.
 */
function parseGroupRoleMap(): Record<string, Role> {
  const raw =
    process.env.JOGET_GROUP_ROLE_MAP ?? 'Admin:ADMIN,Finance:FINANCE,Analytics:ANALYTICS,Reception:RECEPTION';
  const map: Record<string, Role> = {};
  for (const pair of raw.split(',')) {
    const [group, role] = pair.split(':').map((s) => s.trim());
    if (!group || !role) continue;
    if (!['ADMIN', 'ANALYTICS', 'FINANCE', 'RECEPTION', 'USER'].includes(role)) continue;
    map[group.toLowerCase()] = role as Role;
  }
  return map;
}

const GROUP_ROLE_MAP = parseGroupRoleMap();

/** Highest-privilege role implied by a user's directory groups. Defaults to USER. */
export function roleFromGroups(groups: string[] | undefined | null): Role {
  const priority: Role[] = ['ADMIN', 'FINANCE', 'ANALYTICS', 'RECEPTION', 'USER'];
  const matched = new Set(
    (groups ?? []).map((g) => GROUP_ROLE_MAP[g.trim().toLowerCase()]).filter((r): r is Role => Boolean(r)),
  );
  return priority.find((role) => matched.has(role)) ?? 'USER';
}