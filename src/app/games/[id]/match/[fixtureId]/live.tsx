'use client';
// Pieces of the live match page: the shared clock, who is watching, the
// pre-match ready-up, the half-time team talk and the two line-ups.
import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SpatialMatch } from '@/lib/engine/spatial';
import { SPATIAL } from '@/lib/engine/spatial';
import { FORMATIONS } from '@/lib/engine/formations';
import { TACTIC_OPTIONS } from '@/lib/engine-server/sheet';
import type { Pacing, Speed } from '@/lib/engine/pacing';
import { availableSubs, currentXI, HALFTIME_LIMIT, liveRatings, type HalftimeChange, type LiveRow } from '@/lib/engine-server/live';
import type { MatchEvent } from '@/lib/engine/types';
import { Crest, Icon } from '@/components/ui';
import type { Club } from '../../types';

// ---------------------------------------------------------------- clock

/** Offset (ms) to add to Date.now() to get the server's clock. */
export function useServerOffset() {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let best = Infinity;
    (async () => {
      for (let i = 0; i < 3; i++) {
        const t0 = Date.now();
        const r = await fetch('/api/now', { cache: 'no-store' }).then((x) => x.json()).catch(() => null);
        const t1 = Date.now();
        if (r?.now && t1 - t0 < best) { best = t1 - t0; setOffset(r.now - (t0 + t1) / 2); }
      }
    })();
  }, []);
  return offset;
}

/** Real seconds from kick-off to each frame, per speed, so match time and real time convert both ways. */
export function makeTimeline(frames: Float32Array[], pacing: Pacing) {
  const cache = new Map<Speed, Float64Array>();
  const cum = (s: Speed) => {
    let c = cache.get(s);
    if (!c) {
      c = new Float64Array(frames.length);
      for (let i = 1; i < frames.length; i++) c[i] = c[i - 1] + (frames[i][0] - frames[i - 1][0]) / pacing.rate(i - 1, s);
      cache.set(s, c);
    }
    return c;
  };
  const idxByVt = (vt: number) => {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid][0] <= vt) lo = mid; else hi = mid - 1; }
    return lo;
  };
  return {
    realOf(vt: number, s: Speed) { const i = idxByVt(vt); return cum(s)[i] + (vt - frames[i][0]) / pacing.rate(i, s); },
    vtOf(real: number, s: Speed) {
      const c = cum(s);
      let lo = 0, hi = c.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (c[mid] <= real) lo = mid; else hi = mid - 1; }
      return Math.min(frames[frames.length - 1][0], frames[lo][0] + (real - c[lo]) * pacing.rate(lo, s));
    },
  };
}

/** The live match time on every screen: anchor + elapsed real time at the agreed speed. */
export function useLiveVt(live: LiveRow | null, timeline: ReturnType<typeof makeTimeline> | null, htT: number, lastT: number, offset: number) {
  const [state, setState] = useState({ vt: 0, countdown: null as number | null });
  useEffect(() => {
    if (!live || !timeline) return;
    let raf = 0;
    const anchorAt = live.anchor_at ? Date.parse(live.anchor_at) : 0;
    const base = timeline.realOf(live.anchor_vt, live.speed);
    const cap = live.phase === 'second_half' || live.phase === 'done' ? lastT : htT;
    const step = () => {
      const now = Date.now() + offset;
      let vt: number;
      if (live.phase === 'halftime') vt = htT;
      else if (live.phase === 'done') vt = lastT;
      else vt = Math.min(cap, timeline.vtOf(base + Math.max(0, now - anchorAt) / 1000, live.speed));
      const countdown = live.phase !== 'halftime' && anchorAt > now ? Math.ceil((anchorAt - now) / 1000) : null;
      setState((p) => (p.vt === vt && p.countdown === countdown ? p : { vt, countdown }));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [live, timeline, htT, lastT, offset]);
  return state;
}

// ---------------------------------------------------------------- presence

export interface Watcher { uid: string; name: string; role: 'home' | 'away' | 'spectator' }

/** Everyone with this match open, shared over a Realtime presence channel. */
export function useWatchers(supabase: SupabaseClient, fixtureId: string, me: Watcher | null) {
  const [list, setList] = useState<Watcher[]>([]);
  const meKey = me ? `${me.uid}|${me.name}|${me.role}` : '';
  useEffect(() => {
    if (!meKey) return;
    const [uid, name, role] = meKey.split('|');
    const ch = supabase.channel(`watch:${fixtureId}`, { config: { presence: { key: uid } } });
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<Watcher>();
      const seen = new Map<string, Watcher>();
      for (const metas of Object.values(state)) for (const w of metas) if (w.uid) seen.set(w.uid, { uid: w.uid, name: w.name, role: w.role });
      setList([...seen.values()].sort((a, b) => (a.role === 'spectator' ? 1 : 0) - (b.role === 'spectator' ? 1 : 0) || a.name.localeCompare(b.name)));
    }).subscribe((status) => {
      if (status === 'SUBSCRIBED') ch.track({ uid, name, role });
    });
    return () => { supabase.removeChannel(ch); };
  }, [supabase, fixtureId, meKey]);
  return list;
}

