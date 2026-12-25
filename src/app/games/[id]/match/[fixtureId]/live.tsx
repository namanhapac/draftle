'use client';
// Pieces of the live match page: the shared clock, who is watching, the
// pre-match ready-up, the half-time team talk and the two line-ups.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { roleFit, slotLabel, slotRating } from '@/lib/engine/formations';
import { isPenaltyView, type Cut, type Pacing, type Speed } from '@/lib/engine/pacing';
import { liveRatings, ratingMoment, unpackReplay, type HalftimeSide, type HalftimeState, type MatchView, type ReplayMatch } from '@/lib/engine/match-view';
import { HALFTIME_LIMIT, INJURY_LIMIT, type HalftimeChange, type InjuryHold, type LiveRow } from '@/lib/live-shared';
import type { MatchEvent } from '@/lib/engine/types';
import { PHILOSOPHY_LABEL } from '@/lib/engine/talks';
import { Crest, Icon, PlayerFace } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import { Figurine } from '@/components/Figurine';
import type { Look } from '@/lib/kit';
import type { Club, SquadPlayer } from '../../types';
import { StartsWithout } from '../../StartsIn';
import { PlanChoice } from '../../PlanChoice';
import { LineupEditor, MENTALITIES, type LineupValue } from '../../LineupEditor';

// ---------------------------------------------------------------- replay

/** Most substitutions a side can make (maxSubs in the engine's settings). */
const MAX_SUBS = 5;

/**
 * Downloads a match's replay file (the server simulates the match; this only
 * draws it). key changes when the match changes, e.g. at the second half.
 */
export function useReplay(fixtureId: string, part: 'first' | 'final', key: string) {
  const [state, setState] = useState<{ key: string; m: ReplayMatch | null; failed: boolean } | null>(null);
  useEffect(() => {
    let gone = false;
    const id = `${fixtureId}:${part}:${key}`;
    (async () => {
      for (let attempt = 0; attempt < 3 && !gone; attempt++) {
        try {
          const res = await fetch(`/api/fixtures/${fixtureId}/replay?part=${part}`, { cache: 'no-store' });
          if (res.status === 410 || res.status === 404 || res.status === 401) break;
          if (!res.ok) throw new Error(`replay link ${res.status}`);
          const { url } = await res.json();
          const file = await fetch(url);
          if (!file.ok) throw new Error(`replay file ${file.status}`);
          const m = unpackReplay(new Uint8Array(await file.arrayBuffer()));
          if (!gone) setState({ key: id, m, failed: false });
          return;
        } catch (e) {
          console.error('loading replay', e);
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      if (!gone) setState({ key: id, m: null, failed: true });
    })();
    return () => { gone = true; };
  }, [fixtureId, part, key]);
  const current = state?.key === `${fixtureId}:${part}:${key}` ? state : null;
  return { m: current?.m ?? null, failed: current?.failed ?? false };
}

// ---------------------------------------------------------------- clock

/** Real seconds from kick-off to each frame, per speed, so match time and real time convert both ways. */
export function makeTimeline(frames: Float32Array[], pacing: Pacing, cuts: Cut[] = []) {
  const idxByVt = (vt: number) => {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid][0] <= vt) lo = mid; else hi = mid - 1; }
    return lo;
  };
  // Goal replays and penalties hold the clock on one frame for their real length: the hold
  // comes first in that frame's slot, then play goes on. A penalty has shown the kick by
  // then, so the frames up to `back` take no time.
  const hold = new Float64Array(frames.length);
  const replayAt = new Map<number, number>();
  const shown = new Uint8Array(frames.length);
  cuts.forEach((r, k) => {
    const i = idxByVt(r.at);
    hold[i] += r.hold;
    replayAt.set(i, k);
    if (isPenaltyView(r)) shown.fill(1, i, idxByVt(r.back));
  });
  const cache = new Map<Speed, Float64Array>();
  const cum = (s: Speed) => {
    let c = cache.get(s);
    if (!c) {
      c = new Float64Array(frames.length);
      for (let i = 1; i < frames.length; i++) c[i] = c[i - 1] + hold[i - 1] + (shown[i - 1] ? 0 : (frames[i][0] - frames[i - 1][0]) / pacing.rate(i - 1, s));
      cache.set(s, c);
    }
    return c;
  };
  const at = (real: number, s: Speed): { vt: number; replay: { k: number; s: number } | null } => {
    const c = cum(s);
    let lo = 0, hi = c.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (c[mid] <= real) lo = mid; else hi = mid - 1; }
    const into = real - c[lo];
    if (into < hold[lo]) return { vt: frames[lo][0], replay: { k: replayAt.get(lo)!, s: into } };
    if (shown[lo]) return { vt: frames[lo + 1][0], replay: null };
    return { vt: Math.min(frames[frames.length - 1][0], frames[lo][0] + (into - hold[lo]) * pacing.rate(lo, s)), replay: null };
  };
  return {
    /** Real seconds from kick-off to vt. A vt on a cut's frame counts as after the cut. */
    realOf(vt: number, s: Speed) { const i = idxByVt(vt); return cum(s)[i] + hold[i] + (shown[i] ? 0 : (vt - frames[i][0]) / pacing.rate(i, s)); },
    vtOf(real: number, s: Speed) { return at(real, s).vt; },
    /** Match time at a real time, and the cut playing then (index into cuts, real seconds into it). */
    at,
  };
}

