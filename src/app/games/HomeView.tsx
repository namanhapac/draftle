'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TopBar } from '@/components/shell';
import { SiteFooter } from '@/components/legal';
import { Figurine } from '@/components/Figurine';
import { Crest, Icon, Sprite } from '@/components/ui';
import { philosophyName, type Look } from '@/lib/kit';
import type { HomeModel, Mgr, Row } from './home-model';

const MODE: Record<string, [string, string]> = { league: ['League', 'var(--ink)'], tournament: ['Tournament', 'var(--pitch)'], quick: ['Quick game', 'var(--navy)'] };
const KIND: Record<Row['kind'], [string, string]> = { live: ['Live', 'var(--red)'], lobby: ['Lobby', 'var(--navy)'], done: ['Done', 'var(--ink-2)'] };

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Late one' : h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

function Countdown({ deadline }: { deadline: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
  return <span>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}

function Strip({ managers, size = 24, max = 4 }: { managers: Mgr[]; size?: number; max?: number }) {
  const shown = managers.slice(0, max);
  return (
    <span className="row" style={{ gap: 0, flexWrap: 'nowrap' }}>
      <span style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 4, overflow: 'hidden', background: 'var(--ink)', gap: 2 }}>
        {shown.map((m, i) => <Figurine key={i} look={m.look} size={size} frame={false} label={m.name} />)}
      </span>
      {managers.length > max && <span className="mono muted" style={{ fontSize: 12, marginLeft: 8 }}>+{managers.length - max}</span>}
    </span>
  );
}

