'use client';
import { useContext, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Crest, Icon, Sprite, lineOf } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { FORMATIONS, xiRating } from '@/lib/engine/formations';
import { FixtureRow, MatchList } from './Hub';
import { minutes, StartsIn } from './StartsIn';
import { useServerOffset } from './useServerOffset';
import { useWatchers } from './watchers';
import { useRematch } from './useRematch';
import { DemoMode } from './demo';
import { asLook, shortName } from '@/lib/kit';
import { KICKOFF_PITCH } from '@/lib/live-shared';
import { createClient } from '@/lib/supabase/client';
import { useLiveScore } from '@/lib/hooks/useLiveScore';
import { isLive, stageLabel, tablesFor, type Club, type Fixture, type Footballer, type Game, type LiveLite, type Manager, type Pick } from './types';

// The Kick-off tab: a face-off between the two managers of the match that's
// up next (yours if you have one), with ready lamps and a 3-2-1 once both are ready.

interface Tape { ovr: number; att: number; mid: number; def: number; value: number }

function tapeFor(club: Club, picks: Pick[], byId: Map<string, Footballer>): Tape {
  const mine = picks.filter((p) => p.club_id === club.id);
  const players = mine.map((p) => byId.get(p.footballer_id)).filter(Boolean) as Footballer[];
  const xiIds = club.starting_xi?.length === 11 ? new Set(club.starting_xi) : null;
  const xi = xiIds ? players.filter((p) => xiIds.has(p.id)) : [...players].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0)).slice(0, 11);
  const avg = (list: Footballer[]) => (list.length ? Math.round(list.reduce((s, p) => s + (p.overall ?? 0), 0) / list.length) : 0);
  const line = (p: Footballer) => lineOf(p.roles[0] ?? '');
  return {
    ovr: xiIds && FORMATIONS[club.formation] ? xiRating(club.formation, club.starting_xi, (id) => byId.get(id)) : avg(xi),
    att: avg(xi.filter((p) => line(p) === 'FWD')),
    mid: avg(xi.filter((p) => line(p) === 'MID')),
    def: avg(xi.filter((p) => line(p) === 'DEF' || line(p) === 'GK')),
    value: Math.round(mine.reduce((s, p) => s + p.price_m, 0)),
  };
}

/** One line of a kick-off clock: what happens, and when. */
function Clock({ label, icon, children }: { label: string; icon?: 'pause'; children: React.ReactNode }) {
  return (
    <div className="ko-clock" role="status"><span>{label}</span><span className="px row" style={{ gap: 8, flexWrap: 'nowrap' }}>{icon && <Icon name={icon} size={14} />}{children}</span></div>
  );
}

/** Who has someone else's match open: the managers of this game among them. */
function WatchingNow({ fixtureId, clubs, managers }: { fixtureId: string; clubs: Club[]; managers: Map<string, Manager> }) {
  const supabase = useMemo(() => createClient(), []);
  const list = useWatchers(supabase, fixtureId, null, true);
  const here = list.map((w) => clubs.find((c) => c.owner_id === w.uid)).filter((c): c is Club => !!c);
  if (!here.length) return null;
  return (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <span className="lbl">Watching now</span>
      <span className="row" style={{ gap: 8 }}>{here.slice(0, 5).map((c) => <Figurine key={c.id} look={managers.get(c.id)?.look} size={48} label={managers.get(c.id)?.name} />)}</span>
    </div>
  );
}

/** The current time, ticking only until `until` has passed. */
function useNow(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n > until + 1000) clearInterval(t);
    }, 200);
    return () => clearInterval(t);
  }, [until]);
  return now;
}

