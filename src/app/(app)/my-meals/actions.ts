'use server';

import { prisma } from '@/lib/prisma';
import { assertCapability } from '@/lib/session';

export type RateResult = { ok: boolean; error?: string };

export async function rateDish(orderItemId: string, value: number): Promise<RateResult> {
  if (value < 1 || value > 5) return { ok: false, error: 'Invalid rating value.' };

  const user = await assertCapability('order:place');

  const orderItem = await prisma.orderItem.findUnique({
    where: { id: orderItemId },
    select: {
      id: true,
      receivedAt: true,
      notReceivedAt: true,
      order: { select: { userId: true } },
      menuItem: { select: { dishId: true } },
    },
  });

  if (!orderItem) return { ok: false, error: 'Order item not found.' };
  if (orderItem.order.userId !== user.id) return { ok: false, error: 'Not your order.' };
  if (!orderItem.receivedAt) return { ok: false, error: 'Meal not yet confirmed as received.' };
  if (orderItem.notReceivedAt) return { ok: false, error: 'Cannot rate a meal you reported as not received.' };

  const dishId = orderItem.menuItem.dishId;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (prisma as any).dishRating.upsert({
    where: { orderItemId },
    create: { orderItemId, userId: user.id, dishId, value },
    update: { value },
  });

  // Recompute denormalized aggregate on Dish
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const agg = await (prisma as any).dishRating.aggregate({
    where: { dishId },
    _avg: { value: true },
    _count: { value: true },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (prisma as any).dish.update({
    where: { id: dishId },
    data: {
      ratingAvg: agg._avg.value,
      ratingCount: agg._count.value,
    },
  });

  return { ok: true };
}
