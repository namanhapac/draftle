'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Crest, Icon, lineOf, PlayerFace, PosTag } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import { isInjured, snake, type Club, type Footballer, type Game, type Manager, type Pick } from './types';
import { Figurine } from '@/components/Figurine';
import { DUTY_BY_KEY } from '@/lib/engine/duties';
import { perStarter, randomPick, spendWarning, type SpendWarning } from '@/lib/draft';
import { activeCount, applyFilters, FilterModal, clearFilters, NO_FILTERS, roleFit, type Filters, type SortKey } from './DraftFilters';

type View = 'board' | 'players';

interface Props { game: Game; clubs: Club[]; picks: Pick[]; pool: Footballer[] }

function useClock(deadline: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000)) : null;
}

export function DraftRoom({ game, clubs, picks, pool, userId, call, managers, startView }: Props & { userId: string; managers: Map<string, Manager>; call: (fn: string, args: Record<string, unknown>, quiet?: boolean) => Promise<boolean>; startView?: View }) {
  const n = clubs.length;
  const total = n * game.squad_size;
  const byPos = useMemo(() => new Map(clubs.map((c) => [c.draft_position, c])), [clubs]);
  const onClock = byPos.get(snake(game.pick_no, n));
  const myClub = clubs.find((c) => c.owner_id === userId);
  // The draft opens with a short countdown; nobody can pick until it ends.
  const startsIn = useClock(game.draft_starts_at ?? null);
  const countingDown = startsIn !== null && startsIn > 0;
  const myTurn = onClock?.owner_id === userId && !countingDown;
  const secondsLeft = useClock(game.pick_deadline);
  const [introOpen, setIntroOpen] = useState(true);

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [confirmRandom, setConfirmRandom] = useState(false);
  const [confirmSpend, setConfirmSpend] = useState<Footballer | null>(null);
  const [q, setQ] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Opens on the player list when the pick is yours, start countdown included; after that the view only changes when you switch it.
  const [view, setView] = useState<View>(startView ?? (onClock?.owner_id === userId ? 'players' : 'board'));

  const taken = useMemo(() => new Set(picks.map((p) => p.footballer_id)), [picks]);
  // the host can leave injured players out: they stay in the list, but nobody can draft them
  const noInjured = game.injured_players === false;
  const available = useMemo(() => pool.filter((f) => !taken.has(f.id) && !(noInjured && isInjured(f))), [pool, taken, noInjured]);
  const byId = useMemo(() => new Map(pool.map((f) => [f.id, f])), [pool]);
  const myPicks = picks.filter((p) => p.club_id === myClub?.id);

  // Mirrors the server rule: after a pick you must still afford the cheapest players for your remaining slots.
  const reserve = useMemo(() => {
    const slotsAfter = Math.max(0, game.squad_size - myPicks.length - 1);
    const cheap = available.map((f) => f.price_m).sort((a, b) => a - b);
    return cheap.slice(0, slotsAfter).reduce((s, v) => s + v, 0);
  }, [available, game.squad_size, myPicks.length]);
  const canAfford = (f: Footballer) => !!myClub && !(noInjured && isInjured(f)) && f.price_m <= myClub.budget_left_m - reserve;

  // When the clock runs out, any manager's page asks the server to auto pick.
  const asked = useRef(-1);
  useEffect(() => {
    if (secondsLeft !== 0 || asked.current === game.pick_no) return;
    asked.current = game.pick_no;
    call('auto_pick', { p_game_id: game.id }, true);
  }, [secondsLeft, call, game.id, game.pick_no]);

  // A bot on the clock picks after a short beat. Every open draft room asks; the
  // server ignores repeats for the same pick number. `call` is a new function on
  // every GameRoom render, so it is read from a ref: depending on it would cancel
  // the timer whenever the room reloads (and it reloads after every pick).
  const callRef = useRef(call);
  useEffect(() => { callRef.current = call; });
  const botOnClock = !!onClock?.is_bot && !countingDown;
  useEffect(() => {
    if (!botOnClock) return;
    const t = setTimeout(() => callRef.current('bot_pick', { p_game_id: game.id, p_pick_no: game.pick_no }, true), 900 + Math.random() * 600);
    return () => clearTimeout(t);
  }, [botOnClock, game.id, game.pick_no]);

  // A tab in the background still tells you when it's your pick.
  useEffect(() => {
    if (!myTurn) return;
    const before = document.title;
    document.title = `Your pick · ${before}`;
    return () => { document.title = before; };
  }, [myTurn]);

  const needle = q.trim().toLowerCase();
  // Picked players stay in the list, shaded, with the club that took them.
  const pickedBy = useMemo(() => {
    const clubById = new Map(clubs.map((c) => [c.id, c]));
    return new Map(picks.map((p) => [p.footballer_id, clubById.get(p.club_id)]));
  }, [picks, clubs]);
  const ctx = { needle, taken, canAfford };
  const matching = applyFilters(pool, filters, ctx);
  const rows = matching.slice(0, 100);
  const nFilters = activeCount(filters);
  const role = filters.role ? DUTY_BY_KEY.get(filters.role) : undefined;
  const sel = (selId && !taken.has(selId) ? byId.get(selId) : undefined) ?? rows.find((f) => !taken.has(f.id) && !(noInjured && isInjured(f)));

  // A pick that leaves too little for the rest of your eleven says so before you make it.
  const warnFor = (f: Footballer, pool: Footballer[] = []) => myClub && canAfford(f)
    ? spendWarning(f.price_m, myClub.budget_left_m, myPicks.length, game.squad_size, game.budget_m, pool) : null;
  const selWarning = sel ? warnFor(sel, available) : null;
  const pace = myClub ? perStarter(myClub.budget_left_m, myPicks.length, game.squad_size) : null;
  // someone else may take him while the question is open, or the clock may run out
  const asking = confirmSpend && myTurn && !taken.has(confirmSpend.id) ? confirmSpend : null;
  const askingWarning = asking ? warnFor(asking, available) : null;

  const sortBy = (sort: SortKey) => setFilters((cur) => ({ ...cur, sort, asc: cur.sort === sort ? !cur.asc : false }));

  async function pick(f: Footballer) {
    setConfirmSpend(null);
    setBusy(true);
    const done = await call('make_pick', { p_game_id: game.id, p_footballer_id: f.id });
    setBusy(false);
    // the next search looks at everyone again; only the sorting stays
    if (done) { setQ(''); setFilters(clearFilters); }
  }

  // Random pick: one of the best players you can afford for a place you still need, from the current filters when they leave someone.
  const mySquad = myPicks.map((p) => byId.get(p.footballer_id)).filter(Boolean) as Footballer[];
  async function pickRandom() {
    setConfirmRandom(false);
    const ok = (f: Footballer) => !taken.has(f.id) && canAfford(f);
    const filtered = matching.filter(ok);
    const f = myClub && randomPick(filtered.length ? filtered : available.filter(ok), mySquad, myClub.formation, game.squad_size, myClub.budget_left_m);
    if (f) { setSelId(f.id); await pick(f); }
  }

  const upcoming = Array.from({ length: Math.min(12, total - game.pick_no) }, (_, i) => game.pick_no + i);
  const counts = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  for (const p of myPicks) {
    const f = byId.get(p.footballer_id);
    if (f) counts[lineOf(f.roles[0])]++;
  }
  const spent = myClub ? game.budget_m - myClub.budget_left_m : 0;

  return (
    <>
      <div style={{ background: 'var(--ground-2)', borderBottom: '2px solid var(--ink)', overflowX: 'auto' }}>
        <ol aria-label="Pick order" style={{ display: 'flex', gap: 8, listStyle: 'none', margin: 0, padding: '12px 24px' }}>
          {upcoming.map((p) => {
            const c = byPos.get(snake(p, n));
            const now = p === game.pick_no;
            return (
              <li key={p} style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 4, flexShrink: 0,
                background: now ? 'var(--red)' : c?.owner_id === userId ? 'var(--card)' : 'transparent',
                color: now ? 'var(--on-red)' : 'var(--ink)',
              }}>
                <span className="mono" style={{ fontSize: 11, opacity: 0.8 }}>{p + 1}</span>
                {c && <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={18} />}
                <span className="px" style={{ fontSize: 15 }}>{c?.short_code}</span>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="page" style={{ paddingTop: 24 }}>
        <div className="grid-main">
          <div className="stack" style={{ gap: 16 }}>
            <div className="row" style={{ gap: 16 }}>
              <h1 className="title" style={{ fontSize: 36 }}>Round {Math.floor(game.pick_no / n) + 1}</h1>
              <span className="lbl">Pick {game.pick_no + 1} of {total}</span>
              <div className="seg" role="group" aria-label="View" style={{ marginLeft: 'auto', boxShadow: '3px 3px 0 var(--ink)' }}>
                <button aria-pressed={view === 'board'} onClick={() => setView('board')} style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="list" /> Board</button>
                <button aria-pressed={view === 'players'} onClick={() => setView('players')} style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Icon name="user" /> Players</button>
              </div>
            </div>
            {view === 'board' && myTurn && (
              <section className="panel shadow" aria-label="Your pick" aria-live="assertive" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>
                <div className="row" style={{ padding: '14px 18px', gap: 14 }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div className="px" style={{ fontSize: 26, lineHeight: 1.1 }}>You&apos;re on the clock</div>
                    <div style={{ fontSize: 14, marginTop: 2 }}>
                      {secondsLeft ?? '–'}s left · £{myClub?.budget_left_m ?? 0}M to spend · if the clock runs out we pick for you
                    </div>
                  </div>
                  <button className="btn dark" disabled={busy} onClick={() => setConfirmRandom(true)}><Icon name="dice" /> Random pick</button>
                  <button className="btn" autoFocus onClick={() => setView('players')}><Icon name="plus" /> Pick a player</button>
                </div>
              </section>
            )}
            {view === 'board' && <LiveBoard game={game} clubs={clubs} picks={picks} byId={byId} managers={managers} onClockId={onClock?.id} myClubId={myClub?.id} />}
            {view === 'players' && <>
            <LiveStrip picks={picks} byId={byId} clubs={clubs} onOpen={() => setView('board')} />
            <div className="row">
              <button className="btn" onClick={() => setFilterOpen(true)} style={nFilters ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                <Icon name="filter" /> Filter{nFilters ? ` · ${nFilters}` : ''}
              </button>
              <label className="input" style={{ flex: 1, minWidth: 200 }}>
                <Icon name="search" />
                <span className="sr-only">Search players</span>
                <input placeholder="Player, club or nation" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              <button className="btn" aria-pressed={filters.fits} onClick={() => setFilters({ ...filters, fits: !filters.fits })} style={filters.fits ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                <Icon name={filters.fits ? 'check' : 'bolt'} /> Fits budget
              </button>
              {nFilters > 0 && (
                <button className="btn ghost" onClick={() => setFilters({ ...clearFilters(filters), fits: filters.fits })}><Icon name="x" size={12} /> Clear</button>
              )}
            </div>

            <div className="panel" style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 230px)', minHeight: 420 }}>
              <table className="t sticky">
                <thead>
                  <tr>
                    <th>Player</th><th>Pos</th>
                    <SortTh k="ovr" label="OVR" title="Sort by rating" filters={filters} onSort={sortBy} />
                    {role && <SortTh k="fit" label={`${role.short} fit`} title={`Sort by fit as ${role.name}`} filters={filters} onSort={sortBy} />}
                    <SortTh k="form" label="Form" title="Sort by live form this season, -3 to +3" filters={filters} onSort={sortBy} />
                    <SortTh k="price" label="Price" title="Sort by price" filters={filters} onSort={sortBy} />
                    <th aria-label="Pick" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((f) => {
                    const afford = canAfford(f);
                    const pricey = myTurn && !!warnFor(f);
                    const by = taken.has(f.id) ? pickedBy.get(f.id) : undefined;
                    if (taken.has(f.id)) return (
                      <tr key={f.id} aria-label={`${f.name}, picked by ${by?.name ?? 'another club'}`} style={{ background: 'var(--ground-2)' }}>
                        <td>
                          <div className="row" style={{ flexWrap: 'nowrap', gap: 10, opacity: 0.45, filter: 'grayscale(1)' }}>
                            <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={32} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700, textDecoration: 'line-through' }}>{f.name}</div>
                              <div className="muted" style={{ fontSize: 12 }}>{f.club ?? 'Free agent'} · {f.nation}</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ opacity: 0.45 }}><PosTag role={f.roles[0]} /> <span className="mono muted" style={{ fontSize: 11 }}>{f.roles[0]}</span></td>
                        <td className="num" style={{ opacity: 0.45 }}>{f.overall}</td>
                        {role && <td className="num" style={{ opacity: 0.45 }}><Fit f={f} role={role.key} /></td>}
                        <td className="num" style={{ opacity: 0.45 }}><FormBadge form={f.form} /></td>
                        <td className="num" style={{ opacity: 0.45 }}>£{f.price_m}M</td>
                        <td style={{ width: 90 }}>
                          {by && (
                            <span className="row" title={`Picked by ${by.name}`} style={{ gap: 6, flexWrap: 'nowrap', justifyContent: 'center', border: '2px solid var(--ink)', borderRadius: 4, padding: '5px 8px', background: 'var(--card)' }}>
                              <Crest primary={by.primary_color} secondary={by.secondary_color} look={by.club_look} size={14} />
                              <span className="px" style={{ fontSize: 14 }}>{by.short_code}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                    return (
                      <tr key={f.id} onClick={() => setSelId(f.id)} style={{ cursor: 'pointer', background: sel?.id === f.id ? 'var(--ground-2)' : undefined }}>
                        <td>
                          <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
                            <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={32} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 700 }}>
                                {f.name}
                                {f.season_stats?.out && <span className="tag" title={f.season_stats.out.reason} style={{ marginLeft: 6, background: 'var(--red)', color: 'var(--on-red)' }}>{f.season_stats.out.type === 'Missing Fixture' ? 'Out' : 'Doubt'}</span>}
                              </div>
                              <div className="muted" style={{ fontSize: 12 }}>{f.club ?? 'Free agent'} · {f.nation}</div>
                            </div>
                          </div>
                        </td>
                        <td><PosTag role={f.roles[0]} /> <span className="mono muted" style={{ fontSize: 11 }}>{f.roles[0]}</span></td>
                        <td className="num">{f.overall}</td>
                        {role && <td className="num"><Fit f={f} role={role.key} /></td>}
                        <td className="num"><FormBadge form={f.form} /></td>
                        <td className="num" title={pricey ? 'Leaves little for the rest of your eleven' : undefined} style={{ color: afford || !myTurn || (noInjured && isInjured(f)) ? undefined : 'var(--red)', whiteSpace: 'nowrap' }}>
                          {pricey && <span style={{ display: 'inline-block', marginRight: 5 }}><Icon name="warn" size={12} color="#8a5a00" label="Leaves little for the rest of your eleven" /></span>}£{f.price_m}M
                        </td>
                        <td style={{ width: 90 }}>
                          {noInjured && isInjured(f) ? <span className="muted" style={{ fontSize: 13, fontWeight: 700 }}>Injured</span> : myTurn && (
                            <button className="btn primary small" disabled={!afford || busy} onClick={(e) => { e.stopPropagation(); if (pricey) { setSelId(f.id); setConfirmSpend(f); } else pick(f); }}>
                              <Icon name="plus" size={12} /> Pick
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!rows.length && <tr><td colSpan={role ? 7 : 6}><div className="empty">No players match</div></td></tr>}
                </tbody>
              </table>
            </div>
            </>}
          </div>

          <aside className="stack" style={{ gap: 20, position: 'sticky', top: 16 }}>

            {sel && view === 'players' && (
              <section className="panel shadow" aria-label="Selected player">
                <div className="row" style={{ padding: 18, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                  <PlayerFace id={sel.id} name={sel.name} role={sel.roles[0]} portrait={portraitUrl(sel.id)} size={104} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="px" style={{ fontSize: 22, lineHeight: 1.1 }}>{sel.name}</div>
                    <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{sel.club ?? 'Free agent'} · {sel.nation}</div>
                    {sel.season_stats && (
                      <div className="mono muted" style={{ fontSize: 12, marginTop: 4 }}>
                        This season: {sel.season_stats.apps} apps{sel.season_stats.rating ? ` · ${sel.season_stats.rating.toFixed(2)} avg rating` : ''} · {sel.season_stats.goals}G {sel.season_stats.assists}A
                        {!!sel.season_stats.recent?.length && <> · last {sel.season_stats.recent.length}: {sel.season_stats.recent.map((r) => r.toFixed(1)).join(' ')}</>}
                      </div>
                    )}
                    {sel.season_stats?.out && (
                      <div className="err" style={{ fontSize: 12, marginTop: 4 }}>
                        {sel.season_stats.out.type === 'Missing Fixture' ? 'Out' : 'Doubtful'}: {sel.season_stats.out.reason}
                      </div>
                    )}
                    <div className="row" style={{ marginTop: 8, gap: 6 }}>
                      {sel.roles.map((r) => <span key={r} className="tag line">{r}</span>)}
                    </div>
                  </div>
                </div>
                <div className="row" style={{ borderTop: '2px solid var(--ink)', gap: 0, flexWrap: 'nowrap' }}>
                  <div style={{ flex: 1, padding: '10px 18px', borderRight: '2px solid var(--ink)' }}>
                    <div className="lbl">OVR</div><div className="px" style={{ fontSize: 26 }}>{sel.overall}</div>
                  </div>
                  <div style={{ flex: 1, padding: '10px 18px', borderRight: '2px solid var(--ink)' }}>
                    <div className="lbl">Form</div><div className="px" style={{ fontSize: 26 }}><FormBadge form={sel.form} /></div>
                  </div>
                  <div style={{ flex: 1, padding: '10px 18px' }}>
                    <div className="lbl">Price</div><div className="px" style={{ fontSize: 26 }}>£{sel.price_m}M</div>
                  </div>
                </div>
                {selWarning && <SpendNote w={selWarning} />}
                {myTurn && !(noInjured && isInjured(sel)) && (
                  <div style={{ padding: 14, borderTop: '2px solid var(--ink)' }}>
                    <button className="btn primary full" disabled={!canAfford(sel) || busy} onClick={() => pick(sel)}>
                      <Icon name="plus" /> {canAfford(sel) ? `Draft ${sel.short_name}` : 'Over budget'}
                    </button>
                  </div>
                )}
              </section>
            )}

            {view === 'players' && myTurn && (
              <button className="btn dark full" disabled={busy} onClick={() => setConfirmRandom(true)}>
                <Icon name="dice" /> Random pick
              </button>
            )}

            {myClub && (
              <section className="panel" aria-label="Your club">
                <div className="panel-head">
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <Crest primary={myClub.primary_color} secondary={myClub.secondary_color} look={myClub.club_look} size={22} />
                    <span style={{ fontWeight: 700 }}>{myClub.name}</span>
                  </div>
                  <span className="mono" style={{ fontSize: 12 }}>{myPicks.length}/{game.squad_size}</span>
                </div>
                <div className="pad stack" style={{ gap: 14 }}>
                  <div>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="lbl">Budget left</span>
                      <span className="px" style={{ fontSize: 20 }}>£{myClub.budget_left_m}M</span>
                    </div>
                    <div className="bar" style={{ marginTop: 6 }}><span style={{ width: `${(100 * spent) / game.budget_m}%`, background: 'var(--red)' }} /></div>
                    {pace && (
                      <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
                        About £{money(pace.each)}M each for {pace.starters} more starter{pace.starters === 1 ? '' : 's'}
                      </div>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    {(['GK', 'DEF', 'MID', 'FWD'] as const).map((l) => (
                      <button key={l} type="button" className="pos-count" aria-label={`${counts[l]} ${l}. Show ${l} players`} aria-pressed={view === 'players' && filters.lines.join() === l}
                        onClick={() => {
                          const off = view === 'players' && filters.lines.join() === l;
                          setFilters({ ...filters, lines: off ? [] : [l], positions: [], role: null });
                          setView('players');
                        }}>
                        <span className={`tag ${l}`}>{l}</span>
                        <span className="px" style={{ fontSize: 20 }}>{counts[l]}</span>
                      </button>
                    ))}
                  </div>
                </div>
                {myPicks.length > 0 && (
                  <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '2px solid var(--ink)', maxHeight: 260, overflowY: 'auto' }}>
                    {[...myPicks].reverse().map((p) => {
                      const f = byId.get(p.footballer_id);
                      return (
                        <li key={p.id} className="row" style={{ padding: '8px 18px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 10 }}>
                          {f && <PosTag role={f.roles[0]} />}
                          <span style={{ flex: 1, fontWeight: 600 }}>{f?.name ?? p.footballer_id}</span>
                          {p.auto && <Icon name="bot" size={12} label="Auto pick" />}
                          <span className="mono" style={{ fontSize: 12 }}>£{p.price_m}M</span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            )}
          </aside>
        </div>
      </div>
      {countingDown && introOpen && (
        <StartCountdown secs={startsIn ?? 0} game={game} clubs={clubs} byPos={byPos} managers={managers} userId={userId} onClose={() => setIntroOpen(false)} />
      )}
      {filterOpen && (
        <FilterModal pool={pool} value={filters} onApply={setFilters} onClose={() => setFilterOpen(false)}
          count={(f) => applyFilters(pool, f, ctx).length} />
      )}
      {asking && askingWarning && (
        <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setConfirmSpend(null); }}>
          <div className="modal" role="alertdialog" aria-modal="true" aria-label="Big spend" style={{ ['--modal-w' as string]: '440px' }}>
            <div className="sheet-head"><span className="px" style={{ fontSize: 24 }}>£{asking.price_m}M on {asking.short_name}?</span></div>
            <SpendNote w={askingWarning} />
            <div className="row" style={{ justifyContent: 'space-between', padding: '14px 24px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
              <button className="btn" autoFocus onClick={() => setConfirmSpend(null)}><Icon name="back" size={12} /> Keep looking</button>
              <button className="btn primary" disabled={busy} onClick={() => pick(asking)}><Icon name="plus" size={12} /> Draft {asking.short_name}</button>
            </div>
          </div>
        </div>
      )}
      {confirmRandom && (
        <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setConfirmRandom(false); }}>
          <div className="modal" role="alertdialog" aria-modal="true" aria-label="Random pick" style={{ ['--modal-w' as string]: '440px' }}>
            <div className="sheet-head"><span className="px" style={{ fontSize: 24 }}>Random pick?</span></div>
            <div className="stack" style={{ gap: 8, padding: 24 }}>
              <div style={{ fontWeight: 700 }}>
                {matching.some((f) => !taken.has(f.id) && canAfford(f)) && nFilters + (q.trim() ? 1 : 0) > 0 ? 'From the players your filters show' : 'From every player you can afford'}
              </div>
              <div style={{ fontSize: 14 }}>One of the best for a place your team still needs, at a fair price.</div>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', padding: '14px 24px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
              <button className="btn" autoFocus onClick={() => setConfirmRandom(false)}><Icon name="x" size={12} /> Cancel</button>
              <button className="btn primary" onClick={pickRandom}><Icon name="dice" /> Pick for me</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Millions, one decimal only when it's small. */
const money = (v: number) => (v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v)));

/** What a big pick leaves for the rest of the eleven. */
function SpendNote({ w }: { w: SpendWarning }) {
  return (
    <div role="status" className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start', gap: 10, padding: '12px 18px', borderTop: '2px solid var(--ink)', background: 'var(--gold)', color: 'var(--ink)', fontSize: 14 }}>
      <span style={{ marginTop: 3 }}><Icon name="warn" size={14} /></span>
      <span>
        <b>Leaves £{w.left}M.</b> That&apos;s about £{money(w.each)}M each for {w.starters} more starter{w.starters === 1 ? '' : 's'}
        {w.rating ? `, which usually buys a ${w.rating}` : ''}.
      </span>
    </div>
  );
}

/** A column header that sorts the list: highest first, press again for lowest first. */
function SortTh({ k, label, title, filters, onSort }: { k: SortKey; label: string; title: string; filters: Filters; onSort: (k: SortKey) => void }) {
  const on = filters.sort === k;
  return (
    <th className="num sort-th" aria-sort={on ? (filters.asc ? 'ascending' : 'descending') : undefined}>
      <button type="button" title={title} onClick={() => onSort(k)}>
        {label}
        <span aria-hidden="true" style={{ display: 'inline-flex', opacity: on ? 1 : 0.4, transform: on && filters.asc ? 'scaleY(-1)' : undefined }}><Icon name="down" size={9} /></span>
      </button>
    </th>
  );
}

/** "Draft starts in": the countdown before the first pick, with the pick order and how the snake works. */
function StartCountdown({ secs, game, clubs, byPos, managers, userId, onClose }: {
  secs: number; game: Game; clubs: Club[]; byPos: Map<number | null, Club>; managers: Map<string, Manager>; userId: string; onClose: () => void;
}) {
  const n = clubs.length;
  const first = Array.from({ length: n }, (_, i) => byPos.get(i)).filter(Boolean) as Club[];
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Draft starts soon" style={{ ['--modal-w' as string]: '480px' }}>
        <div className="sheet-head" style={{ justifyContent: 'space-between' }}>
          <span className="px" style={{ fontSize: 24 }}>Draft starts in</span>
          <span className="px" aria-live="polite" style={{ fontSize: 44, lineHeight: 1, color: 'var(--red)' }}>{secs}</span>
        </div>
        <div className="stack" style={{ gap: 14, padding: 24 }}>
          <ol aria-label="Round 1 pick order" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {first.map((c, i) => (
              <li key={c.id} className="row" style={{ gap: 10, flexWrap: 'nowrap', border: '2px solid var(--ink)', borderRadius: 4, padding: '6px 10px', background: c.owner_id === userId ? 'var(--card)' : 'var(--ground)' }}>
                <span className="mono" style={{ width: 16, fontSize: 12, textAlign: 'right' }}>{i + 1}</span>
                <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={18} />
                <span style={{ flex: 1, fontWeight: 700 }}>{c.name}</span>
                <span className="muted" style={{ fontSize: 13 }}>{managers.get(c.id)?.name}{c.owner_id === userId ? ' (you)' : ''}</span>
              </li>
            ))}
          </ol>
          <div style={{ fontSize: 14 }}>
            <b>Snake order:</b> the order flips every round, so whoever picks last in round 1 picks first in round 2.
            {' '}You get {game.pick_seconds}s a pick, then we pick for you.
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', padding: '14px 24px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
          <button className="btn" autoFocus onClick={onClose}><Icon name="check" size={12} /> Got it</button>
        </div>
      </div>
    </div>
  );
}

type ById = Map<string, Footballer>;
function Fit({ f, role }: { f: Footballer; role: string }) {
  const v = roleFit(f, role);
  if (v == null) return <span className="muted">-</span>;
  return <span className="mono" style={{ fontWeight: 700, color: v >= 15 ? 'var(--pitch)' : v < 10 ? 'var(--ink-2)' : undefined }}>{v.toFixed(1)}</span>;
}

const recentFirst = (picks: Pick[]) => [...picks].sort((a, b) => b.pick_no - a.pick_no);

/** Live board: the latest pick in the spotlight, then every club's squad as rows. */
function LiveBoard({ game, clubs, picks, byId, managers, onClockId, myClubId }: {
  game: Game; clubs: Club[]; picks: Pick[]; byId: ById; managers: Map<string, Manager>; onClockId?: string; myClubId?: string;
}) {
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const order = [...clubs].sort((a, b) => (a.draft_position ?? 0) - (b.draft_position ?? 0));
  const sorted = recentFirst(picks);
  const last = sorted[0];
  const lastF = last && byId.get(last.footballer_id);
  const lastClub = last && clubById.get(last.club_id);
  return (
    <>
      {last && lastF && lastClub ? (
        <section className="panel shadow" aria-label="Latest pick" aria-live="polite" style={{ display: 'flex', flexWrap: 'wrap', overflow: 'hidden' }}>
          <div key={last.id} className="pick-in" style={{ padding: 16, background: 'var(--red)', borderRight: '2px solid var(--ink)', display: 'flex', alignItems: 'center' }}>
            <PlayerFace id={lastF.id} name={lastF.name} role={lastF.roles[0]} portrait={portraitUrl(lastF.id)} size={104} />
          </div>
          <div style={{ flex: '2 1 260px', minWidth: 0, padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row" style={{ gap: 10 }}>
              <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>Pick {last.pick_no + 1}</span>
              {last.auto && <span className="tag line">Auto pick</span>}
            </div>
            <div className="px" style={{ fontSize: 30, lineHeight: 1.05 }}>{lastF.name}</div>
            <div className="muted" style={{ fontSize: 14 }}>{lastF.club ?? 'Free agent'} · {lastF.nation}</div>
            <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
              <Figurine look={managers.get(lastClub.id)?.look} size={48} label={managers.get(lastClub.id)?.name} />
              <div>
                <div style={{ fontWeight: 700 }}>{lastClub.name}</div>
                <div className="muted" style={{ fontSize: 13 }}>{managers.get(lastClub.id)?.name}</div>
              </div>
            </div>
            <div className="row" style={{ gap: 0, flexWrap: 'nowrap', border: '2px solid var(--ink)', borderRadius: 4, marginTop: 'auto' }}>
              <div style={{ flex: 1, padding: '6px 12px', borderRight: '2px solid var(--ink)' }}><div className="lbl">OVR</div><div className="px" style={{ fontSize: 22 }}>{lastF.overall ?? '–'}</div></div>
              <div style={{ flex: 1, padding: '6px 12px', borderRight: '2px solid var(--ink)' }}><div className="lbl">Form</div><div className="px" style={{ fontSize: 22 }}><FormBadge form={lastF.form} /></div></div>
              <div style={{ flex: 1, padding: '6px 12px' }}><div className="lbl">Price</div><div className="px" style={{ fontSize: 22 }}>£{last.price_m}M</div></div>
            </div>
          </div>
          {sorted.length > 1 && (
            <ol aria-label="Earlier picks" style={{ flex: '1 1 240px', listStyle: 'none', margin: 0, padding: 0, borderLeft: '2px solid var(--ink)' }}>
              <li className="lbl" style={{ padding: '10px 14px', background: 'var(--ink)', color: 'var(--ground)' }}>Earlier</li>
              {sorted.slice(1, 5).map((p) => <PickRow key={p.id} p={p} f={byId.get(p.footballer_id)} club={clubById.get(p.club_id)} />)}
            </ol>
          )}
        </section>
      ) : (
        <div className="empty">No picks yet</div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 400px), 1fr))', gap: 16, alignItems: 'start' }}>
        {order.map((c) => {
          const mine = recentFirst(picks.filter((p) => p.club_id === c.id));
          const picking = c.id === onClockId;
          const m = managers.get(c.id);
          return (
            <section key={c.id} className="panel" aria-label={c.name} style={{ overflow: 'hidden', boxShadow: picking ? '4px 4px 0 var(--red)' : undefined }}>
              <div className="row" style={{ flexWrap: 'nowrap', gap: 10, padding: '10px 14px', borderBottom: '2px solid var(--ink)', background: picking ? 'var(--ink)' : undefined, color: picking ? 'var(--ground)' : undefined }}>
                <Figurine look={m?.look} size={48} label={m?.name} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                    <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} />
                    <span style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
                    {picking && <span className="tag GK">Picking</span>}
                    {!picking && c.id === myClubId && <span className="tag">You</span>}
                  </div>
                  <div style={{ fontSize: 13, opacity: 0.8 }}>{m?.name} · <span className="mono">{mine.length}/{game.squad_size}</span></div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="lbl" style={{ color: picking ? 'var(--muted)' : undefined }}>Left</div>
                  <div className="px" style={{ fontSize: 20 }}>£{c.budget_left_m}M</div>
                </div>
              </div>
              {mine.length ? (
                <table className="t" style={{ fontSize: 14 }}>
                  <thead><tr><th>Player</th><th>Pos</th><th className="num">OVR</th><th className="num">Price</th></tr></thead>
                  <tbody>
                    {mine.map((p) => {
                      const f = byId.get(p.footballer_id);
                      return (
                        <tr key={p.id} style={{ background: p.id === last?.id ? '#f3d9c4' : undefined }}>
                          <td style={{ padding: '6px 8px 6px 12px', maxWidth: 0, width: '100%' }}>
                            <div className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                              {f && <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={28} />}
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {f?.name ?? p.footballer_id}
                                  {p.auto && <span style={{ display: 'inline-block', marginLeft: 6, verticalAlign: 'middle' }}><Icon name="bot" size={11} label="Auto pick" /></span>}
                                </div>
                                <div className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f?.club ?? 'Free agent'}</div>
                              </div>
                            </div>
                          </td>
                          <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{f && <><PosTag role={f.roles[0]} /> <span className="mono muted hide-sm" style={{ fontSize: 11 }}>{f.roles[0]}</span></>}</td>
                          <td className="num" style={{ padding: '6px 8px', fontSize: 16 }}>{f?.overall ?? '–'}</td>
                          <td className="num" style={{ padding: '6px 12px 6px 8px', fontSize: 16, whiteSpace: 'nowrap' }}>£{p.price_m}M</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="muted" style={{ padding: 14, fontSize: 13 }}>No picks yet</div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

function PickRow({ p, f, club }: { p: Pick; f?: Footballer; club?: Club }) {
  return (
    <li className="row" style={{ flexWrap: 'nowrap', gap: 10, padding: '8px 14px', borderBottom: '2px solid var(--ground-2)' }}>
      <span className="mono muted" style={{ fontSize: 11, width: 20 }}>{p.pick_no + 1}</span>
      {f && <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={28} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f?.short_name ?? p.footballer_id}</div>
        {club && <div className="row muted" style={{ gap: 6, fontSize: 12, flexWrap: 'nowrap' }}><Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={11} />{club.short_code}</div>}
      </div>
      <span className="px" style={{ fontSize: 16 }}>£{p.price_m}M</span>
    </li>
  );
}

/** Players view: the last few picks, so the draft stays visible while browsing. */
function LiveStrip({ picks, byId, clubs, onOpen }: { picks: Pick[]; byId: ById; clubs: Club[]; onOpen: () => void }) {
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const recent = recentFirst(picks).slice(0, 5);
  return (
    <section aria-label="Live picks" className="panel" style={{ display: 'flex', alignItems: 'stretch', overflow: 'hidden' }}>
      <div className="lbl" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', background: 'var(--ink)', color: 'var(--ground)' }}>
        <span aria-hidden="true" style={{ width: 8, height: 8, background: 'var(--red-l)' }} />Live
      </div>
      <div style={{ display: 'flex', flex: 1, minWidth: 0, overflowX: 'auto' }}>
        {recent.map((p, i) => {
          const f = byId.get(p.footballer_id);
          const c = clubById.get(p.club_id);
          return (
            <div key={p.id} className={i === 0 ? 'pick-in' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRight: '2px solid var(--ground-2)', background: i === 0 ? '#f3d9c4' : undefined, flexShrink: 0 }}>
              {f && <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={28} />}
              <div>
                <div style={{ fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{f?.short_name ?? p.footballer_id}</div>
                {c && <div className="row muted" style={{ gap: 5, fontSize: 11, flexWrap: 'nowrap' }}><Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={10} />{c.short_code} · #{p.pick_no + 1}</div>}
              </div>
            </div>
          );
        })}
        {!recent.length && <div className="muted" style={{ padding: '10px 14px', fontSize: 13 }}>No picks yet</div>}
      </div>
      <button className="btn ghost small" onClick={onOpen} style={{ borderLeft: '2px solid var(--ink)', borderRadius: 0, background: 'var(--ground-2)' }}>
        Board <Icon name="arrow" size={12} />
      </button>
    </section>
  );
}

/** After the draft: every pick in order, round by round. */
export function DraftBoard({ clubs, picks, pool }: Props) {
  const byId = useMemo(() => new Map(pool.map((f) => [f.id, f])), [pool]);
  const order = [...clubs].sort((a, b) => (a.draft_position ?? 0) - (b.draft_position ?? 0));
  const n = clubs.length || 1;
  const rounds = Math.ceil(picks.length / n);
  const at = new Map(picks.map((p) => [p.pick_no, p]));
  return (
    <div className="page">
      <h1 className="title" style={{ marginBottom: 20 }}>Draft board</h1>
      <div className="panel" style={{ overflowX: 'auto' }}>
        <table className="t" style={{ minWidth: 180 * n }}>
          <thead>
            <tr>
              <th style={{ width: 48 }}>Rd</th>
              {order.map((c) => (
                <th key={c.id}><span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} />{c.short_code}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rounds }, (_, r) => (
              <tr key={r}>
                <td className="mono">{r + 1}</td>
                {order.map((c) => {
                  const p = at.get(r * n + (r % 2 === 0 ? c.draft_position ?? 0 : n - 1 - (c.draft_position ?? 0)));
                  const f = p && byId.get(p.footballer_id);
                  return (
                    <td key={c.id}>
                      {p && (
                        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                          {f && <PosTag role={f.roles[0]} />}
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{f?.short_name ?? p.footballer_id}</span>
                          <span className="mono muted" style={{ fontSize: 11, marginLeft: 'auto' }}>£{p.price_m}M</span>
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Live form, -3..+3: green when hot, red when cold, dash before any data. */
function FormBadge({ form }: { form: number | string }) {
  const v = Number(form);
  if (!v) return <span className="muted">–</span>;
  return <span style={{ color: v > 0 ? 'var(--pitch-2)' : 'var(--red)', fontWeight: 700 }}>{v > 0 ? '+' : ''}{v.toFixed(1)}</span>;
}
