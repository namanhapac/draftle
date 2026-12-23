// The pitch at one moment of a match: players, ball, nets and set-piece marks.
import { FRAME_HEAD, type MatchView } from '@/lib/engine/match-view';
import { flightAt, flightPos, hasTrail } from '@/lib/engine/flight';
import type { SetPieceMoment } from '@/lib/engine/pacing';

/** How far apart two colours are, to tell when both teams would wear the same. */
export function hexDist(a: string, b: string) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** The goal whose net is still rippling at vt, if any (1.6 match seconds after it goes in). */
function lastGoalNet(m: MatchView, vt: number): { t: number; side: 1 | -1; y: number } | null {
  for (let i = m.flights.length - 1; i >= 0; i--) {
    const f = m.flights[i];
    if (f.t0 > vt) continue;
    const end = f.t0 + f.dur;
    if (vt - end > 1.6) return null;
    if (f.kind === 'shot' && f.outcome === 'goal' && vt >= end) return { t: end, side: f.x1 > 52.5 ? 1 : -1, y: f.y1 };
  }
  return null;
}

/** Where the ball is heading in the quarter second before it goes dead at frame b, or null if b is where it really goes. */
function deadBallEnd(m: MatchView, prev: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>, vt: number): [number, number, number] | null {
  if (a[5] === 3 || b[5] !== 3 || Math.hypot(b[1] - a[1], b[2] - a[2]) < 3) return null;
  for (let i = m.flights.length - 1; i >= 0; i--) {
    const f = m.flights[i];
    if (f.t0 > vt) continue;
    if (f.kind === 'shot' && f.outcome === 'goal' && f.t0 + f.dur > a[0]) return [f.x1 > 52.5 ? 105.8 : -0.8, f.y1, 0];
    break;
  }
  if (prev[5] === 3) return [a[1], a[2], a[3]];
  return [a[1] * 2 - prev[1], a[2] * 2 - prev[2], Math.max(0, a[3] * 2 - prev[3])];
}

