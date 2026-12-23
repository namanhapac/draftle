'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TopBar } from '@/components/shell';
import { SiteFooter } from '@/components/legal';
import { FirstPick } from '@/components/first/FirstPick';
import { dailySeed } from '@/lib/first/daily';
import { ROUNDS } from '@/lib/first/deal';
import { newSeed } from '@/lib/first/store';
import { Figurine } from '@/components/Figurine';
import { ProfileMenu } from '@/components/ProfileMenu';
import { Crest, Icon, Sprite } from '@/components/ui';
import { philosophyName, shortName, type Look } from '@/lib/kit';
import { opened } from './opened';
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
          {u.dare && <Crest primary={u.dare.club.primary} secondary={u.dare.club.secondary} look={u.dare.club.look} size={72} />}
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
          <Link href={u.href} onClick={() => { if (u.dare) opened.add(u.dare.code); }} className="btn primary large" style={{ justifyContent: 'center' }}><Icon name={u.icon} size={14} /> {u.cta}</Link>
        </div>
      </div>
    </section>
  );
}

/** Nothing is waiting: today's draft, or a new match once you have played it, starts right here with its first pick. */
function NextDraft({ daily }: { daily: string | null }) {
  const [random] = useState(newSeed);
  return (
    <section aria-labelledby="up-next" className="stack" style={{ gap: 10 }}>
      <h2 id="up-next" className="lbl" style={{ margin: 0 }}>Up next</h2>
      <div className="panel dark home-deal">
        <div className="stack" style={{ gap: 12, alignItems: 'flex-start' }}>
          <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>{daily ? 'Today\'s draft · one try' : 'New match'}</span>
          <span className="px" style={{ fontSize: 40, lineHeight: 1.05 }}>Pick your {ROUNDS[0].ask}</span>
        </div>
        <FirstPick key={daily ?? random} seed={daily ? dailySeed(daily) : random} daily={daily ?? undefined} />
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
  const [filter, setFilter] = useState<'all' | Row['kind']>('all');
  const rows = model?.rows ?? [];
  const shown = filter === 'all' ? rows : rows.filter((r) => r.kind === filter);
  const count = (k: Row['kind']) => rows.filter((r) => r.kind === k).length;
  const s = model?.stats;
  const fmt = (v: number | null | undefined, d = 2) => (v == null ? '–' : v.toFixed(d));


  return (
    <div className="home-wrap">
      <TopBar right={<ProfileMenu name={name} look={look} staff={staff} />} />
      <main className="page" style={{ paddingTop: 44 }}>
        <h1 className="title" style={{ fontSize: 56, marginBottom: 28, overflowWrap: 'anywhere' }}>{greeting()}, {shortName(name)}</h1>

        <div className="grid-main home-cols">
          <div className="stack" style={{ gap: 36, minWidth: 0 }}>
            {!model ? <div className="panel dark home-wait" aria-hidden="true" /> : model.upNext ? <UpNextCard u={model.upNext} /> : <NextDraft daily={model.daily.played ? null : model.daily.day} />}

            <section className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h2 className="title" style={{ fontSize: 30 }}>My games</h2>
                <div className="row" style={{ gap: 10 }}>
                  {rows.length > 0 && (
                    <div className="seg" role="group" aria-label="Filter games">
                      {([['all', `All ${rows.length}`], ['live', `Live ${count('live')}`], ['lobby', `Lobby ${count('lobby')}`], ['done', `Done ${count('done')}`]] as const).map(([k, l]) => (
                        <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
                      ))}
                    </div>
                  )}
                  <Link href="/games/new" className="btn"><Icon name="hash" size={14} /> Join</Link>
                  <Link href="/games/new?tab=new" className="btn"><Icon name="plus" size={14} /> New game</Link>
                </div>
              </div>

              {model === null ? null : rows.length === 0 ? (
                <div className="empty">No games yet</div>
              ) : (
                <div className="panel shadow" style={{ overflow: 'hidden' }}>
                  <table className="t home-table">
                    <thead><tr><th style={{ width: 64 }}>Club</th><th>Game</th><th style={{ width: 170 }}>Status</th><th style={{ width: 70, textAlign: 'center' }}>Pos</th><th style={{ width: 110 }} /></tr></thead>
                    <tbody>
                      {shown.map((r) => {
                        const [modeName, modeBg] = MODE[r.mode] ?? [r.mode, 'var(--ink)'];
                        const [kName, kBg] = KIND[r.kind];
                        return (
                          <tr key={r.club.id} className="home-row" style={{ background: r.kind === 'done' ? 'var(--ground)' : undefined }}
                            onClick={(e) => { if (!(e.target as HTMLElement).closest('a, button')) router.push(`/games/${r.gameId}`); }}>
                            <td><Crest primary={r.club.primary_color} secondary={r.club.secondary_color} look={r.club.club_look} size={40} /></td>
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
                <div className="stack" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                  <span className="px" style={{ fontSize: 24, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shortName(name)}</span>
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

            {model && (model.daily.played || model.upNext) && (
              <section className="panel shadow">
                <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Today&apos;s draft</h2></div>
                <div className="stack" style={{ gap: 14, padding: 18 }}>
                  {model.daily.played && <span className="px" style={{ fontSize: 26, lineHeight: 1 }}>{model.daily.played.place} <span className="muted" style={{ fontSize: 18 }}>of {model.daily.played.players}</span></span>}
                  <Link href="/daily" className="btn full small"><Icon name={model.daily.played ? 'list' : 'play'} size={12} /> {model.daily.played ? 'See the table' : 'Play'}</Link>
                </div>
              </section>
            )}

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
