'use client';
// Staff only: how far new players get, step by step.
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { TO_GAMES, TopBar } from '@/components/shell';
import { Loader } from '@/components/ui';
import { STEPS, type Step } from '@/lib/first/steps';

const NAMES: Record<Step, string> = {
  landed: 'Opened the landing page', dared: 'Opened a dare', picked: 'Took a first card', drafted: 'Finished the draft', kicked_off: 'Kicked off', finished: 'Saw the result',
  rematch: 'Drafted again', shared: 'Dared a friend', keep: 'Tapped Keep', kept: 'Kept the club',
};
const DAYS = [1, 7, 30] as const;

export default function FunnelPage() {
  const userId = useRequireUser();
  const [days, setDays] = useState<number>(7);
  const [got, setGot] = useState<{ days: number; n: Map<string, number> | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let gone = false;
    createClient().rpc('admin_first_steps', { p_days: days }).then(({ data, error }) => {
      if (!gone) setGot({ days, n: error ? null : new Map((data as { step: string; visits: number }[]).map((r) => [r.step, Number(r.visits)])) });
    });
    return () => { gone = true; };
  }, [userId, days]);
  const n = got?.n;
  const top = Math.max(1, ...(n ? n.values() : []));
  return (
    <>
      <TopBar back={TO_GAMES} />
      <main className="page" style={{ maxWidth: 760 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
          <h1 className="title">New players</h1>
          <div className="seg" role="group" aria-label="Period">
            {DAYS.map((d) => <button key={d} type="button" aria-pressed={d === days} onClick={() => setDays(d)}>{d === 1 ? '1 day' : `${d} days`}</button>)}
          </div>
        </div>
        {!got ? <Loader /> : !n ? <div className="empty">Staff only</div> : (
          <div className="panel pad stack" style={{ gap: 16 }}>
            {STEPS.map((s) => {
              const v = n.get(s) ?? 0;
              return (
                <div key={s}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><strong>{NAMES[s]}</strong><span className="px" style={{ fontSize: 20 }}>{v}</span></div>
                  <div style={{ height: 12, border: '2px solid var(--ink)', borderRadius: 2, background: 'var(--ground-2)', marginTop: 4 }}>
                    <div style={{ width: `${(100 * v) / top}%`, height: '100%', background: 'var(--red)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