export function Pitch({ m, vt, fi, colours, moment }: { m: MatchView; vt: number; fi: number; colours: string[]; moment?: SetPieceMoment | null }) {
  const F = m.frames;
  const a = F[fi], b = F[Math.min(F.length - 1, fi + 1)];
  const k = b[0] > a[0] ? Math.max(0, Math.min(1, (vt - a[0]) / (b[0] - a[0]))) : 0;
  const lerp = (i: number) => a[i] + (b[i] - a[i]) * k;
  // In the air the ball follows its flight's own curve, dip and pace (flight.ts).
  const fl = a[5] === 1 ? flightAt(m.flights, vt) : null;
  const fu = fl ? (vt - fl.t0) / fl.dur : 0;
  const fp = fl ? flightPos(fl, fu) : null;
  // Goals ripple the net for a moment after the ball goes in, and the ball stays in it
  // (the engine puts it straight back on the centre spot).
  const goalIn = m.flights.length ? lastGoalNet(m, vt) : null;
  const inNet = goalIn && !fp && a[5] === 3;
  // When the ball goes dead the engine puts it on the restart spot in the very next frame.
  // Drawing the way there sent every goal flying back to the centre circle instead of into
  // the net: the ball finishes its own path instead, and a goal ends in the net.
  const end = !fp && !inNet ? deadBallEnd(m, F[Math.max(0, fi - 1)], a, b, vt) : null;
  const to = (i: 1 | 2 | 3) => a[i] + (end![i - 1] - a[i]) * k;
  const bx = fp ? fp.x : inNet ? (goalIn.side === 1 ? 105.8 : -0.8) : end ? to(1) : lerp(1);
  const by = fp ? fp.y : inNet ? goalIn.y : end ? to(2) : lerp(2), bz = fp ? fp.z : inNet ? 0 : end ? to(3) : lerp(3);
  const trail = fl && hasTrail(fl) && fu > 0.05 ? [0.05, 0.1, 0.15].map((d) => flightPos(fl, fu - d)) : [];
  // The ball turns as it moves: a seam drawn at an angle that follows its path.
  const spin = ((bx * 47 + by * 31) % 360 + 360) % 360;
  const owner = a[5] === 0 ? a[4] : -1;
  const sp = moment?.sp;
  const takerIdx = sp?.taker ? m.roster.indexOf(sp.taker) : -1;
  const cardIdx = moment?.card ? m.roster.indexOf(moment.card.players[0]) : -1;
  const cardRed = !!moment?.card && (moment.card.kind === 'red' || moment.card.importance >= 3);
  const settingUp = !!sp && vt < sp.at;
  const stripes = Array.from({ length: 10 }, (_, i) => <rect key={i} x={i * 10.5} y={0} width={10.5} height={68} fill={i % 2 ? '#13563B' : '#1F7350'} />);
  return (
    <svg viewBox="-3 -3 111 74" style={{ display: 'block', width: '100%', background: '#13563B' }} role="img" aria-label="Pitch">
      {stripes}
      <g stroke="#FFF7E8" strokeOpacity=".6" strokeWidth=".3" fill="none">
        <rect x={0} y={0} width={105} height={68} />
        <line x1={52.5} y1={0} x2={52.5} y2={68} />
        <circle cx={52.5} cy={34} r={9.15} />
        <rect x={0} y={13.84} width={16.5} height={40.32} /><rect x={88.5} y={13.84} width={16.5} height={40.32} />
        <rect x={0} y={24.84} width={5.5} height={18.32} /><rect x={99.5} y={24.84} width={5.5} height={18.32} />
        <path d="M16.5 26.7a9.15 9.15 0 0 1 0 14.6M88.5 26.7a9.15 9.15 0 0 0 0 14.6" />
      </g>
      <rect x={-1.2} y={30.34} width={1.2} height={7.32} fill="#FFF7E8" /><rect x={105} y={30.34} width={1.2} height={7.32} fill="#FFF7E8" />
      {settingUp && sp!.kind !== 'corner' && (
        <circle cx={bx} cy={by} r={9.15} fill="none" stroke="#E9A426" strokeWidth={0.35} strokeDasharray="1 1" strokeOpacity={0.9} className="sp-ring" />
      )}
      {goalIn && (
        <g transform={`translate(${goalIn.side === 1 ? 105 : 0} 34)`} className="net-ripple" key={goalIn.t}>
          {[-3, -1.5, 0, 1.5, 3].map((y) => (
            <path key={y} d={`M0 ${y} Q ${goalIn.side * (2.2 - Math.abs(y) * 0.35)} ${y + (goalIn.y - 34) * 0.3} 0 ${y}`} stroke="#FFF7E8" strokeWidth={0.18} fill="none" opacity={0.85} />
          ))}
        </g>
      )}
      {/* the player on the ball is drawn last, so his name label sits on top */}
      {(owner >= 0 ? [...m.roster.keys()].filter((i) => i !== owner).concat(owner) : [...m.roster.keys()]).map((i) => {
        const id = m.roster[i];
        const x0 = a[FRAME_HEAD + 2 * i];
        if (Number.isNaN(x0)) return null;
        let x1 = b[FRAME_HEAD + 2 * i], y1 = b[FRAME_HEAD + 2 * i + 1];
        const y0 = a[FRAME_HEAD + 2 * i + 1];
        if (Number.isNaN(x1)) { x1 = x0; y1 = y0; }
        const x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k;
        const p = m.byId.get(id)!;
        const team = m.teamOf(id);
        const gk = p.roles[0] === 'GK';
        return (
          <g key={id} transform={`translate(${x.toFixed(2)} ${y.toFixed(2)})`}>
            {owner === i && <circle r={2.65} fill="none" stroke="#FFF7E8" strokeWidth={0.6} />}
            {takerIdx === i && settingUp && <circle r={2.9} fill="none" stroke="#E9A426" strokeWidth={0.6} strokeDasharray="1.2 0.8" className="sp-taker-ring" />}
            {cardIdx === i && <rect x={-0.9} y={-5.6} width={1.8} height={2.5} rx={0.2} fill={cardRed ? '#C42E24' : '#F2C230'} stroke="#22201C" strokeWidth={0.25} />}
            <circle r={1.8} fill={gk ? (team === 0 ? '#E9A426' : '#22201C') : colours[team]} stroke={owner === i ? '#FFF7E8' : '#22201C'} strokeWidth={owner === i ? 0.5 : 0.35} />
            <text y={0.62} textAnchor="middle" fontSize={1.7} fontWeight={700} fill={gk && team === 0 ? '#22201C' : '#FFF7E8'} style={{ fontFamily: 'var(--px)' }}>{p.number ?? ''}</text>
            {owner === i ? (
              <g>
                <rect x={-(p.shortName.length * 0.5 + 0.9)} y={2.85} width={p.shortName.length + 1.8} height={2.3} rx={0.3} fill="#22201C" stroke="#FFF7E8" strokeWidth={0.15} />
                <text y={4.5} textAnchor="middle" fontSize={1.6} fontWeight={700} fill="#FFF7E8" style={{ fontFamily: 'var(--ui)' }}>{p.shortName}</text>
              </g>
            ) : (
              <text y={3.9} textAnchor="middle" fontSize={1.4} fill="#FFF7E8" opacity={0.85} style={{ fontFamily: 'var(--ui)' }}>{p.shortName}</text>
            )}
          </g>
        );
      })}
      {trail.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y - p.z * 0.45} r={0.75 - i * 0.15} fill="#FFF7E8" opacity={0.45 - i * 0.13} />
      ))}
      <g transform={`translate(${bx.toFixed(2)} ${by.toFixed(2)})`}>
        <ellipse rx={1.1 - Math.min(0.5, bz * 0.05)} ry={0.5 - Math.min(0.2, bz * 0.02)} cy={1} fill="#0005" opacity={Math.max(0.2, 1 - bz * 0.08)} />
        <g transform={`translate(0 ${(-bz * 0.45).toFixed(2)}) rotate(${spin.toFixed(0)})`}>
          <circle r={0.95 + bz * 0.04} fill="#FFF7E8" stroke="#22201C" strokeWidth={0.25} />
          <path d={`M${-0.55 - bz * 0.02} 0 Q 0 0.45 ${0.55 + bz * 0.02} 0`} stroke="#22201C" strokeWidth={0.16} fill="none" opacity={0.7} />
        </g>
      </g>
    </svg>
  );
}
