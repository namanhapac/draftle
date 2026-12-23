'use client';
// The first match: only its big chances, played back from the real match.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReplayMatch } from '@/lib/engine/match-view';
import { HOLD, rateAt, realSeconds, RATE, type Moment } from '@/lib/first/highlights';
import type { CardClub } from '@/lib/first/card';
import { hexDist, Pitch } from '@/app/games/[id]/match/[fixtureId]/Pitch';
import { Crest, Icon } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';

const END = 1.4; // real seconds on the full-time score

/** Where the show is `s` real seconds in. */
function showAt(moments: Moment[], starts: number[], s: number) {
  let k = moments.length - 1;
  while (k > 0 && starts[k] > s) k--;
  const m = moments[k];
  let r = s - starts[k];
  const over = s >= starts[moments.length];
  if (r < HOLD.cut) return { k, m, vt: m.from, phase: 'cut' as const, over };
  r -= HOLD.cut;
  const shotFrom = m.at - 2;
  const move = (shotFrom - m.from) / RATE.move;
  const vt = r < move ? m.from + r * rateAt(m, m.from) : shotFrom + (r - move) * RATE.shot;
  if (vt < m.to) return { k, m, vt, phase: vt < m.at ? 'move' as const : 'shot' as const, over };
  return { k, m, vt: m.to, phase: 'hold' as const, over };
}

export function Highlights({ m, moments, clubs, more, insteadOf, onDone }: {
  m: ReplayMatch; moments: Moment[]; clubs: [CardClub, CardClub];
  /** The second half is still being played: these are the first half's moments. */
  more: boolean;
  /** For a goal against you: what you did in the round where the other side took the scorer. */
  insteadOf: (id: string) => string | null; onDone: () => void;
}) {
  const starts = useMemo(() => {
    const out = [0];
    for (const x of moments) out.push(out[out.length - 1] + realSeconds(x));
    return out;
  }, [moments]);
  const [s, setS] = useState(0);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  const [skipped, setSkipped] = useState(false);
  const last = starts[moments.length];
  const end = more ? Infinity : skipped ? 0 : last + END;
  const clock = useRef(0);
  useEffect(() => {
    let raf = 0, before = performance.now();
    const tick = (now: number) => {
      clock.current += Math.min(0.5, (now - before) / 1000); // a hidden tab waits rather than skips
      before = now;
      if (more) clock.current = Math.min(clock.current, last - 0.05); // stay on the last moment until the next one is known
      setS(clock.current);
      if (clock.current >= end) return done.current();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [end, more, last]);

  const now = moments.length && !skipped ? showAt(moments, starts, s) : null;
  const frames = m.frames;
  const vt = now?.vt ?? 0;
  let fi = 0, hi = frames.length - 1;
  while (fi < hi) { const mid = (fi + hi + 1) >> 1; if (frames[mid][0] <= vt) fi = mid; else hi = mid - 1; }

  const [home, away] = clubs;
  const colours = [home.primary, hexDist(home.primary, away.primary) < 120 ? away.secondary : away.primary];
  const counted = moments.filter((x, i) => x.goal && now && (i < now.k || (i === now.k && now.phase === 'hold')));
  const score = [0, 1].map((t) => counted.filter((x) => x.team === t).length);
  const name = (id: string | null | undefined) => (id ? m.byId.get(id)?.shortName ?? '' : '');
  const mo = now?.m;
  const keeper = mo ? name(m.keeperOf(mo.team === 0 ? 1 : 0)) : '';
  const text = !mo || !now ? 'Full-time'
    : now.over ? 'Full-time'
    : now.phase === 'cut' || now.phase === 'move' ? `${clubs[mo.team].name} attack`
    : now.phase === 'shot' ? `${name(mo.shooter)} shoots`
    : mo.how === 'goal' ? `${name(mo.shooter)} scores` : mo.how === 'saved' ? `Saved by ${keeper}` : mo.how === 'blocked' ? 'Blocked' : 'Off target';
  const goal = now && !now.over && now.phase === 'hold' && mo?.goal ? mo : null;
  const instead = goal && goal.team === 1 ? insteadOf(goal.shooter) : null;
  const face = goal ? portraitUrl(goal.shooter) : null;

  return (
    <div className="fd-match">
      <div className="fd-score px">
        <div><span>{home.name}</span><Crest primary={home.primary} secondary={home.secondary} look={home.look} size={36} /></div>
        <b aria-live="polite">{score[0]} - {score[1]}</b>
        <div><Crest primary={away.primary} secondary={away.secondary} look={away.look} size={36} /><span>{away.name}</span></div>
      </div>
      <div className="fd-pitch">
        {frames.length > 0 && <Pitch m={m} vt={vt} fi={fi} colours={colours} />}
        {now && !now.over && now.phase === 'cut' && <div className="fd-cut px" key={now.k}>{mo!.minute}&apos;</div>}
        {goal && (
          <div className="fd-goal" key={now!.k}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {face && <img src={face} alt="" className="px-img" />}
            <span className={`px${goal.team ? ' riv' : ''}`}>GOAL</span>
            <p>{name(goal.shooter)}, {goal.minute}&apos;{instead ? `. ${instead}` : ''}</p>
          </div>
        )}
        {(!now || now.over) && <div className="fd-goal"><span className="px">Full-time</span></div>}
      </div>
      <div className="fd-tick">
        <span><b className="mono">{mo && !now?.over ? `${mo.minute}'` : "90'"}</b> {text}</span>
        <button type="button" className="btn small" onClick={() => setSkipped(true)}><Icon name="skip" size={12} /> Skip</button>
      </div>
    </div>
  );
}