function UpNextCard({ u }: { u: NonNullable<HomeModel['upNext']> }) {
  return (
    <section aria-labelledby="up-next" className="stack" style={{ gap: 10 }}>
      <h2 id="up-next" className="lbl" style={{ margin: 0 }}>Up next</h2>
      <div className="panel dark home-next">
        <div className="stack" style={{ gap: 8, minWidth: 0 }}>
          <span className="row" style={{ gap: 10 }}><span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>{u.tag}</span></span>
          <span className="px" style={{ fontSize: 34, lineHeight: 1.05 }}>{u.title}</span>
          <span style={{ color: 'var(--muted)' }}>{u.game}</span>
        </div>
        <div className="row home-next-mgrs" style={{ gap: 14, flexWrap: 'nowrap' }}>
          {u.managers.slice(0, 6).map((m, i) => (
            <span key={i} className="stack" style={{ gap: 6, alignItems: 'center' }}>
              <Figurine look={m.look} size={48} frame={false} label={m.name}
                style={{ boxShadow: m.onClock ? '0 0 0 3px var(--gold)' : m.me ? '0 0 0 2px var(--card)' : '0 0 0 2px #3a3e40' }} />
              <span className="lbl" style={{ fontSize: 9, color: m.onClock ? 'var(--gold)' : 'var(--muted)', maxWidth: 64, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
            </span>
          ))}
        </div>
        <div className="stack" style={{ gap: 12, alignItems: 'stretch', minWidth: 200 }}>
          {u.deadline ? (
            <span className="px" style={{ fontSize: 56, lineHeight: 1, color: 'var(--gold)', textAlign: 'center' }}><Countdown deadline={u.deadline} /></span>
          ) : u.big ? (
            <span className="px" style={{ fontSize: 34, lineHeight: 1, color: 'var(--gold)', textAlign: 'center' }}>{u.big}</span>
          ) : null}
          <Link href={`/games/${u.gameId}`} className="btn primary large" style={{ justifyContent: 'center' }}><Icon name={u.icon} size={14} /> {u.cta}</Link>
        </div>
      </div>
    </section>
  );
}

function Headline({ r }: { r: Row }) {
  if (r.away) {
    return (
      <span className="px home-head">
        {r.home} <span style={{ color: r.score ? 'var(--ink)' : 'var(--ink-2)', fontSize: r.score ? undefined : 16 }}>{r.score ?? 'vs'}</span> {r.away}
      </span>
    );
  }
  return <span className="px home-head">{r.home} {r.suffix && <span className="mono muted" style={{ fontSize: 15, fontWeight: 400 }}>{r.suffix}</span>}</span>;
}

export function HomeView({ name, look, philosophy, model, staff }: { name: string; look: Look | null; philosophy: string | null; model: HomeModel | null; staff?: boolean }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState<'all' | Row['kind']>('all');
  const rows = model?.rows ?? [];
  const shown = filter === 'all' ? rows : rows.filter((r) => r.kind === filter);
  const count = (k: Row['kind']) => rows.filter((r) => r.kind === k).length;
  const s = model?.stats;
  const fmt = (v: number | null | undefined, d = 2) => (v == null ? '–' : v.toFixed(d));

  function join(e: React.FormEvent) {
    e.preventDefault();
    router.push(`/join${code.trim() ? `?code=${encodeURIComponent(code.trim().toUpperCase())}` : ''}`);
  }

  return (
    <div className="home-wrap">
      <TopBar right={
        <div className="row" style={{ gap: 14 }}>
          {staff && <Link href="/admin/figurines" className="btn small ghost"><Icon name="gear" size={12} /> Workshop</Link>}
          <Link href="/manager" className="row" style={{ gap: 12, fontWeight: 700, textDecoration: 'none' }}>
            {name}
            <Figurine look={look} size={48} label="Your manager" />
          </Link>
        </div>
      } />
      <main className="page" style={{ paddingTop: 44 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 28, gap: 16 }}>
          <h1 className="title" style={{ fontSize: 56 }}>{greeting()}, {name}</h1>
          <form className="row" onSubmit={join} style={{ gap: 10 }}>
            <div className="input" style={{ width: 170 }}>
              <input aria-label="Game code" className="mono" placeholder="DRFT-7K2" value={code} onChange={(e) => setCode(e.target.value)} maxLength={8} />
            </div>
            <button className="btn" type="submit"><Icon name="hash" size={14} /> Join</button>
            <Link href="/games/new" className="btn primary"><Icon name="plus" size={14} /> New game</Link>
          </form>
        </div>

        <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: 32 }}>
          <div className="stack" style={{ gap: 36, minWidth: 0 }}>
            {model?.upNext && <UpNextCard u={model.upNext} />}

            <section className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h2 className="title" style={{ fontSize: 30 }}>My games</h2>
                {rows.length > 0 && (
                  <div className="seg" role="group" aria-label="Filter games">
                    {([['all', `All ${rows.length}`], ['live', `Live ${count('live')}`], ['lobby', `Lobby ${count('lobby')}`], ['done', `Done ${count('done')}`]] as const).map(([k, l]) => (
                      <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
                    ))}
                  </div>
                )}
              </div>

              {model === null ? null : rows.length === 0 ? (
                <div className="empty stack" style={{ alignItems: 'center', gap: 16, padding: 48 }}>
                  <Sprite src="trophy.png" w={70} h={80} />
                  <Link href="/games/new" className="btn primary large"><Icon name="play" size={16} /> Start your first draft</Link>
                </div>
              ) : (
                <div className="panel shadow" style={{ overflow: 'hidden' }}>
                  <table className="t home-table">
                    <thead><tr><th style={{ width: 64 }}>Club</th><th>Game</th><th style={{ width: 170 }}>Status</th><th style={{ width: 70, textAlign: 'center' }}>Pos</th><th style={{ width: 110 }} /></tr></thead>
                    <tbody>
                      {shown.map((r) => {
                        const [modeName, modeBg] = MODE[r.mode] ?? [r.mode, 'var(--ink)'];
                        const [kName, kBg] = KIND[r.kind];
                        return (
                          <tr key={r.club.id} style={{ background: r.kind === 'done' ? 'var(--ground)' : undefined }}>
                            <td><Crest primary={r.club.primary_color} secondary={r.club.secondary_color} size={40} /></td>
                            <td>
                              <div className="stack" style={{ gap: 6 }}>
                                <Headline r={r} />
                                <span className="row" style={{ gap: 10 }}>
                                  <span className="tag" style={{ background: modeBg }}>{modeName}</span>
                                  <span className="muted">{r.game}</span>
                                  <Strip managers={r.managers} />
                                </span>
                              </div>
                            </td>
                            <td>
                              <div className="stack" style={{ gap: 4, alignItems: 'flex-start' }}>
                                <span className="tag" style={{ background: kBg }}>{kName}</span>
                                <span className="muted" style={{ fontSize: 14 }}>{r.when}</span>
                              </div>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <span className="px row" style={{ fontSize: 22, gap: 6, justifyContent: 'center', flexWrap: 'nowrap' }}>
                                {r.champion && <Icon name="trophy" size={14} color="var(--gold)" label="Champions" />}{r.pos}
                              </span>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <Link href={`/games/${r.gameId}`} className="btn small"><Icon name="arrow" size={12} /> View</Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <aside className="stack" style={{ gap: 24 }}>
            <section className="panel shadow">
              <div className="row" style={{ padding: 18, gap: 16, flexWrap: 'nowrap' }}>
                <Figurine look={look} size={96} label="Your manager" />
                <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                  <span className="px" style={{ fontSize: 26, lineHeight: 1 }}>{name}</span>
                  <span className="lbl">{philosophyName(philosophy) ?? 'Manager'}</span>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', borderTop: '2px solid var(--ink)' }}>
                {([['Played', s?.played ?? 0, 'var(--ink)'], ['Won', s?.won ?? 0, 'var(--ink)'], ['Titles', s?.titles ?? 0, 'var(--red)']] as const).map(([l, v, c], i) => (
                  <div key={l} className="stack" style={{ gap: 4, alignItems: 'center', padding: '14px 6px', borderLeft: i ? '2px solid var(--ground-2)' : 0 }}>
                    <span className="px" style={{ fontSize: 26, color: c }}>{v}</span>
                    <span className="lbl" style={{ fontSize: 9 }}>{l}</span>
                  </div>
                ))}
              </div>
              <div style={{ padding: '0 18px 18px' }}>
                <Link href="/manager" className="btn full small"><Icon name="gear" size={12} /> Edit manager</Link>
              </div>
            </section>

            <section className="panel shadow">
              <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Your stats</h2></div>
              {([
                ['Formation', s?.formation ?? '–'],
                ['Tactic', s?.tactic ?? '–'],
                ['Possession', s?.possession == null ? '–' : `${Math.round(s.possession)}%`],
                ['xG per game', fmt(s?.xg)],
                ['xG against', fmt(s?.xga)],
              ] as const).map(([k, v]) => (
                <div key={k} className="row" style={{ justifyContent: 'space-between', padding: '12px 18px', borderBottom: '2px solid var(--ground-2)' }}>
                  <span className="muted">{k}</span>
                  <span className="px" style={{ fontSize: 20 }}>{v}</span>
                </div>
              ))}
            </section>

            <section className="panel shadow">
              <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Trophy cabinet</h2></div>
              <div className="home-shelf">
                {(model?.trophies ?? []).map((t, i) => (
                  <div key={i} className="stack" style={{ alignItems: 'center', gap: 8 }}>
                    <Sprite src="trophy.png" w={56} h={64} alt="" />
                    <span className="lbl" style={{ fontSize: 9, textAlign: 'center' }}>{t.game}</span>
                  </div>
                ))}
                <div className="stack" style={{ alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 56, height: 64, border: '2px dashed var(--ink-2)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="lock" size={14} color="var(--ink-2)" />
                  </span>
                  <span className="lbl" style={{ fontSize: 9 }}>Next title</span>
                </div>
              </div>
            </section>
          </aside>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
