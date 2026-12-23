// Template commentary written from the event ledger.
// Style rules from the playtest: minute markers, key moments only, build the
// moment first and reveal the outcome at the end (emoji on the outcome), and
// never mention managers' tactical instructions.

import type { Match as ChainMatch } from './engine.ts';
import type { MatchView } from './match-view.ts';
type Match = ChainMatch | MatchView;
import type { MatchEvent } from './types.ts';
import { Rng } from './rng.ts';

export function clock(e: MatchEvent): string {
  return e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`;
}

/** Match seconds of quiet kept around a routine tackle, interception or dribble line. */
const ROUTINE_GAP = 100;

/**
 * Which events get a commentary line. A match has over a hundred routine tackles,
 * interceptions and dribbles; shown one by one they push each other (and the shots)
 * off the screen before anyone can read them. A routine one is kept only to fill a
 * quiet spell, or when it is the dribble that sets up a shot.
 */
export function worthTelling(events: MatchEvent[]): Set<MatchEvent> {
  const routine = (e: MatchEvent) => e.importance < 2 && (e.kind === 'tackle' || e.kind === 'interception' || e.kind === 'dribble');
  const main = events.filter((e) => !routine(e) && (e.importance >= 1 || e.kind === 'kickoff' || e.kind === 'halftime' || e.kind === 'fulltime'));
  const out = new Set(main);
  let last = -Infinity, next = 0;
  for (const e of events) {
    if (!routine(e) || e.importance < 1) continue;
    const t = e.t ?? 0;
    while (next < main.length && (main[next].t ?? 0) <= t) last = Math.max(last, main[next++].t ?? 0);
    const after = main[next];
    const wait = after ? (after.t ?? 0) - t : Infinity;
    const setsUp = e.kind === 'dribble' && !!after?.shot && after.team === e.team && wait <= 8;
    if (setsUp || (t - last >= ROUTINE_GAP && wait >= ROUTINE_GAP / 4)) { out.add(e); last = t; }
  }
  return out;
}

export function describe(m: Match, e: MatchEvent, rng: Rng): string | null {
  const n = (id: string | undefined) => (id ? m.byId.get(id)?.shortName ?? id : 'someone');
  const team = (t: 0 | 1) => m.teams[t].name;
  const pick = (opts: string[]) => rng.pick(opts);
  const [a, b, c] = e.players;

  switch (e.kind) {
    case 'kickoff':
      return `We're under way: ${team(0)} vs ${team(1)}.`;
    case 'halftime':
      return `⏸️ Half-time. ${team(0)} ${m.score0At(e)} - ${m.score1At(e)} ${team(1)}.`;
    case 'fulltime':
      return `🏁 Full-time. ${team(0)} ${m.score[0]} - ${m.score[1]} ${team(1)}.`;
    case 'possession':
      return pick([
        `${team(e.team)} are seeing more of the ball, with ${n(a)} dictating the tempo.`,
        `A patient spell from ${team(e.team)}, ${n(a)} recycling possession in midfield.`,
        `${team(e.team)} keep it, probing for an opening. ${n(a)} is involved in everything.`,
      ]);
    case 'tackle':
      if (b) return pick([`${n(b)} tries to drive into the box, but ${n(a)} stands him up and takes the ball.`, `${n(b)} looks for a way through. ${n(a)} slides in and wins it cleanly.`, `${n(b)} shapes to go past ${n(a)}, who reads it and gets a foot in.`]);
      return pick([`${n(a)} reads it early and wins the ball back with a firm challenge.`, `Strong tackle from ${n(a)} to stop the move.`]);
    case 'interception':
      if (b) return pick([`${n(b)} tries to thread one through, but ${n(a)} gets across to cut it out.`, `${n(b)} looks up for a runner. ${n(a)} anticipates and intercepts.`, `A promising move breaks down as ${n(a)} steps in front of ${n(b)}'s pass.`]);
      return pick([`${n(a)} steps in to cut out the pass.`, `Good anticipation from ${n(a)}, who intercepts.`]);
    case 'foul':
      // importance 1 = a foul in the attacking third; otherwise it is a midfield foul shown for its card.
      if (e.importance >= 1) return pick([`${n(a)} catches ${n(b)} late. Free kick in a promising area.`, `${n(b)} is brought down by ${n(a)} on the edge of the final third.`]);
      return pick([`${n(a)} clatters into ${n(b)}. Free kick to ${team(e.team === 0 ? 1 : 0)}.`, `${n(b)} is hauled down by ${n(a)}. The referee blows for a free kick.`]);
    case 'yellow':
    case 'red': {
      // Cards always say what they were for: find the foul that caused them.
      const idx = m.events.indexOf(e);
      const foul = m.events.slice(0, idx).reverse().find((x) => (x.kind === 'foul' || x.kind === 'penalty') && x.players[0] === a);
      const why = foul ? pick([` for a late challenge on ${n(foul.players[1])}`, ` after bringing down ${n(foul.players[1])}`, ` for stopping ${n(foul.players[1])} with a cynical foul`]) : '';
      if (e.kind === 'yellow') return `🟨 ${n(a)} goes into the book${why}.`;
      return `🟥 ${n(a)} is sent off${why}! ${team(e.team)} are down to ${m.onPitchAt(e)}.`;
    }
    case 'offside':
      return `${n(a)} drifts beyond the last defender a moment too soon. Offside.`;
    case 'corner':
      return `Corner to ${team(e.team)}. ${n(a)} goes over to take it.`;
    case 'penalty':
      return pick([`${n(b)} goes past ${n(a)} into the box... and goes down! The referee points to the spot!`, `${n(a)} lunges at ${n(b)} inside the area. Penalty!`]);
    case 'injury':
      return `🚑 ${n(a)} is down and receiving treatment. It doesn't look good. (out for ${e.injuryGames} game${e.injuryGames === 1 ? '' : 's'})`;
    case 'sub':
      return `🔁 ${team(e.team)} change: ${n(a)} replaces ${n(e.subOut)}.`;
    case 'dribble':
      return pick([`${n(a)} drops a shoulder and leaves ${n(b)} behind.`, `${n(a)} skips past ${n(b)} and drives on.`, `Lovely feet from ${n(a)}, who beats ${n(b)}.`]);
    case 'shot':
    case 'goal':
      return shotLine(m, e, n, rng);
  }
  return null;
}