/**
 * The live match time on every screen: anchor + elapsed real time at the agreed speed (held at the anchor while paused).
 * It goes no further than stopAt, an injury whose manager has to choose a substitute, until the server holds the match there.
 */
export function useLiveVt(live: LiveRow | null, timeline: ReturnType<typeof makeTimeline> | null, htT: number, lastT: number, offset: number, stopAt: number) {
  const [state, setState] = useState({ vt: 0, countdown: null as number | null, replay: null as { k: number; s: number } | null });
  useEffect(() => {
    if (!live || !timeline) return;
    let raf = 0;
    const anchorAt = live.anchor_at ? Date.parse(live.anchor_at) : 0;
    const base = timeline.realOf(live.anchor_vt, live.speed);
    const cap = live.phase === 'done' ? lastT : Math.min(stopAt, live.phase === 'second_half' ? lastT : htT);
    const step = () => {
      const now = Date.now() + offset;
      let vt: number;
      let replay: { k: number; s: number } | null = null;
      if (live.phase === 'halftime') vt = htT;
      else if (live.phase === 'done') vt = lastT;
      else if (live.paused) vt = Math.min(cap, live.anchor_vt);
      else {
        const at = timeline.at(base + Math.max(0, now - anchorAt) / 1000, live.speed);
        vt = Math.min(cap, at.vt);
        replay = at.vt > cap ? null : at.replay;
      }
      const countdown = live.phase !== 'halftime' && !live.paused && anchorAt > now ? Math.ceil((anchorAt - now) / 1000) : null;
      setState((p) => (p.vt === vt && p.countdown === countdown && p.replay?.s === replay?.s ? p : { vt, countdown, replay }));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [live, timeline, htT, lastT, offset, stopAt]);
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

export function Watchers({ list, clubs, bare }: { list: Watcher[]; clubs: [Club, Club]; bare?: boolean }) {
  return (
    <section className={bare ? undefined : 'panel'} aria-label="Watching">
      {!bare && <div className="panel-head"><span className="lbl">Watching now</span><span className="px" style={{ fontSize: 18 }}>{list.length}</span></div>}
      {list.length ? list.map((w) => {
        const c = w.role === 'home' ? clubs[0] : w.role === 'away' ? clubs[1] : null;
        return (
          <div key={w.uid} className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 10 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--pitch)', flexShrink: 0 }} aria-hidden />
            <span style={{ flex: 1, fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
            {c ? <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={14} /><span className="tag">Manager</span></span>
              : <span className="tag line" style={{ color: 'var(--ink)' }}>Spectator</span>}
          </div>
        );
      }) : <div className="pad"><div className="empty">Just you</div></div>}
    </section>
  );
}

// ---------------------------------------------------------------- pre-match

/** Before kick-off, for the people watching: the two managers wait on the Kick-off tab. */
export function Pregame({ clubs, live }: { clubs: [Club, Club]; live: LiveRow | null }) {
  const ready = (i: 0 | 1) => clubs[i].is_bot || !clubs[i].owner_id || !!(i === 0 ? live?.home_ready : live?.away_ready);
  const startsAt = live?.phase === 'pregame' ? live.starts_at : null;
  return (
    <div className="stack" style={{ gap: 20, alignItems: 'center', textAlign: 'center' }}>
      <div className="row" style={{ justifyContent: 'center', gap: 32, flexWrap: 'nowrap' }}>
        {clubs.map((c, i) => (
          <div key={c.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 190, order: i * 2 }}>
            <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={80} />
            <span className="px" style={{ fontSize: 22 }}>{c.name}</span>
            <span className={ready(i as 0 | 1) ? 'tag' : 'tag line'} style={ready(i as 0 | 1) ? { background: 'var(--pitch)' } : { color: 'var(--ink)' }}>
              {ready(i as 0 | 1) ? (c.is_bot ? 'Bot ready' : 'Ready') : 'Not ready'}
            </span>
          </div>
        ))}
        <span className="px" style={{ fontSize: 40, color: 'var(--red)', order: 1 }}>VS</span>
      </div>
      {startsAt ? <p role="status"><StartsWithout at={startsAt} me={false} meReady={ready(0)} themReady={ready(1)} lineupSet /></p>
        : <p className="muted">The match starts when both managers kick off. Stay here to watch it live.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- half-time


/** How a talk landed, as the dressing room shows it. */
function moodOf(v: number): [string, string] {
  if (v > 0.3) return ['Fired up', 'var(--gold)'];
  if (v > 0.15) return ['Lifted', '#7fd1a8'];
  if (v > 0) return ['Settled', 'var(--ground)'];
  if (v > -0.1) return ['Flat', 'var(--muted)'];
  return ['Rattled', 'var(--red-l)'];
}

// pixel faces: ' ' clear, 'o' ink, '.' face colour
const FACE_TOP = ['   oooo   ', ' oo....oo ', ' o......o ', 'o..o..o..o', 'o..o..o..o', 'o........o'];
const FACE_END = [' oo....oo ', '   oooo   '];
const FACES = {
  happy: [...FACE_TOP, 'o.o....o.o', ' o.oooo.o ', ...FACE_END],
  neutral: [...FACE_TOP, 'o........o', ' o.oooo.o ', ...FACE_END],
  sad: [...FACE_TOP, 'o..oooo..o', ' o.o..o.o ', ...FACE_END],
};
const FACE_COLOR = { happy: '#4fb877', neutral: '#f2c230', sad: '#e0473a' };
const FACE_WORD = { happy: 'Happy', neutral: 'Not bothered', sad: 'Unhappy' };
type FaceKind = keyof typeof FACES;
const faceOf = (v: number): FaceKind => (v > 0.15 ? 'happy' : v > -0.1 ? 'neutral' : 'sad');

/** A player's reaction to the talk: green smile, yellow straight face, red frown; grey before a talk. */
function Face({ kind, size = 20 }: { kind: FaceKind | null; size?: number }) {
  const grid = FACES[kind ?? 'neutral'];
  const fill = kind ? FACE_COLOR[kind] : '#6b655a';
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" shapeRendering="crispEdges" role="img" aria-label={kind ? FACE_WORD[kind] : 'Waiting'} style={{ flexShrink: 0 }}>
      {grid.flatMap((row, y) => [...row].map((c, x) => (c === ' ' ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={c === 'o' ? '#15130f' : fill} />)))}
    </svg>
  );
}

/** The half-time team talk card: the manager speaks one of five lines (two in his own voice), the room reacts, then ready up. */
function TeamTalk({ m, side, team, value, onChange, look, ready }: {
  m: MatchView; side: HalftimeSide; team: 0 | 1; value: string | null; onChange: (id: string | null) => void; look: Look | null; ready: React.ReactNode;
}) {
  const ph = m.teams[team].philosophy;
  const options = side.talks;
  const picked = value ? options.find((o) => o.id === value) : null;
  const fx = picked ? { lift: picked.lift, players: new Map(Object.entries(picked.players)) } : null;
  const xi = side.xi;
  const [mood, moodColor] = fx ? moodOf(fx.lift) : ['', ''];
  return (
    <div className="panel talk">
      <div className="talk-gaffer">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="lbl" style={{ color: 'var(--ink)' }}>Team talk</span>
          {ph && <span className="lbl">{PHILOSOPHY_LABEL[ph]}</span>}
        </div>
        <div className="talk-speak">
          <Figurine look={look} size={72} label="Your manager" />
          <div className="stack" style={{ gap: 10, minWidth: 0, flex: 1 }}>
            {options.map((o) => (
              <button key={o.id} type="button" className="talk-bubble" aria-pressed={value === o.id} onClick={() => onChange(value === o.id ? null : o.id)}>
                <span className="talk-text">{o.text}</span>
                {o.own && <Icon name="star" size={12} label="In character" />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="panel dark talk-room" aria-live="polite">
        <span className="lbl" style={{ color: 'var(--gold)' }}>Dressing room</span>
        {fx ? <span className="px" style={{ fontSize: 26, color: moodColor }}>{mood}</span>
          : <span className="px" style={{ fontSize: 20, color: 'var(--muted)' }}>Waiting for the gaffer</span>}
        <div className="talk-players">
          {xi.map((id) => (
            <div key={id} className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
              <Face kind={fx ? faceOf(fx.players.get(id) ?? 0) : null} />
              <span style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.byId.get(id)?.shortName}</span>
            </div>
          ))}
        </div>
        <div className="talk-ready">{ready}</div>
      </div>
    </div>
  );
}

/** A side's squad for the lineup editor, with each player's rating read from the database. */
function useSquad(m: MatchView, team: 0 | 1) {
  // the engine's players carry no rating number: read it so XI rating and the list aren't 0
  const [overalls, setOveralls] = useState<Map<string, number | null>>(new Map());
  const squadIds = m.teams[team].players.map((p) => p.id).join(',');
  useEffect(() => {
    if (!squadIds) return;
    let gone = false;
    createClient().from('footballers').select('id, overall').in('id', squadIds.split(',')).then(({ data }) => {
      if (!gone && data) setOveralls(new Map(data.map((r) => [r.id as string, r.overall as number | null])));
    });
    return () => { gone = true; };
  }, [squadIds]);
  return useMemo<SquadPlayer[]>(() => m.teams[team].players.map((p) => ({
    id: p.id, name: p.name, short_name: p.shortName, nation: p.nation, roles: p.roles, attrs: p.attrs, overall: overalls.get(p.id) ?? null, kit_number: p.number ?? null,
    foot: p.foot ? (p.foot === 'L' ? 'Left' : 'Right') : null, weak_foot: p.weakFoot ?? null, traits: p.traits ?? null,
  })), [m, team, overalls]);
}

/** Below eleven after a red card, with a hurt player's place still empty too: pick who fills it. */
function FillGap({ side, squad, xi, subsLeft, onPick }: { side: HalftimeSide | null; squad: SquadPlayer[]; xi: string[]; subsLeft: number; onPick: (xi: string[]) => void }) {
  const gone = side?.hurt?.find((id) => xi.includes(id));
  if (!side || !gone || subsLeft <= 0) return null;
  const name = (id: string) => squad.find((p) => p.id === id)?.short_name ?? '';
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="lbl">{name(gone)} is injured. Bring someone on for him</span>
      <div className="row" style={{ gap: 8 }}>
        {side.available.filter((id) => !xi.includes(id)).map((id) => (
          <button key={id} className="btn small" onClick={() => onPick(xi.map((x) => (x === gone ? id : x)))}>{name(id)}</button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- injuries

/** Seconds left to replace a hurt player, on the server's clock. */
export function useInjuryClock(injury: InjuryHold | null, offset: number) {
  const [now, setNow] = useState(() => Date.now());
  const on = !!injury;
  useEffect(() => { if (!on) return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [on]);
  return injury ? Math.max(0, Math.min(INJURY_LIMIT, Math.ceil((Date.parse(injury.until) - now - offset) / 1000))) : 0;
}

/**
 * A player of yours is hurt and the match is held: tap who comes on, best man for his position first.
 * Nobody is sent on for you: when the time runs out the team plays on without him.
 */
export function InjurySub({ m, injury, left, onPick, err }: { m: MatchView; injury: InjuryHold; left: number; onPick: (id: string | null) => void; err: string | null }) {
  const team = injury.side === 'away' ? 1 : 0;
  const squad = useSquad(m, team);
  const slot = m.slotAt(injury.id, injury.t).last;
  const name = m.byId.get(injury.id)?.shortName ?? 'Your player';
  const options = useMemo(() => squad.filter((p) => injury.bench.includes(p.id))
    .map((p) => ({ p, now: slot ? slotRating(p.overall ?? 0, p.roles, slot.role) : p.overall ?? 0, fit: slot ? roleFit(p.roles, slot.role) : 1 }))
    .sort((a, b) => b.now - a.now || b.fit - a.fit), [squad, injury.bench, slot]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const off = left === 0;
  return (
    <div className="modal-scrim">
      <div className="modal" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${name} is injured. Who comes on?`} style={{ ['--modal-w' as string]: '480px', outline: 'none' }}>
        <div className="sheet-head">
          <span className="px" style={{ fontSize: 24 }}>{name} is injured</span>
          <span className="px" role="timer" aria-label={`${left} seconds left`} style={{ fontSize: 30, color: left <= 5 ? 'var(--red-l)' : 'var(--gold)' }}>{left}</span>
        </div>
        <div style={{ height: 8, background: 'var(--ground-2)', flexShrink: 0 }} aria-hidden="true"><div style={{ height: '100%', width: `${(100 * left) / INJURY_LIMIT}%`, background: left <= 5 ? 'var(--red)' : 'var(--gold)' }} /></div>
        <div style={{ padding: '14px 24px', borderBottom: '2px solid var(--ink)' }}>
          <b>Who comes on{slot ? ` at ${slotLabel(slot)}` : ''}?</b> <span className="muted" style={{ fontSize: 14 }}>The match is held. If you don&apos;t choose in time, you play on without him.</span>
        </div>
        <div className="lineup-list" style={{ overflowY: 'auto' }}>
          {options.map(({ p, now, fit }) => (
            <button key={p.id} type="button" className="lineup-row injury-pick" disabled={off} onClick={() => onPick(p.id)}>
              <PlayerFace id={p.id} name={p.name} role={p.roles[0]} portrait={portraitUrl(p.id)} size={32} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="lineup-pname">{p.name}</span>
                <span className="mono muted" style={{ fontSize: 11 }}>{p.roles.join(' ')}{fit < 0.9 ? ' · Out of position' : ''}</span>
              </span>
              <span className="px" style={{ fontSize: 20, color: fit < 0.9 ? '#a8700c' : undefined }}>{now || ''}</span>
            </button>
          ))}
        </div>
        {err && <p className="err" style={{ padding: '8px 24px', margin: 0 }}>{err}</p>}
        <div style={{ padding: '14px 24px', borderTop: '2px solid var(--ink)' }}>
          <button className="btn" disabled={off} onClick={() => onPick(null)}>Play on without him</button>
        </div>
      </div>
    </div>
  );
}

/** Half-time: both managers can make subs and change shape and plan, then ready up. */
export function Halftime({ m, ht, live, clubs, mySide, offset, onReady, onChoosing, err, busy, talksOn = true, look = null, awaited = false }: {
  /** Other managers wait for this match: it restarts when the clock runs out, with what is on screen. */
  awaited?: boolean;
  /** Told what is on screen once the manager has stopped changing it, so the second half can be made ready. */
  onChoosing?: (change: HalftimeChange | null) => void;
  talksOn?: boolean; look?: Look | null; m: MatchView; ht: HalftimeState | null; live: LiveRow; clubs: [Club, Club]; mySide: 'home' | 'away' | null; offset: number;
  onReady: (change: HalftimeChange | null) => void; err: string | null; busy: boolean;
}) {
  const team = mySide === 'away' ? 1 : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil(HALFTIME_LIMIT - (now + offset - Date.parse(live.phase_at)) / 1000));
  const readyOf = (i: 0 | 1) => clubs[i].is_bot || !clubs[i].owner_id || (i === 0 ? live.ht_home_ready : live.ht_away_ready);
  const meReady = mySide ? readyOf(team) : false;

  // the team at the whistle, as the lineup editor's value
  const side = ht?.sides[team] ?? null;
  const start = useMemo<LineupValue | null>(() => {
    if (!side) return null;
    return { formation: side.formation, xi: side.xi, roles: side.duties, mentality: side.mentality, tactics: side.tactics, takers: side.takers ?? {} };
  }, [side]);
  const [plan, setPlan] = useState<LineupValue | null>(null);
  const [talk, setTalk] = useState<string | null>(null);
  const cur = plan ?? start;
  const squad = useSquad(m, team);
  const locked = useMemo(() => {
    if (!side || !start) return [];
    const free = new Set([...start.xi, ...side.available]);
    return squad.map((p) => p.id).filter((id) => !free.has(id));
  }, [side, start, squad]);
  const subsLeft = Math.max(0, MAX_SUBS - (side?.subsUsed ?? 0));
  const incoming = cur && start ? cur.xi.filter((id) => !start.xi.includes(id)).length : 0;
  const full = start?.xi.length === 11;
  const withTalk = talksOn && !!side;
  const change = useMemo<HalftimeChange | null>(() => (plan ? { formation: plan.formation, xi: plan.xi, roles: plan.roles, mentality: plan.mentality, tactics: plan.tactics, takers: plan.takers, talk } : talk ? { talk } : null), [plan, talk]);
  const choosing = !!mySide && !meReady && !!side && incoming <= subsLeft;
  const tell = useRef(onChoosing);
  useEffect(() => { tell.current = onChoosing; });
  // the other manager readying up can make it worth preparing again
  const otherReady = readyOf(team === 0 ? 1 : 0);
  useEffect(() => {
    if (!choosing) return;
    const t = setTimeout(() => tell.current?.(change), 1200);
    return () => clearTimeout(t);
  }, [choosing, change, otherReady]);
  const restart = useRef(onReady);
  useEffect(() => { restart.current = onReady; });
  const timeUp = awaited && left === 0 && choosing;
  const sent = useRef(false);
  useEffect(() => {
    if (!timeUp || sent.current) return;
    sent.current = true;
    restart.current(change);
  }, [timeUp, change]);
  const readyBtn = (
    <button className="btn primary" disabled={busy || incoming > subsLeft} onClick={() => onReady(change)}><Icon name="check" /> Ready for the second half</button>
  );

  return (
    <section className="panel" aria-label="Half-time" style={{ marginTop: 4 }}>
      <div className="panel-head">
        <span className="lbl">Half-time team talk</span>
        <span className="row" style={{ gap: 12 }}>
          {clubs.map((c, i) => (
            <span key={c.id} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={14} />
              <span className={readyOf(i as 0 | 1) ? 'tag' : 'tag line'} style={readyOf(i as 0 | 1) ? { background: 'var(--pitch)' } : { color: 'var(--ink)' }}>{readyOf(i as 0 | 1) ? 'Ready' : 'Thinking'}</span>
            </span>
          ))}
          <span className="mono" style={{ fontSize: 13 }}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
        </span>
      </div>
      {mySide && !meReady && cur ? (
        <div className="pad stack" style={{ gap: 16 }}>
          {withTalk && <TeamTalk m={m} side={side!} team={team} value={talk} onChange={setTalk} look={look} ready={readyBtn} />}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="muted" style={{ fontSize: 14 }}>{full ? 'Drag a sub onto a player to bring him on. Change shape, roles and game plan for the second half.' : 'Down to ten: you can only change the mentality.'}</span>
            <span className="lbl" style={{ color: 'var(--ink)' }}>Subs left {Math.max(0, subsLeft - incoming)} of {MAX_SUBS}</span>
          </div>
          {full ? (
            <LineupEditor squad={squad} value={cur} onChange={setPlan} locked={locked} hurt={side?.hurt} maxSubs={subsLeft} baseXI={start!.xi} kitColor={clubs[team].primary_color} familiarity={m.teams[team].familiarity} />
          ) : (
            <>
              <FillGap side={side} squad={squad} xi={cur.xi} subsLeft={subsLeft - incoming} onPick={(xi) => setPlan({ ...cur, xi })} />
              <PlanChoice kind="mentality" label="Mentality" options={MENTALITIES} value={cur.mentality} onChange={(v) => setPlan({ ...cur, mentality: v })} />
            </>
          )}
          {(!withTalk || plan) && (
            <div className="row" style={{ gap: 12 }}>
              {!withTalk && readyBtn}
              {plan && <button className="btn ghost small" onClick={() => setPlan(null)}>Undo changes</button>}
            </div>
          )}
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

// ---------------------------------------------------------------- team management

/** What the server says the manager's team will be at the next stoppage. */
export interface ManageState { at: number; minute: number; team: HalftimeSide }

/**
 * Team management during play: subs, shape, roles and game plan. The match is
 * held for everyone while it is open; the change goes in at the next stoppage.
 */
export function TeamManagement({ m, state, clubs, mySide, onConfirm, onCancel, busy, err }: {
  m: MatchView; state: ManageState | null; clubs: [Club, Club]; mySide: 'home' | 'away';
  onConfirm: (change: HalftimeChange) => void; onCancel: () => void; busy: boolean; err: string | null;
}) {
  const team = mySide === 'away' ? 1 : 0;
  const side = state?.team ?? null;
  const start = useMemo<LineupValue | null>(() => (side ? { formation: side.formation, xi: side.xi, roles: side.duties, mentality: side.mentality, tactics: side.tactics, takers: side.takers ?? {} } : null), [side]);
  const [plan, setPlan] = useState<LineupValue | null>(null);
  const cur = plan ?? start;
  const squad = useSquad(m, team);
  const locked = useMemo(() => {
    if (!side) return [];
    const free = new Set([...side.xi, ...side.available]);
    return squad.map((p) => p.id).filter((id) => !free.has(id));
  }, [side, squad]);
  const subsLeft = Math.max(0, MAX_SUBS - (side?.subsUsed ?? 0));
  const incoming = cur && start ? cur.xi.filter((id) => !start.xi.includes(id)).length : 0;
  const full = start?.xi.length === 11;

  return (
    <section className="panel" aria-label="Team management" id="team-management" style={{ marginTop: 4 }}>
      <div className="panel-head">
        <span className="row" style={{ gap: 8 }}>
          <Crest primary={clubs[team].primary_color} secondary={clubs[team].secondary_color} look={clubs[team].club_look} size={16} />
          <span className="lbl" style={{ color: 'var(--ink)' }}>Team management</span>
        </span>
        {state && <span className="lbl">Goes in at the next stoppage, around {state.minute}&apos;</span>}
      </div>
      {!state || !cur ? (
        <div className="pad"><span className="muted">{err ?? 'Reading your team…'}</span></div>
      ) : (
        <div className="pad stack" style={{ gap: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="muted" style={{ fontSize: 14 }}>{full
              ? 'The match is held for everyone while you decide. Drag a sub onto a player to bring him on, or change shape, roles and game plan.'
              : 'Down to ten: you can only change the mentality.'}</span>
            <span className="lbl" style={{ color: 'var(--ink)' }}>Subs left {Math.max(0, subsLeft - incoming)} of {MAX_SUBS}</span>
          </div>
          {full ? (
            <LineupEditor squad={squad} value={cur} onChange={setPlan} locked={locked} hurt={side?.hurt} maxSubs={subsLeft} baseXI={start!.xi} kitColor={clubs[team].primary_color} familiarity={m.teams[team].familiarity} />
          ) : (
            <>
              <FillGap side={side} squad={squad} xi={cur.xi} subsLeft={subsLeft - incoming} onPick={(xi) => setPlan({ ...cur, xi })} />
              <PlanChoice kind="mentality" label="Mentality" options={MENTALITIES} value={cur.mentality} onChange={(v) => setPlan({ ...cur, mentality: v })} />
            </>
          )}
          <div className="row" style={{ gap: 12 }}>
            <button className="btn primary" disabled={busy || !plan || incoming > subsLeft}
              onClick={() => plan && onConfirm({ formation: plan.formation, xi: plan.xi, roles: plan.roles, mentality: plan.mentality, tactics: plan.tactics, takers: plan.takers })}>
              <Icon name="check" /> {busy ? 'Making the changes…' : 'Confirm and play on'}
            </button>
            <button className="btn" disabled={busy} onClick={onCancel}><Icon name="x" size={12} /> Close without changes</button>
            {plan && <button className="btn ghost small" disabled={busy} onClick={() => setPlan(null)}>Undo changes</button>}
          </div>
        </div>
      )}
      {err && state && <p className="err" style={{ padding: '0 16px 12px' }}>{err}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- ratings

/** Match seconds a player's rating is compared over for the arrow next to it. */
const TREND = 300;

/** The six best on the pitch so far, with an arrow for anyone whose rating has moved in the last five minutes. */
export function TopRatings({ m, vt, clubs, finalLines }: { m: MatchView | null; vt: number; clubs: [Club, Club]; finalLines?: { id: string; name: string; team: 0 | 1; rating: number | null }[] }) {
  const at = m ? ratingMoment(m, vt) : 0;
  const rows = useMemo(() => {
    const best = <T extends { rating: number | null }>(list: T[]) => list.filter((l) => l.rating != null).sort((a, b) => b.rating! - a.rating!).slice(0, 3);
    if (finalLines?.length) return best(finalLines).map((l) => ({ ...l, move: 0 }));
    if (!m) return [];
    const before = liveRatings(m, Math.max(0, at - TREND));
    return best([...liveRatings(m, at)].map(([id, rating]) => ({ id, rating, name: m.byId.get(id)?.shortName ?? '', team: m.teamOf(id) })))
      .map((l) => ({ ...l, move: l.rating! - (before.get(l.id) ?? l.rating!) }));
  }, [m, at, finalLines]);
  // before anyone has done much, everyone is on the same number
  if (!rows.length || (!finalLines?.length && at < TREND)) return null;
  return (
    <>
      <div className="panel-head" style={{ padding: '8px 16px', borderTop: '2px solid var(--ink)' }}><span className="lbl">Top ratings</span><Icon name="star" /></div>
      {rows.map((l) => {
        const c = clubs[l.team];
        const up = l.move >= 0.2, down = l.move <= -0.2;
        return (
          <div key={l.id} className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
            <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} />
            <span style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>{l.name}</span>
            {(up || down) && <span className="mono" role="img" aria-label={up ? 'Going up' : 'Going down'} style={{ fontSize: 11, color: up ? 'var(--pitch)' : 'var(--red)' }}>{up ? '▲' : '▼'}</span>}
            <span className="px" style={{ width: 34, textAlign: 'right', fontSize: 18, color: l.rating! >= 8 ? 'var(--pitch)' : 'var(--ink)' }}>{l.rating!.toFixed(1)}</span>
          </div>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- line-ups

/** Both XIs and benches with ratings so far, goals, cards and subs. */
/** Both line-ups side by side, or one team's alone (`team`) without its own panel, for the match screen's side panel. */
export function Lineups({ m, vt, clubs, finalLines, team }: { m: MatchView; vt: number; clubs: [Club, Club]; finalLines?: { id: string; rating: number | null }[]; team?: 0 | 1 }) {
  // ratings move when something happens, not every frame, and never before it is seen
  const at = ratingMoment(m, vt);
  const ratings = useMemo(() => liveRatings(m, at, finalLines), [m, at, finalLines]);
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
  const teams = team == null ? ([0, 1] as const) : [team];
  const body = teams.map((t) => {
        const sheet = m.teams[t];
        const c = clubs[t];
        const row = (id: string, benchRow: boolean) => {
          const p = m.byId.get(id)!;
          const r = ratings.get(id);
          const sub = subOf(id);
          const off = sub?.subOut === id;
          const on = sub && !off;
          // where he is playing (or last played), not his natural position
          const where = m.slotAt(id, vt);
          const at = where.slot ?? where.last;
          return (
            <div key={id} className="row" style={{ padding: '6px 14px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 8, opacity: (benchRow && !on) || off ? 0.6 : 1 }}>
              <span className="mono" style={{ width: 22, fontSize: 12 }}>{p.number ?? ''}</span>
              <span className="tag" style={{ minWidth: 34, textAlign: 'center', ...(at && roleFit(p.roles, at.role) < 0.9 ? { background: 'var(--gold)', color: 'var(--ink)' } : {}) }}
                title={at && at.role !== p.roles[0] ? `Playing ${slotLabel(at)}, natural ${p.roles[0]}` : undefined}>{at ? slotLabel(at) : p.roles[0]}</span>
              <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.shortName}</span>
              {marks(id).map((k, i) => <Icon key={i} name={k.icon} size={11} color={k.color} label={k.label} />)}
              {sub && <span className="mono" style={{ fontSize: 11, color: off ? 'var(--red)' : 'var(--pitch)' }}>{off ? '▼' : '▲'}{sub.minute}&apos;</span>}
              <span className="px" style={{ width: 34, textAlign: 'right', fontSize: 16, color: (r ?? 0) >= 7.5 ? 'var(--pitch)' : (r ?? 7) < 6 ? 'var(--red)' : 'var(--ink)' }}>{r != null ? r.toFixed(1) : '–'}</span>
            </div>
          );
        };
        const rows = (
          <>
            {sheet.startingXI.map((id) => row(id, false))}
            <div className="panel-head" style={{ padding: '8px 14px', borderTop: '2px solid var(--ink)' }}><span className="lbl">Bench</span></div>
            {sheet.bench.map((id) => row(id, true))}
          </>
        );
        if (team != null) return <div key={t}>{rows}</div>;
        return (
          <div key={t} className="panel" style={{ overflow: 'hidden' }}>
            <div className="panel-head">
              <span className="row" style={{ gap: 8 }}><Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} /><span className="lbl" style={{ color: 'var(--ink)' }}>{c.name}</span></span>
              <span className="lbl">{m.formationAt(t, vt)} · Rating</span>
            </div>
            {rows}
          </div>
        );
      });
  return team == null ? <section className="lineups" aria-label="Line-ups">{body}</section> : <>{body}</>;
}