export function Watchers({ list, clubs }: { list: Watcher[]; clubs: [Club, Club] }) {
  return (
    <section className="panel" aria-label="Watching">
      <div className="panel-head"><span className="lbl">Watching now</span><span className="px" style={{ fontSize: 18 }}>{list.length}</span></div>
      {list.length ? list.map((w) => {
        const c = w.role === 'home' ? clubs[0] : w.role === 'away' ? clubs[1] : null;
        return (
          <div key={w.uid} className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 10 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--pitch)', flexShrink: 0 }} aria-hidden />
            <span style={{ flex: 1, fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
            {c ? <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><Crest primary={c.primary_color} secondary={c.secondary_color} size={14} /><span className="tag">Manager</span></span>
              : <span className="tag line" style={{ color: 'var(--ink)' }}>Spectator</span>}
          </div>
        );
      }) : <div className="pad"><div className="empty">Just you</div></div>}
    </section>
  );
}

// ---------------------------------------------------------------- pre-match

export function Pregame({ clubs, live, mySide, myLineupSet, busy, onReady, onUnready, err }: {
  clubs: [Club, Club]; live: LiveRow | null; mySide: 'home' | 'away' | null; myLineupSet: boolean; busy: boolean;
  onReady: () => void; onUnready: () => void; err: string | null;
}) {
  const ready = (i: 0 | 1) => clubs[i].is_bot || !clubs[i].owner_id || !!(i === 0 ? live?.home_ready : live?.away_ready);
  const meReady = mySide ? ready(mySide === 'home' ? 0 : 1) : false;
  const other = mySide === 'home' ? 1 : 0;
  return (
    <div className="stack" style={{ gap: 20, alignItems: 'center', textAlign: 'center' }}>
      <div className="row" style={{ justifyContent: 'center', gap: 32, flexWrap: 'nowrap' }}>
        {clubs.map((c, i) => (
          <div key={c.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 190, order: i * 2 }}>
            <Crest primary={c.primary_color} secondary={c.secondary_color} size={80} />
            <span className="px" style={{ fontSize: 22 }}>{c.name}</span>
            <span className={ready(i as 0 | 1) ? 'tag' : 'tag line'} style={ready(i as 0 | 1) ? { background: 'var(--pitch)' } : { color: 'var(--ink)' }}>
              {ready(i as 0 | 1) ? (c.is_bot ? 'Bot ready' : 'Ready') : 'Not ready'}
            </span>
          </div>
        ))}
        <span className="px" style={{ fontSize: 40, color: 'var(--red)', order: 1 }}>VS</span>
      </div>
      {mySide ? (
        <>
          {!meReady ? (
            <button className="btn primary large" onClick={onReady} disabled={busy || !myLineupSet}>
              <Icon name="ball" /> {ready(other) ? 'Confirm kick-off' : 'Kick off'}
            </button>
          ) : (
            <div className="stack" style={{ gap: 10, alignItems: 'center' }}>
              <span className="px" style={{ fontSize: 20 }}>Waiting for {clubs[other].name} to confirm</span>
              <button className="btn small" onClick={onUnready} disabled={busy}><Icon name="x" size={12} /> Not ready</button>
            </div>
          )}
          {!myLineupSet && <p className="muted">Set your lineup first (Squad tab), then kick off.</p>}
          <p className="muted" style={{ maxWidth: 460, fontSize: 14 }}>Kick-off needs both managers. When you both confirm, the match starts on every screen at once.</p>
        </>
      ) : <p className="muted">The match starts when both managers kick off. Stay here to watch it live.</p>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- half-time

const MENTALITIES = ['defensive', 'balanced', 'attacking'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const TACTIC_LABEL: Record<string, string> = { pressing: 'Pressing', tempo: 'Tempo', width: 'Width', line: 'Defensive line' };

/** Half-time: both managers can make subs and change shape and plan, then ready up. */
export function Halftime({ ht, live, clubs, mySide, offset, onReady, err, busy }: {
  ht: SpatialMatch | null; live: LiveRow; clubs: [Club, Club]; mySide: 'home' | 'away' | null; offset: number;
  onReady: (change: HalftimeChange | null) => void; err: string | null; busy: boolean;
}) {
  const team = mySide === 'away' ? 1 : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil(HALFTIME_LIMIT - (now + offset - Date.parse(live.phase_at)) / 1000));
  const readyOf = (i: 0 | 1) => clubs[i].is_bot || !clubs[i].owner_id || (i === 0 ? live.ht_home_ready : live.ht_away_ready);
  const meReady = mySide ? readyOf(team) : false;

  const start = useMemo(() => {
    if (!ht) return null;
    const tac = ht.tacticsOf(team);
    return { formation: ht.formationOf(team), xi: currentXI(ht, team), mentality: ht.mentalityOf(team), tactics: { pressing: tac.pressing, tempo: tac.tempo, width: tac.width, line: tac.line } as Record<string, string> };
  }, [ht, team]);
  const [plan, setPlan] = useState<HalftimeChange | null>(null);
  const cur = plan ?? start;
  const bench = useMemo(() => (ht ? availableSubs(ht, team) : []), [ht, team]);
  const subsUsed = ht ? ht.events.filter((e) => e.kind === 'sub' && e.team === team).length : 0;
  const subsLeft = SPATIAL.maxSubs - subsUsed;
  const incoming = cur && start ? cur.xi.filter((id) => !start.xi.includes(id)).length : 0;
  const name = (id: string) => ht?.byId.get(id)?.shortName ?? id;
  const edit = (fn: (c: HalftimeChange) => HalftimeChange) => cur && setPlan(fn({ ...cur, xi: [...cur.xi], tactics: { ...cur.tactics } }));
  const slots = cur ? FORMATIONS[cur.formation] : [];
  const canShape = cur?.xi.length === 11;

  return (
    <section className="panel" aria-label="Half-time" style={{ marginTop: 4 }}>
      <div className="panel-head">
        <span className="lbl">Half-time team talk</span>
        <span className="row" style={{ gap: 12 }}>
          {clubs.map((c, i) => (
            <span key={c.id} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <Crest primary={c.primary_color} secondary={c.secondary_color} size={14} />
              <span className={readyOf(i as 0 | 1) ? 'tag' : 'tag line'} style={readyOf(i as 0 | 1) ? { background: 'var(--pitch)' } : { color: 'var(--ink)' }}>{readyOf(i as 0 | 1) ? 'Ready' : 'Thinking'}</span>
            </span>
          ))}
          <span className="mono" style={{ fontSize: 13 }}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
        </span>
      </div>
      {mySide && !meReady && cur ? (
        <div className="pad stack" style={{ gap: 16 }}>
          <div className="row" style={{ gap: 12 }}>
            <label className="row" style={{ gap: 8 }}>
              <span className="lbl">Formation</span>
              <select value={cur.formation} disabled={!canShape} onChange={(e) => edit((c) => ({ ...c, formation: e.target.value }))}>
                {Object.keys(FORMATIONS).map((f) => <option key={f}>{f}</option>)}
              </select>
            </label>
            <div className="seg" role="group" aria-label="Mentality">
              {MENTALITIES.map((m) => <button key={m} aria-pressed={cur.mentality === m} onClick={() => edit((c) => ({ ...c, mentality: m }))}>{cap(m)}</button>)}
            </div>
          </div>
          <div className="row" style={{ gap: 12 }}>
            {Object.entries(TACTIC_OPTIONS).map(([k, opts]) => (
              <label key={k} className="row" style={{ gap: 6 }}>
                <span className="lbl">{TACTIC_LABEL[k]}</span>
                <select value={cur.tactics[k]} onChange={(e) => edit((c) => ({ ...c, tactics: { ...c.tactics, [k]: e.target.value } }))}>
                  {opts.map((o) => <option key={o} value={o}>{cap(o)}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="lbl">On the pitch · swap in a sub</span>
              <span className="lbl" style={{ color: 'var(--ink)' }}>Subs left {Math.max(0, subsLeft - incoming)} of {SPATIAL.maxSubs}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 6 }}>
              {cur.xi.map((id, i) => {
                const changed = !start!.xi.includes(id);
                return (
                  <div key={i} className="row" style={{ gap: 8, flexWrap: 'nowrap', padding: '4px 8px', border: '2px solid var(--ground-2)', borderRadius: 4, background: changed ? '#f3d9c4' : undefined }}>
                    <span className="tag" style={{ width: 28, textAlign: 'center' }}>{canShape ? slots[i]?.role : ''}</span>
                    <select style={{ flex: 1, minWidth: 0 }} value={id} onChange={(e) => edit((c) => {
                      const nid = e.target.value;
                      const j = c.xi.indexOf(nid);
                      if (j >= 0) c.xi[j] = c.xi[i]; // swap positions with a team-mate
                      c.xi[i] = nid;
                      return c;
                    })}>
                      {cur.xi.map((o) => <option key={o} value={o}>{name(o)}</option>)}
                      {[...bench, ...start!.xi.filter((o) => !cur.xi.includes(o))].filter((o) => !cur.xi.includes(o)).map((o) => (
                        <option key={o} value={o} disabled={!start!.xi.includes(o) && !changed && incoming >= subsLeft}>{start!.xi.includes(o) ? `${name(o)} (back on)` : `Sub: ${name(o)}`}</option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <button className="btn primary" disabled={busy || incoming > subsLeft} onClick={() => onReady(plan)}><Icon name="check" /> Ready for the second half</button>
            {plan && <button className="btn ghost small" onClick={() => setPlan(null)}>Undo changes</button>}
          </div>
        </div>
      ) : (
        <div className="pad stack" style={{ gap: 10 }}>
          <span>{mySide ? 'Ready. Waiting for the other manager.' : 'The managers are making their changes.'}</span>
          {left === 0 && <button className="btn small" disabled={busy} onClick={() => onReady(null)}><Icon name="play" size={12} /> Restart the match</button>}
        </div>
      )}
      {err && <p className="err" style={{ padding: '0 16px 12px' }}>{err}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- line-ups

/** Both XIs and benches with ratings so far, goals, cards and subs. */
export function Lineups({ m, vt, clubs, finalLines }: { m: SpatialMatch; vt: number; clubs: [Club, Club]; finalLines?: { id: string; rating: number | null }[] }) {
  // ratings move every few match seconds, not every frame
  const bucket = Math.floor(vt / 4);
  const ratings = useMemo(() => liveRatings(m, bucket * 4 + 4, finalLines), [m, bucket, finalLines]);
  const seen = m.events.filter((e) => (e.tEnd ?? e.t ?? 0) <= vt);
  const marks = (id: string) => {
    const out: { icon: 'ball' | 'flag' | 'swap'; color?: string; label: string }[] = [];
    for (const e of seen) {
      if (e.kind === 'goal' && e.players[0] === id) out.push({ icon: 'ball', label: 'Goal' });
      if (e.kind === 'yellow' && e.players[0] === id) out.push({ icon: 'flag', color: 'var(--gold)', label: 'Booked' });
      if (e.kind === 'red' && e.players[0] === id) out.push({ icon: 'flag', color: 'var(--red)', label: 'Sent off' });
    }
    return out;
  };
  const subOf = (id: string) => seen.find((e: MatchEvent) => e.kind === 'sub' && (e.players[0] === id || e.subOut === id));
  return (
    <section className="lineups" aria-label="Line-ups">
      {([0, 1] as const).map((t) => {
        const sheet = m.teams[t];
        const c = clubs[t];
        const row = (id: string, benchRow: boolean) => {
          const p = m.byId.get(id)!;
          const r = ratings.get(id);
          const sub = subOf(id);
          const off = sub?.subOut === id;
          const on = sub && !off;
          return (
            <div key={id} className="row" style={{ padding: '6px 14px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 8, opacity: (benchRow && !on) || off ? 0.6 : 1 }}>
              <span className="mono" style={{ width: 22, fontSize: 12 }}>{p.number ?? ''}</span>
              <span className="tag" style={{ width: 28, textAlign: 'center' }}>{p.roles[0]}</span>
              <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.shortName}</span>
              {marks(id).map((k, i) => <Icon key={i} name={k.icon} size={11} color={k.color} label={k.label} />)}
              {sub && <span className="mono" style={{ fontSize: 11, color: off ? 'var(--red)' : 'var(--pitch)' }}>{off ? '▼' : '▲'}{sub.minute}&apos;</span>}
              <span className="px" style={{ width: 34, textAlign: 'right', fontSize: 16, color: (r ?? 0) >= 7.5 ? 'var(--pitch)' : (r ?? 7) < 6 ? 'var(--red)' : 'var(--ink)' }}>{r != null ? r.toFixed(1) : '–'}</span>
            </div>
          );
        };
        return (
          <div key={t} className="panel" style={{ overflow: 'hidden' }}>
            <div className="panel-head">
              <span className="row" style={{ gap: 8 }}><Crest primary={c.primary_color} secondary={c.secondary_color} size={16} /><span className="lbl" style={{ color: 'var(--ink)' }}>{c.name}</span></span>
              <span className="lbl">{m.formationOf(t)} · Rating</span>
            </div>
            {sheet.startingXI.map((id) => row(id, false))}
            <div className="panel-head" style={{ padding: '8px 14px', borderTop: '2px solid var(--ink)' }}><span className="lbl">Bench</span></div>
            {sheet.bench.map((id) => row(id, true))}
          </div>
        );
      })}
    </section>
  );
}
