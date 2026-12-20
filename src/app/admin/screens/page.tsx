'use client';
// Screen viewer (staff only): open any game screen in any state without
// making a game. Sample screens use made-up games and never write; the Play
// screens are the real pages with your own data.
import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';
import { SCREENS, optsQuery, readOpts, screenOf, type Mode, type Opts, type You } from './screens';

const WIDTHS: [string, string, number | null][] = [['desktop', 'Desktop', null], ['tablet', 'Tablet', 820], ['phone', 'Phone', 390]];
const GROUPS = [...new Set(SCREENS.map((s) => s.group))];

function Seg<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="sv-ctl">
      <span className="lbl">{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{l}</button>)}
      </div>
    </div>
  );
}

function Viewer() {
  const userId = useRequireUser();
  const router = useRouter();
  const path = usePathname();
  const q = useSearchParams();
  const [staff, setStaff] = useState<boolean | null>(null);
  const o = useMemo(() => readOpts(new URLSearchParams(q.toString())), [q]);
  const width = WIDTHS.find(([k]) => k === q.get('w')) ?? WIDTHS[0];
  const def = screenOf(o.screen);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!userId) return;
    createClient().from('profiles').select('is_staff').eq('id', userId).maybeSingle().then(({ data }) => setStaff(!!data?.is_staff));
  }, [userId]);

  const go = (patch: Partial<Opts>, w = width[0]) => {
    const next: Opts = { ...o, ...patch };
    if (patch.screen && patch.screen !== o.screen) next.state = screenOf(patch.screen).states[0][0];
    if (next.mode === 'quick') next.n = 2;
    else if (o.mode === 'quick' && next.n < 4) next.n = 4;
    next.bots = Math.min(next.bots, next.n - 1);
    router.replace(`${path}?${optsQuery(next)}&w=${w}`, { scroll: false });
  };

  if (staff === null) return <div className="page"><span className="lbl">Loading</span></div>;
  if (!staff) return <div className="narrow"><div className="empty">Staff only</div></div>;

  const src = def.real ? def.real(o.state) : `/admin/screens/view?${optsQuery(o)}`;
  const quick = o.mode === 'quick';

  return (
    <div className="sv">
      <nav className="sv-list" aria-label="Screens">
        {GROUPS.map((g) => (
          <div key={g}>
            <div className="sv-group lbl">{g}</div>
            {SCREENS.filter((s) => s.group === g).map((s) => (
              <button key={s.key} type="button" className="sv-item" aria-current={s.key === o.screen ? 'page' : undefined} onClick={() => go({ screen: s.key })}>
                {s.label}{s.real && <span className="tag line">Real</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <section className="sv-main">
        <div className="sv-bar">
          {def.states.length > 1 && <Seg label="State" value={o.state} options={def.states} onPick={(state) => go({ state })} />}
          {def.formats && <Seg<Mode> label="Format" value={o.mode} options={[['league', 'League'], ['tournament', 'Tournament'], ['quick', 'Quick 1v1']]} onPick={(mode) => go({ mode })} />}
          {def.you && <Seg<You> label="You are" value={o.you} options={[['host', 'Host'], ['guest', 'Guest'], ['watch', 'Watching']]} onPick={(you) => go({ you })} />}
          {def.managers && !quick && <Seg<number> label="Managers" value={o.n} options={[4, 5, 6, 7, 8].map((n) => [n, String(n)])} onPick={(n) => go({ n })} />}
          {def.managers && <Seg<number> label="Bots" value={o.bots} options={Array.from({ length: o.n }, (_, i) => [i, String(i)])} onPick={(bots) => go({ bots })} />}
          <Seg label="Width" value={width[0]} options={WIDTHS.map(([k, l]) => [k, l])} onPick={(w) => go({}, w)} />
          <div className="sv-ctl" style={{ marginLeft: 'auto' }}>
            <span className="lbl">&nbsp;</span>
            <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
              <button className="btn small" type="button" onClick={() => setReload(reload + 1)}><Icon name="refresh" size={12} /> Reload</button>
              <Link className="btn small" href={src} target="_blank"><Icon name="share" size={12} /> New tab</Link>
            </div>
          </div>
        </div>
        <div className="sv-stage">
          <div className="sv-frame" style={{ width: width[2] ?? '100%' }}>
            {!def.real && <span className="tag sv-sample">Sample</span>}
            <iframe key={`${src}:${reload}`} src={src} title={def.label} />
          </div>
        </div>
      </section>
    </div>
  );
}

export default function ScreenViewer() {
  return (
    <main>
      <TopBar right={<Link className="btn small" href="/games"><Icon name="back" size={12} /> Home</Link>} />
      <Suspense fallback={<div className="page"><span className="lbl">Loading</span></div>}>
        <Viewer />
      </Suspense>
    </main>
  );
}
