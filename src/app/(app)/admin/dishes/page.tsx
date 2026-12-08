import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { prisma } from '@/lib/prisma';
import { requireCapability } from '@/lib/session';
import { containsInsensitive, decodeTags } from '@/lib/db-compat';
import { getRestaurantsForDropdown } from '@/lib/cache';
import { formatSen } from '@/lib/money';
import { PageHeader, Section, EmptyState } from '@/components/ui';
import { InlineSubmit } from '@/components/action-form';
import { Pagination, parsePage, parsePageSize } from '@/components/pagination';

import { deleteDish, toggleDishActive } from './actions';
import { AddDishButton, EditDishDialog } from './dish-form';

export const dynamic = 'force-dynamic';

const DEFAULT_PAGE_SIZE = 25;

export default async function DishesPage({
  searchParams,
}: {
  searchParams: Promise<{ restaurant?: string; q?: string; page?: string; pageSize?: string; sort?: string; dir?: string }>;
}) {
  await requireCapability('catalogue:manage');
  const params = await searchParams;
  const t = await getTranslations('dishesAdmin');
  const c = await getTranslations('adminCommon');
  const page = parsePage(params.page);
  const pageSize = parsePageSize(params.pageSize, DEFAULT_PAGE_SIZE);
  const sort = params.sort ?? '';
  const dir: 'asc' | 'desc' = params.dir === 'desc' ? 'desc' : 'asc';

  const restaurants = await getRestaurantsForDropdown();

  const where = {
    restaurantId: params.restaurant || undefined,
    name: params.q ? containsInsensitive(params.q) : undefined,
  };

  const [total, dishes] = await Promise.all([
    prisma.dish.count({ where }),
    prisma.dish.findMany({
      where,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      orderBy: (sort === 'code'       ? { code: dir }
              : sort === 'name'       ? { name: dir }
              : sort === 'restaurant' ? { restaurant: { name: dir } }
              : sort === 'category'   ? { category: dir }
              : sort === 'price'      ? { priceSen: dir }
              : sort === 'status'     ? { active: dir === 'asc' ? 'desc' : 'asc' }
              : sort === 'rating'     ? { ratingAvg: dir }
              : [{ active: 'desc' }, { restaurant: { name: 'asc' } }, { name: 'asc' }]) as any,
      include: { restaurant: { select: { name: true, active: true } } },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  // tags are a scalar list on Postgres and a delimited string on SQLite
  const rows = dishes.map((d) => ({ ...d, tags: decodeTags(d.tags) }));

  function colHref(col: string) {
    const p = new URLSearchParams();
    if (params.restaurant) p.set('restaurant', params.restaurant);
    if (params.q) p.set('q', params.q);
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
        action={
          <>
            <a href="/api/exports/dishes" className="btn-secondary">
              {c('exportCsv')}
            </a>
            <AddDishButton restaurants={restaurants} />
          </>
        }
      />

      {restaurants.length === 0 ? (
        <EmptyState
          title={t('addRestaurantFirst')}
          hint={t('addRestaurantFirstHint')}
          action={
            <Link href="/admin/restaurants" className="btn-primary">
              {t('goToRestaurants')}
            </Link>
          }
        />
      ) : (
        <Section
            title={t('catalogue')}
            description={t('dishCount', { count: total })}
            action={
              <form method="get" className="flex gap-2">
                <select name="restaurant" defaultValue={params.restaurant ?? ''} className="input !w-44 !py-1 text-xs">
                  <option value="">{t('allRestaurantsOption')}</option>
                  {restaurants.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <input
                  name="q"
                  defaultValue={params.q ?? ''}
                  placeholder={t('searchPlaceholder')}
                  className="input !w-36 !py-1 text-xs"
                />
                <button type="submit" className="btn-secondary btn-sm">
                  {t('filter')}
                </button>
              </form>
            }
          >
            {rows.length === 0 ? (
              <EmptyState title={t('noDishesMatch')} hint={t('noDishesMatchHint')} />
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <SortTh col="code" label={t('code')} />
                      <th />
                      <SortTh col="name" label={t('dish')} />
                      <SortTh col="restaurant" label={t('restaurant')} />
                      <SortTh col="category" label={t('category')} />
                      <SortTh col="price" label={t('price')} className="num" />
                      <SortTh col="rating" label="Rating" />
                      <SortTh col="status" label={c('status')} />
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((d) => (
                      <tr key={d.id}>
                        <td className="font-mono text-xs text-slate-500">{d.code ?? '—'}</td>
                        <td className="w-10">
                          {d.imageUrl ? (
                            <img
                              src={d.imageUrl.startsWith('data:') ? `/api/dishes/${d.id}/image` : d.imageUrl}
                              alt={d.name}
                              className="h-9 w-9 rounded-md object-cover border border-slate-100"
                            />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-100 text-lg text-slate-300">
                              🍽
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="font-medium text-slate-900">{d.name}</div>
                          {d.tags.length > 0 ? (
                            <div className="mt-0.5 flex flex-wrap gap-1">
                              {d.tags.map((tag) => (
                                <span key={tag} className="badge bg-slate-100 text-slate-600">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </td>
                        <td className="text-slate-600">{d.restaurant.name}</td>
                        <td className="text-slate-600">{d.category ?? '—'}</td>
                        <td className="num font-medium text-slate-900 text-left">{formatSen(d.priceSen)}</td>
                        <td className="whitespace-nowrap text-sm">
                          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                          {(d as any).ratingCount > 0 ? (
                            <span className="flex items-center gap-1">
                              <span className="text-amber-400">★</span>
                              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                              <span className="font-medium text-slate-700">{((d as any).ratingAvg ?? 0).toFixed(1)}</span>
                              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                              <span className="text-xs text-slate-400">({(d as any).ratingCount})</span>
                            </span>
                          ) : (
                            <span className="text-slate-300 text-xs">No ratings</span>
                          )}
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              d.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {d.active ? c('active') : c('inactive')}
                          </span>
                        </td>
                        <td>
                          <div className="flex justify-end gap-1.5">
                            <EditDishDialog dish={d} restaurants={restaurants} />
                            <form action={toggleDishActive}>
                              <input type="hidden" name="id" value={d.id} />
                              <InlineSubmit label={d.active ? c('disable') : c('enable')} />
                            </form>
                            <form action={deleteDish}>
                              <input type="hidden" name="id" value={d.id} />
                              <InlineSubmit
                                label={c('delete')}
                                variant="danger"
                                confirm={t('deleteConfirm', { name: d.name })}
                              />
                            </form>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <Pagination
                  basePath="/admin/dishes"
                  page={page}
                  pageSize={pageSize}
                  total={total}
                  searchParams={{ restaurant: params.restaurant, q: params.q, sort: params.sort, dir: params.dir }}
                />
              </div>
            )}
          </Section>

      )}
    </>
  );
}