export function KickOff({ game, clubs, fixtures, lives, picks, byId, managers, myClub, userId, squadSize, elsewhere, onLineup, onTheirSquad, onKickOff }: {
  game: Game; clubs: Club[]; fixtures: Fixture[]; lives: LiveLite[]; picks: Pick[]; byId: Map<string, Footballer>;
  managers: Map<string, Manager>; myClub?: Club; userId: string; squadSize: number;
  /** Managers (user ids) who are in a match of another game. */
  elsewhere: string[];
  onLineup: () => void; onTheirSquad: (clubId: string) => void; onKickOff: (fixtureId: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const demo = useContext(DemoMode);
  const again = useRematch(game, clubs, userId, demo);
  const offset = useServerOffset();
  const quick = game.mode === 'quick';
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const liveBy = new Map(lives.map((l) => [l.fixture_id, l]));
  const open = fixtures.filter((f) => f.status !== 'played');
  const nextDay = open.length ? Math.min(...open.map((f) => f.matchday)) : undefined;
  const mineF = (f: Fixture) => !!myClub && (f.home_club_id === myClub.id || f.away_club_id === myClub.id);
  const played = fixtures.filter((f) => f.status === 'played');
  const f = open.find(mineF) ?? open.find((x) => isLive(liveBy.get(x.id))) ?? open[0] ?? [...played].reverse().find(mineF) ?? played[played.length - 1];
  const lv = f ? liveBy.get(f.id) : undefined;
  const countingTo = lv?.phase === 'first_half' && lv.anchor_at && Date.parse(lv.anchor_at) - Date.parse(lv.phase_at) > KICKOFF_PITCH * 1000 && !lv.paused ? Date.parse(lv.anchor_at) - offset - KICKOFF_PITCH * 1000 : 0;
  const now = useNow(countingTo);

  const watched = useLiveScore(f && !mineF(f) && isLive(lv) ? f.id : null, demo);

  const final = fixtures.find((x) => x.stage === 'final' && x.status === 'played');
  const champion = game.status === 'finished' && !quick ? (final ? clubById.get(final.winner_club_id ?? '') : tablesFor(clubs, fixtures)[0]?.rows[0]?.club) : undefined;

  if (!f) return <div className="page"><div className="empty">No fixtures yet</div></div>;
  const h = clubById.get(f.home_club_id), a = clubById.get(f.away_club_id);
  if (!h || !a) return null;
  const mine = mineF(f);
  const flip = mine && a.id === myClub?.id; // you are always on the left
  const [L, R] = flip ? [a, h] : [h, a];
  const done = f.status === 'played';
  const live = isLive(lv);
  const up = !done && f.matchday === nextDay;
  const readyOf = (c: Club) => c.is_bot || (!!lv && (c.id === f.home_club_id ? lv.home_ready : lv.away_ready));
  const lineupSet = (myClub?.starting_xi?.length ?? 0) === 11;
  // your match comes after this matchday: list what it waits for. Otherwise, the other matches being played.
  const waiting = mine && !done && !up;
  const others = waiting ? open.filter((x) => x.matchday === nextDay) : open.filter((x) => x.id !== f.id && isLive(liveBy.get(x.id)));
  // Nothing left for you to play this matchday: the matches that haven't started are on the clock (GameRoom).
  const free = !!myClub && !done && game.status === 'in_season' && !open.some((x) => x.matchday === nextDay && mineF(x));
  const idle = free ? open.filter((x) => x.matchday === nextDay && x.status === 'scheduled' && !(clubById.get(x.home_club_id)?.is_bot && clubById.get(x.away_club_id)?.is_bot)) : [];
  const clocks = idle.map((x) => liveBy.get(x.id)?.starts_at).filter((t): t is string => !!t).sort();
  const startsAt = mine && up && lv?.phase === 'pregame' ? lv.starts_at : null;
  const heldLeft = mine && up && lv?.phase === 'pregame' ? lv.held_left ?? null : null;
  const cancelsAt = mine && up && game.status === 'in_season' ? game.cancel_at : null;
  // my last match, when it was simulated because neither of us was ready
  const last = [...played].reverse().find(mineF);
  const lastLive = last && liveBy.get(last.id);
  const simulated = last && !done && !live && lastLive?.phase === 'done' && !lastLive.home_ready && !lastLive.away_ready ? last : undefined;
  const meReady = mine && !!myClub && readyOf(myClub);
  const them = mine ? (L.id === myClub?.id ? R : L) : undefined;
  // 3-2-1, then GO until the match page is there
  const counting = countingTo && now < countingTo + 1500 ? Math.max(0, Math.min(3, Math.ceil((countingTo - now) / 1000))) : null;
  const awayFrom = (c?: Club) => !!c?.owner_id && !c.is_bot && elsewhere.includes(c.owner_id);
  // a bot is always ready, but the match doesn't start without you for its sake: it is simulated
  const themReady = !!them && !them.is_bot && readyOf(them);
  const score = (c: Club) => (c.id === f.home_club_id ? f.home_score : f.away_score);

  const lamp = (c: Club) => {
    if (done || game.status === 'cancelled') return null;
    if (live && counting == null) return { text: 'Live', on: true };
    if (!up) return { text: 'Not yet', on: false };
    if (live || readyOf(c)) return { text: 'Ready', on: true };
    if (awayFrom(c)) return { text: 'In another match', on: false };
    if (c.id === myClub?.id && !lineupSet) return { text: 'Lineup not set', on: false };
    return { text: 'Not ready', on: false };
  };
  const tagOf = (c: Club) => (c.is_bot ? `Bot · ${game.bot_level ?? 'normal'}` : c.owner_id === game.host_id ? 'Host' : null);
  const tL = tapeFor(L, picks, byId), tR = tapeFor(R, picks, byId);
  const valueMax = Math.max(tL.value, tR.value, 1) * 1.1;
  // Ratings come from the player pool, which loads a moment after the page: show "…" until then, not "–".
  const tapeLoading = picks.length > 0 && byId.size === 0;
  const tape: [string, number, number, (v: number) => number, (v: number) => string][] = [
    ['Team OVR', tL.ovr, tR.ovr, (v) => (v - 40) / 60, String],
    ['Attack', tL.att, tR.att, (v) => (v - 40) / 60, String],
    ['Midfield', tL.mid, tR.mid, (v) => (v - 40) / 60, String],
    ['Defence', tL.def, tR.def, (v) => (v - 40) / 60, String],
    ['Squad value', tL.value, tR.value, (v) => v / valueMax, (v) => `£${v}M`],
  ];
  const pct = (x: number) => `${Math.round(Math.max(0, Math.min(1, x)) * 100)}%`;

  async function ready() {
    setBusy(true);
    try { await onKickOff(f!.id); } finally { setBusy(false); }
  }

  const clock = clocks.length > 0 && <Clock label={idle.length === 1 ? 'Starts by' : 'Next one starts by'}><StartsIn at={clocks[0]} bare /></Clock>;

  return (
    <div className="ko">
      {champion && (
        <section className="panel dark ko-banner" aria-label="Champions">
          <Sprite src="trophy.png" w={56} h={56} alt="Trophy" />
          <Crest primary={champion.primary_color} secondary={champion.secondary_color} look={champion.club_look} size={44} />
          <div>
            <div className="lbl" style={{ color: 'var(--gold)' }}>Champions</div>
            <div className="px" style={{ fontSize: 32, lineHeight: 1 }}>{champion.name}</div>
          </div>
        </section>
      )}
      {simulated && (
        <section className="panel" style={{ overflow: 'hidden' }} aria-label="Your last match">
          <div className="panel-head"><span className="lbl">Simulated: nobody was ready</span></div>
          <FixtureRow game={game} f={simulated} clubs={clubById} myClub={myClub} />
        </section>
      )}
      {mine && !done && them?.left_by && (
        <section className="panel ko-left" role="status">
          <Figurine look={asLook(them.left_by.look)} size={48} />
          <span className="px" style={{ fontSize: 22 }}>{shortName(them.left_by.name ?? 'Your opponent')} left the game. {managers.get(them.id)?.name ?? 'A bot'} takes over {them.name}.</span>
        </section>
      )}
      {others.length > 0 && <MatchList title={waiting ? `Still to finish · ${stageLabel(others[0])}` : 'Live now'} game={game} clubs={clubs} list={others} myClub={myClub} lives={lives} />}

      <section className="ko-arena" aria-label="Kick-off">
        <div className="ko-l" /><div className="ko-r" /><div className="ko-shade" /><div className="ko-beam" /><div className="ko-hazard" />
        {!quick && (
          <div className="ko-badge"><span className="lbl" style={{ color: 'var(--gold)' }}>{stageLabel(f)}</span></div>
        )}
        <div className="ko-face">
          {[L, R].map((c, i) => {
            const m = managers.get(c.id);
            const lp = lamp(c);
            const tag = tagOf(c);
            return (
              <div key={c.id} className="ko-side" style={{ order: i * 2 }}>
                <span className="ko-frame"><Figurine look={m?.look} size={168} frame={false} label={m?.name} /></span>
                <span className="px ko-name">{m?.name ?? c.name}</span>
                <span className="ko-club">
                  <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={22} />
                  <span style={{ fontWeight: 700 }}>{c.name}</span>
                  {tag && <span className="tag" style={{ background: 'var(--ink-2)' }}>{tag}</span>}
                </span>
                {lp && (
                  <span className="ko-lamp" data-on={lp.on}>
                    <span className={lp.on ? undefined : 'flick'} />{lp.text}
                  </span>
                )}
              </div>
            );
          })}
          <div className="ko-mid">
            {done ? (
              <>
                <span className="px ko-score">{score(L)}–{score(R)}</span>
                <span className="lbl" style={{ color: 'var(--gold)' }}>Full time</span>
              </>
            ) : watched ? (
              <>
                <span className="px ko-score">{watched.score[flip ? 1 : 0]}–{watched.score[flip ? 0 : 1]}</span>
                <span className="px" style={{ fontSize: 24, color: 'var(--gold)' }}>{watched.minute}</span>
              </>
            ) : counting != null ? (
              <span key={counting} className="px ko-count">{counting > 0 ? counting : 'GO'}</span>
            ) : (
              <span className="ko-vs"><Icon name="bolt" size={56} color="var(--gold)" /><span className="px">VS</span></span>
            )}
          </div>
        </div>

        <section className="ko-card" aria-label="Your lineup">
          {game.status === 'cancelled' ? (
            <>
              <span className="px" style={{ fontSize: 22 }}>Game cancelled</span>
              <p role="status" style={{ margin: 0 }}>Neither of you pressed Ready in time.</p>
              <Link className="btn primary ko-cta" href="/games/new"><Icon name="ball" size={16} /> New game</Link>
              <Link className="btn small" href="/games"><Icon name="home" size={12} /> Home</Link>
            </>
          ) : mine && !done ? (
            <>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="lbl">Your lineup</span>
                <span className="tag" style={{ background: lineupSet ? 'var(--pitch)' : 'var(--gold)', color: lineupSet ? 'var(--on-red)' : 'var(--ink)' }}>{lineupSet ? 'Saved' : 'Not set'}</span>
              </div>
              <span className="px" style={{ fontSize: 22 }}>{myClub?.formation ?? '4-3-3'}</span>
              {counting != null ? (
                <p className="ko-wait" role="status"><Icon name="ball" size={16} /> Kicking off</p>
              ) : live ? (
                <Link className="btn primary ko-cta" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={16} /> Back to the match</Link>
              ) : waiting ? (
                <>
                  <p style={{ margin: 0 }}>Kick-off opens when {others.length === 1 ? 'the match above is' : 'the matches above are'} finished.</p>
                  {clock}
                  {!lineupSet && <button className="btn primary ko-cta" onClick={onLineup} disabled={squadSize < 11}><Icon name="shirt" size={16} /> Set lineup</button>}
                </>
              ) : awayFrom(myClub) ? (
                <p className="ko-wait" role="status"><Icon name="clock" size={16} /> You are in another match</p>
              ) : meReady ? (
                <p className="ko-wait" role="status"><span className="flick"><Icon name="clock" size={16} /></span> {them?.is_bot || themReady ? 'Kicking off' : awayFrom(them) ? `${managers.get(them!.id)?.name} is in another match` : `Waiting for ${them && managers.get(them.id)?.name}`}</p>
              ) : !lineupSet ? (
                <button className="btn primary ko-cta" onClick={onLineup} disabled={squadSize < 11}><Icon name="shirt" size={16} /> Set lineup</button>
              ) : (
                <button className="btn primary ko-cta" onClick={ready} disabled={busy}><Icon name="ball" size={16} /> {busy ? 'Getting ready…' : 'Ready up'}</button>
              )}
              {startsAt && !live && <Clock label={meReady ? 'Starts in' : themReady ? 'Starts without you in' : 'Simulated in'}><StartsIn at={startsAt} bare /></Clock>}
              {heldLeft != null && !live && <Clock label="Clock on hold" icon="pause">{minutes(heldLeft)}</Clock>}
              {cancelsAt && !live && <Clock label="Cancelled in"><StartsIn at={cancelsAt} bare /></Clock>}
              {!live && counting == null && (
                <div className="ko-more">
                  {them && <button className="btn small" onClick={() => onTheirSquad(them.id)}><Icon name="shirt" size={12} /> See their squad</button>}
                  {lineupSet && <button className="btn small" onClick={onLineup}><Icon name="list" size={12} /> Change lineup</button>}
                </div>
              )}
            </>
          ) : done && again.can ? (
            <>
              <span className="lbl" role="status">{!again.asked ? 'Same clubs, new draft' : quick ? `${them?.name} want a rematch` : 'The next one is waiting for you'}</span>
              <button className="btn primary ko-cta" onClick={again.go} disabled={again.busy}><Icon name="ball" size={16} /> {quick ? (again.asked ? 'Accept rematch' : 'Rematch') : again.asked ? 'Join the next one' : 'Play again'}</button>
              {again.error && <span role="alert" style={{ color: 'var(--red)' }}>{again.error}</span>}
              <div className="ko-more">
                <Link className="btn small" href="/games"><Icon name="home" size={12} /> Home</Link>
                <Link className="btn small" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={12} /> Watch again</Link>
              </div>
            </>
          ) : done ? (
            <Link className="btn primary ko-cta" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={16} /> Watch again</Link>
          ) : live ? (
            <>
              {!demo && <WatchingNow fixtureId={f.id} clubs={clubs} managers={managers} />}
              <Link className="btn primary ko-cta" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={16} /> {f.stage === 'final' ? 'Watch the final' : 'Watch live'}</Link>
            </>
          ) : (
            <>
              <p className="ko-wait" role="status"><Icon name="clock" size={16} /> {f.stage === 'final' ? 'Waiting for the finalists' : 'Not started'}</p>
              {clock}
            </>
          )}
        </section>

        <div className="ko-tape">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="px" style={{ fontSize: 18, color: 'var(--red-l)' }}>{L.short_code}</span>
            <span className="lbl" style={{ color: 'var(--muted)' }}>Tale of the tape</span>
            <span className="px" style={{ fontSize: 18, color: '#8FA8D0' }}>{R.short_code}</span>
          </div>
          {tape.map(([k, l, r, scale, fmt]) => (
            <div key={k} className="ko-tape-row">
              <span className="px" style={{ textAlign: 'right', color: l >= r ? 'var(--card)' : 'var(--muted)' }}>{l ? fmt(l) : tapeLoading ? '…' : '–'}</span>
              <span className="ko-bar"><i style={{ right: 0, width: pct(scale(l)), background: 'var(--red)' }} /></span>
              <span className="lbl" style={{ color: 'var(--card)', textAlign: 'center' }}>{k}</span>
              <span className="ko-bar"><i style={{ left: 0, width: pct(scale(r)), background: '#4F78B8' }} /></span>
              <span className="px" style={{ color: r >= l ? 'var(--card)' : 'var(--muted)' }}>{r ? fmt(r) : tapeLoading ? '…' : '–'}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
