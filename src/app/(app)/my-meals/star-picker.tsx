'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { rateDish } from './actions';

export function StarPicker({
  orderItemId,
  initialValue,
}: {
  orderItemId: string;
  initialValue: number | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState<number | null>(initialValue);
  const [hover, setHover] = useState<number | null>(null);

  function pick(v: number) {
    setValue(v);
    startTransition(async () => {
      await rateDish(orderItemId, v);
      router.refresh();
    });
  }

  const display = hover ?? value ?? 0;
  return (
    <div className="flex items-center gap-0.5" aria-label="Rate this dish">
      {[1, 2, 3, 4, 5].map((v) => (
        <button
          key={v}
          type="button"
          disabled={pending}
          onClick={() => pick(v)}
          onMouseEnter={() => setHover(v)}
          onMouseLeave={() => setHover(null)}
          className={`text-lg leading-none transition-colors ${v <= display ? 'text-amber-400' : 'text-slate-200'} ${pending ? 'cursor-wait' : 'hover:text-amber-400 cursor-pointer'}`}
          aria-label={`${v} star${v !== 1 ? 's' : ''}`}
        >
          ★
        </button>
      ))}
    </div>
  );
}