/** A save that went out for a corner: the keeper didn't hold it. */
function behindForCorner(m: Match, e: MatchEvent): boolean {
  const end = e.tEnd ?? e.t;
  if (end == null) return false;
  return m.events.some((x) => x.kind === 'corner' && x.team === e.team && x.t != null && x.t >= end && x.t - end < 3);
}

function shotLine(m: Match, e: MatchEvent, n: (id?: string) => string, rng: Rng): string {
  const s = e.shot!;
  const shooter = n(e.players[0]);
  const creator = s.assist ? n(s.assist) : e.players[1] && s.outcome !== 'saved' && s.outcome !== 'blocked' ? n(e.players[1]) : e.players.length > 2 ? n(e.players[1]) : null;
  const other = e.players[e.players.length - 1];
  const keeper = s.outcome === 'saved' ? n(other) : '';
  const blocker = s.outcome === 'blocked' ? n(other) : '';
  const setup: Record<string, string[]> = {
    open_play: [`${creator ?? 'A neat pass'} finds ${shooter}, who sets himself and shoots.`, `${shooter} takes the ball from ${creator ?? 'a team-mate'} and goes for goal.`],
    through_ball: [`${creator ?? 'A clever pass'} threads it through for ${shooter}, who is clean through on goal.`, `${creator ?? 'Someone'} spots the run and slides ${shooter} in behind.`],
    cutback: [`${creator ?? 'The winger'} gets to the byline and cuts it back to ${shooter} at the edge of the six-yard box.`],
    cross: [`${creator ?? 'A cross'} whips one in from the flank. ${shooter} rises to meet it.`, `The ball is swung in by ${creator ?? 'the full-back'}, and ${shooter} attacks it at the near post.`],
    dribble: [`${shooter} picks it up, beats one, then another, and opens his body to shoot.`, `${shooter} drives at the defence, cuts inside and lets fly.`],
    long_shot: [`The ball sits up for ${shooter} 25 yards out. He tries his luck.`, `${shooter} has space outside the box and hits it.`],
    corner: [`${creator ?? 'The corner'} delivers into the box. ${shooter} gets his head to it.`],
    free_kick: [`${shooter} stands over the free kick... and curls it towards goal.`],
    penalty: [`${shooter} places the ball on the spot. A short run-up...`],
  };
  const lead = rng.pick(setup[s.chance] ?? [`${shooter} shoots.`]);
  let end: string;
  switch (s.outcome) {
    case 'goal':
      end = rng.pick([`⚽ GOAL! ${shooter} scores!`, `⚽ It's in! ${shooter} finds the net!`]);
      end += ` ${m.teams[0].short} ${m.score0At(e)}-${m.score1At(e)} ${m.teams[1].short}`;
      break;
    case 'saved':
      if (behindForCorner(m, e)) { end = rng.pick([`🧤 ${keeper} turns it behind for a corner.`, `🧤 ${keeper} gets a hand to it and pushes it behind!`]); break; }
      end = s.xg >= 0.25 ? rng.pick([`🧤 Brilliant save from ${keeper}!`, `🧤 ${keeper} gets down well and keeps it out!`]) : rng.pick([`🧤 Straight at ${keeper}, who gathers comfortably.`, `🧤 ${keeper} saves.`]);
      break;
    case 'blocked':
      end = rng.pick([`Blocked by ${blocker}.`, `${blocker} throws himself in the way.`]);
      break;
    default:
      end = s.xg >= 0.25 ? rng.pick([`❌ He drags it wide! A big chance gone.`, `❌ Over the bar! He should have done better.`]) : rng.pick([`Wide of the post.`, `It flies over.`, `Off target.`]);
  }
  // '|||' splits the build-up from the outcome so the viewer can reveal the outcome last.
  return `${lead}|||${end}`;
}

export interface FeedLine {
  clock: string;
  importance: number;
  text: string;
  event: MatchEvent;
}

/** Commentary feed. minImportance 1 = the text feed; 2 = highlights only. */
export function commentary(m: Match, minImportance = 1, seed = 7): FeedLine[] {
  const rng = new Rng(seed);
  const out: FeedLine[] = [];
  for (const e of m.events) {
    if (e.importance < minImportance && !['kickoff', 'halftime', 'fulltime'].includes(e.kind)) continue;
    const text = describe(m, e, rng);
    if (text) out.push({ clock: clock(e), importance: e.importance, text: text.replace('|||', ' '), event: e });
  }
  return out;
}
