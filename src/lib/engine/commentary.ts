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

/**
 * Writes the lines of one match, in ledger order. It remembers which wordings it has
 * used and takes one of those it hasn't used for longest, so two events close together
 * never read the same.
 */
export class Narrator {
  private used = new Map<string, number>();
  private n = 0;
  private m: Match;
  private rng: Rng;

  constructor(m: Match, rng: Rng) {
    this.m = m;
    this.rng = rng;
  }

  /** One of the wordings for `key`, from the half of them used longest ago. */
  pick(key: string, opts: string[]): string {
    const at = (i: number) => this.used.get(`${key}:${i}`) ?? -1;
    const oldest = opts.map((_, i) => i).sort((x, y) => at(x) - at(y) || x - y).slice(0, Math.ceil(opts.length / 2));
    // before every wording has been used once, any unused one will do
    const fresh = opts.map((_, i) => i).filter((i) => at(i) < 0);
    const i = this.rng.pick(fresh.length > oldest.length ? fresh : oldest);
    this.used.set(`${key}:${i}`, this.n++);
    return opts[i];
  }

  private name(id: string | undefined) { return id ? this.m.byId.get(id)?.shortName ?? id : 'someone'; }
  private isKeeper(id: string | undefined) { return !!id && this.m.byId.get(id)?.roles[0] === 'GK'; }

  /** A line for the event, or null when it has none. '|||' splits a shot's build-up from its outcome. */
  line(e: MatchEvent): string | null {
    // a name that ends in a dot ("Vini Jr.") at the end of a sentence
    return this.write(e)?.replace(/([^.])\.\.(?!\.)/g, '$1.') ?? null;
  }

  private write(e: MatchEvent): string | null {
    const { m } = this;
    const n = (id: string | undefined) => this.name(id);
    const team = (t: 0 | 1) => m.teams[t].name;
    const [a, b] = e.players;
    const other = team(e.team === 0 ? 1 : 0);

    switch (e.kind) {
      case 'kickoff':
        return `We're under way: ${team(0)} vs ${team(1)}.`;
      case 'halftime':
        return `⏸️ Half-time. ${team(0)} ${m.score0At(e)} - ${m.score1At(e)} ${team(1)}.`;
      case 'fulltime':
        return `🏁 Full-time. ${team(0)} ${m.score[0]} - ${m.score[1]} ${team(1)}.`;
      case 'possession':
        return this.pick('possession', [
          `${team(e.team)} are seeing more of the ball, with ${n(a)} dictating the tempo.`,
          `A patient spell from ${team(e.team)}, ${n(a)} recycling possession in midfield.`,
          `${team(e.team)} keep it, probing for an opening. ${n(a)} is involved in everything.`,
        ]);
      case 'tackle':
        if (this.isKeeper(a)) {
          return b
            ? this.pick('tackle-gk', [`${n(b)} is closing in, but ${n(a)} is off his line and smothers the ball at his feet.`, `${n(a)} rushes out and takes the ball off ${n(b)}'s toes.`])
            : this.pick('tackle-gk1', [`${n(a)} comes off his line and claims the ball.`, `${n(a)} is out quickly to smother it.`]);
        }
        if (b) {
          return this.pick('tackle', [
            `${n(b)} runs at ${n(a)}, who stands him up and takes the ball.`,
            `${n(b)} looks for a way through. ${n(a)} slides in and wins it cleanly.`,
            `${n(b)} shapes to go past ${n(a)}, who reads it and gets a foot in.`,
            `${n(a)} picks his moment and takes the ball off ${n(b)}.`,
            `${n(b)} takes one touch too many, and ${n(a)} nips in.`,
            `Strong from ${n(a)}, who holds ${n(b)} off and comes away with the ball.`,
            `${n(b)} tries to turn, but ${n(a)} is tight to him and wins it back.`,
            `${n(a)} gets across to stop ${n(b)} in his tracks.`,
          ]);
        }
        return this.pick('tackle1', [`${n(a)} reads it early and wins the ball back with a firm challenge.`, `Strong tackle from ${n(a)} to stop the move.`, `${n(a)} steps up and wins it for ${team(e.team)}.`, `Good work from ${n(a)}, who wins the ball back.`]);
      case 'interception':
        if (this.isKeeper(a)) {
          return this.pick('cut-gk', [`${n(a)} comes out to claim the ball.`, `${n(a)} reads the pass and gathers it.`, `Too close to ${n(a)}, who picks it up.`]);
        }
        if (b) {
          return this.pick('cut', [
            `${n(b)} tries to thread one through, but ${n(a)} gets across to cut it out.`,
            `${n(b)} looks up for a runner. ${n(a)} anticipates and intercepts.`,
            `A promising move breaks down as ${n(a)} steps in front of ${n(b)}'s pass.`,
            `${n(a)} sees ${n(b)}'s pass coming and picks it off.`,
            `${n(b)} goes for the killer ball. ${n(a)} is in the way.`,
            `Loose from ${n(b)}, and ${n(a)} is on to it.`,
            `${n(b)} can't find a team-mate, and ${n(a)} mops up.`,
            `${n(a)} sticks out a leg to stop ${n(b)}'s pass.`,
          ]);
        }
        return this.pick('cut1', [`${n(a)} steps in to cut out the pass.`, `Good anticipation from ${n(a)}, who intercepts.`, `${n(a)} picks off the pass and ${team(e.team)} have it back.`, `${n(a)} is first to it, and the move is over.`]);
      case 'foul': {
        if (e.advantage) {
          return this.pick('advantage', [
            `${n(a)} catches ${n(b)}, but the referee waves play on.`,
            `Advantage. ${n(b)} is fouled by ${n(a)} and the move carries on.`,
            `${n(a)} takes a swipe at ${n(b)}. Play on, says the referee.`,
            `${n(b)} rides the challenge from ${n(a)}, and the referee lets it go.`,
          ]);
        }
        // importance 1 = a foul in the attacking third; otherwise it is a midfield foul shown for its card.
        if (e.importance >= 1) {
          // pos is on the whole pitch: home attacks towards x = 100
          const x = e.pos ? (e.team === 1 ? e.pos.x : 100 - e.pos.x) : 0;
          const nearBox = !!e.pos && x >= 79 && Math.abs(e.pos.y - 50) < 32;
          const where = nearBox ? 'just outside the box' : 'in the final third';
          return this.pick('foul', [
            `${n(a)} catches ${n(b)} late. Free kick ${where}.`,
            `${n(b)} is brought down by ${n(a)} ${where}.`,
            `${n(a)} gets the wrong side of ${n(b)} and pulls him back. Free kick ${where}.`,
            `${n(b)} is too quick for ${n(a)}, who trips him ${where}.`,
            `The whistle goes: ${n(a)} on ${n(b)}, ${where}.`,
            `${n(a)} dives in on ${n(b)} and gives away a free kick ${where}.`,
          ]);
        }
        return this.pick('foul0', [`${n(a)} clatters into ${n(b)}. Free kick to ${other}.`, `${n(b)} is hauled down by ${n(a)}. The referee blows for a free kick.`, `${n(a)} stops ${n(b)} the hard way. Free kick to ${other}.`, `${n(a)} is late on ${n(b)}, and the referee has seen it.`]);
      }
      case 'yellow':
      case 'red': {
        // Cards always say what they were for: find the foul that caused them.
        const idx = m.events.indexOf(e);
        const foul = m.events.slice(0, idx).reverse().find((x) => (x.kind === 'foul' || x.kind === 'penalty') && x.players[0] === a);
        const on = foul && n(foul.players[1]);
        const why = on ? this.pick('card', [` for a late challenge on ${on}`, ` after bringing down ${on}`, ` for stopping ${on} with a cynical foul`, ` for that one on ${on}`]) : '';
        if (e.kind === 'yellow') return `🟨 ${this.pick('booked', [`${n(a)} goes into the book${why}.`, `Yellow card for ${n(a)}${why}.`, `${n(a)} is booked${why}.`])}`;
        return `🟥 ${n(a)} is sent off${why}! ${team(e.team)} are down to ${m.onPitchAt(e)}.`;
      }
      case 'offside':
        return this.pick('offside', [
          `${n(a)} drifts beyond the last defender a moment too soon. Offside.`,
          `The flag is up. ${n(a)} went too early.`,
          `${n(a)} is in behind, but he's offside.`,
          `${n(a)} strays offside, and the move comes to nothing.`,
        ]);
      case 'corner':
        return this.pick('corner', [
          `Corner to ${team(e.team)}. ${n(a)} goes over to take it.`,
          `${team(e.team)} have a corner, and ${n(a)} will take it.`,
          `${n(a)} places the ball by the flag. Corner to ${team(e.team)}.`,
          `Behind for a corner. ${n(a)} waves the big men forward.`,
          `${team(e.team)} win a corner. ${n(a)} jogs across.`,
        ]);
      case 'penalty':
        return this.pick('penalty', [
          `${n(b)} goes past ${n(a)} into the box... and goes down! The referee points to the spot!`,
          `${n(a)} lunges at ${n(b)} inside the area. Penalty!`,
          `${n(b)} gets there first, ${n(a)} catches him, and it's a penalty!`,
        ]);
      case 'injury':
        return `🚑 ${n(a)} is down and receiving treatment. It doesn't look good. (out for ${e.injuryGames} game${e.injuryGames === 1 ? '' : 's'})`;
      case 'sub':
        return `🔁 ${this.pick('sub', [`${team(e.team)} change: ${n(a)} replaces ${n(e.subOut)}.`, `${n(a)} comes on for ${n(e.subOut)}.`, `${n(e.subOut)} makes way for ${n(a)}.`])}`;
      case 'dribble':
        return this.pick('dribble', [
          `${n(a)} drops a shoulder and leaves ${n(b)} behind.`,
          `${n(a)} skips past ${n(b)} and drives on.`,
          `Lovely feet from ${n(a)}, who beats ${n(b)}.`,
          `${n(a)} knocks it past ${n(b)} and is away.`,
          `${n(b)} dives in, and ${n(a)} is gone.`,
          `${n(a)} twists one way, then the other. ${n(b)} is beaten.`,
          `Quick feet from ${n(a)}, and ${n(b)} can't live with him.`,
          `${n(a)} rolls ${n(b)} and has grass in front of him.`,
        ]);
      case 'shot':
      case 'goal':
        return this.shot(e);
    }
    return null;
  }

  private shot(e: MatchEvent): string {
    const { m } = this;
    const s = e.shot!;
    const shooter = this.name(e.players[0]);
    const met = s.outcome === 'saved' || s.outcome === 'blocked';
    const madeBy = s.assist ?? (met ? (e.players.length > 2 ? e.players[1] : undefined) : e.players[1]);
    const creator = madeBy ? this.name(madeBy) : null;
    const last = this.name(e.players[e.players.length - 1]);
    const headed = s.chance === 'cross' || s.chance === 'corner';

    // With a creator the line says who made it; without one, only what the shooter did.
    const setup: Record<string, [string[], string[]]> = {
      open_play: [
        [`${creator} finds ${shooter}, who sets himself and shoots.`, `${shooter} takes the ball from ${creator} and goes for goal.`, `${creator} rolls it into the path of ${shooter}.`, `Neat from ${creator}. ${shooter} has a sight of goal.`, `${creator} lays it off, and ${shooter} hits it first time.`, `${shooter} is picked out by ${creator} and pulls the trigger.`],
        [`${shooter} finds a yard of space and shoots.`, `It drops to ${shooter}, who goes for goal.`, `${shooter} is first to the loose ball and hits it.`, `${shooter} makes room for himself and shoots.`],
      ],
      through_ball: [
        [`${creator} threads it through for ${shooter}, who is in behind.`, `${creator} spots the run and slides ${shooter} in.`, `One pass from ${creator}, and ${shooter} is through.`, `${shooter} goes beyond the last man, and ${creator} finds him.`, `${creator} splits the defence. ${shooter} is on to it.`],
        [`${shooter} gets in behind the defence.`, `${shooter} is through, with only the keeper to beat.`],
      ],
      cutback: [
        [`${creator} gets to the byline and cuts it back to ${shooter}.`, `${creator} pulls it back from the line, and ${shooter} arrives to meet it.`, `${creator} looks up and picks out ${shooter} near the spot.`, `Low from ${creator}, back across the box to ${shooter}.`],
        [`It's pulled back across the box to ${shooter}.`, `${shooter} arrives late in the box and meets it.`],
      ],
      cross: [
        [`${creator} whips one in from the flank. ${shooter} rises to meet it.`, `The ball is swung in by ${creator}, and ${shooter} attacks it.`, `${creator} hangs it up for ${shooter} in the middle.`, `Early ball from ${creator}. ${shooter} gets across his man.`, `${creator} stands one up at the far post, and ${shooter} is there.`],
        [`The cross comes in, and ${shooter} rises to meet it.`, `${shooter} gets up highest in the box.`],
      ],
      dribble: ((solo) => [solo, solo])([
        `${shooter} drives at the defence, cuts inside and lets fly.`, `${shooter} takes his man on, gets half a yard and shoots.`, `${shooter} carries it forward himself and goes for goal.`,
        `${shooter} slips his marker and opens his body to shoot.`, `Still ${shooter}, into the gap... and he shoots.`, `Nobody closes ${shooter} down, so he keeps going and shoots.`,
      ]),
      long_shot: ((far) => [far, far])([
        `The ball sits up for ${shooter} from distance. He tries his luck.`, `${shooter} has space outside the box and hits it.`, `${shooter} looks up from range. Why not?`, `${shooter} lets one go from a long way out.`, `Nobody goes to ${shooter}, who has a crack from distance.`,
      ]),
      corner: [
        [`${creator} delivers into the box. ${shooter} gets his head to it.`, `${creator}'s corner is a good one, and ${shooter} is up for it.`, `${shooter} loses his marker and meets ${creator}'s delivery.`, `In it comes from ${creator}. ${shooter} climbs above everyone.`],
        [`The corner isn't cleared, and ${shooter} gets to it first.`, `${shooter} rises in a crowded box.`],
      ],
      free_kick: ((kick) => [kick, kick])([
        `${shooter} stands over the free kick... and curls it towards goal.`, `${shooter} takes a few steps and goes for goal.`, `Up and over the wall from ${shooter}...`,
      ]),
      penalty: ((spot) => [spot, spot])([
        `${shooter} waits for the whistle. A short run-up...`, `${shooter} against the keeper. Here he comes...`, `Everyone holds their breath. ${shooter} steps up...`,
      ]),
    };
    const [made, alone] = setup[s.chance] ?? [[`${shooter} shoots.`], [`${shooter} shoots.`]];
    const lead = creator ? this.pick(`up:${s.chance}`, made) : this.pick(made === alone ? `up:${s.chance}` : `up1:${s.chance}`, alone);

    let end: string;
    switch (s.outcome) {
      case 'goal':
        end = `⚽ ${this.pick('goal', [`GOAL! ${shooter} scores!`, `It's in! ${shooter} finds the net!`, `GOAL! ${shooter} makes no mistake!`, `GOAL! That's ${shooter}'s!`])}`;
        end += ` ${this.standing(e)}${m.teams[0].short} ${m.score0At(e)}-${m.score1At(e)} ${m.teams[1].short}`;
        break;
      case 'saved':
        if (behindForCorner(m, e)) end = `🧤 ${this.pick('save-corner', [`${last} turns it behind for a corner.`, `${last} gets a hand to it and pushes it behind!`, `${last} tips it past the post!`])}`;
        else if (s.chance === 'penalty') end = `🧤 ${this.pick('save-pen', [`Saved! ${last} guesses right!`, `${last} keeps it out! What a moment!`])}`;
        else if (s.xg >= 0.25) end = `🧤 ${this.pick('save-big', [`Brilliant save from ${last}!`, `${last} gets down well and keeps it out!`, `${last} stands tall and denies him!`, `Somehow ${last} gets something on it!`])}`;
        else end = `🧤 ${this.pick('save', [`Straight at ${last}, who gathers comfortably.`, `${last} saves.`, `${last} is behind it all the way.`, `No trouble for ${last}.`, `${last} holds on.`, `${last} is equal to it.`])}`;
        break;
      case 'blocked':
        end = this.pick('block', [`Blocked by ${last}.`, `${last} throws himself in the way.`, `${last} gets a body in front of it.`, `It hits ${last}.`, `${last} closes him down and blocks.`, `Good defending: ${last} takes the sting out of it.`]);
        break;
      default:
        if (s.chance === 'penalty') end = `❌ ${this.pick('miss-pen', [`He's missed it!`, `Off target! He can't believe it!`])}`;
        else if (s.xg >= 0.25) end = `❌ ${this.pick('miss-big', [`Off target! A big chance gone.`, `He's missed! He should have done better.`, `He can't keep it down, and that was a real chance.`, `What a let-off for ${m.teams[e.team === 0 ? 1 : 0].name}!`])}`;
        else if (headed) end = this.pick('miss-head', [`He can't direct it.`, `The header is off target.`, `He gets there, but can't turn it in.`]);
        else end = this.pick('miss', [`Off target.`, `He doesn't trouble the keeper.`, `Not close enough.`, `He gets it all wrong.`, `That one's off target.`, `The keeper lets it go.`]);
    }
    // '|||' splits the build-up from the outcome so the viewer can reveal the outcome last.
    return `${lead}|||${end}`;
  }

  /** What a goal means: his second or third, or how the match now stands. */
  private standing(e: MatchEvent): string {
    const { m } = this;
    let mine = 0;
    for (const x of m.events) {
      if (x.kind === 'goal' && x.players[0] === e.players[0]) mine++;
      if (x === e) break;
    }
    if (mine === 3) return 'A hat-trick! ';
    const own = e.team === 0 ? m.score0At(e) : m.score1At(e), theirs = e.team === 0 ? m.score1At(e) : m.score0At(e);
    const us = m.teams[e.team].name;
    if (own === theirs) return `${us} are level. `;
    if (own === theirs + 1 && theirs > 0) return `${us} are ${this.wasAhead(e) ? 'back ' : ''}in front. `;
    if (own < theirs) return `${us} have one back. `;
    if (mine === 2) return `His second of the match. `;
    return '';
  }

  /** Whether the scoring side had already led in this match. */
  private wasAhead(e: MatchEvent): boolean {
    const g = [0, 0];
    for (const x of this.m.events) {
      if (x === e) break;
      if (x.kind === 'goal') g[x.team]++;
      if (g[e.team] > g[e.team === 0 ? 1 : 0]) return true;
    }
    return false;
  }
}

/** A save that went out for a corner: the keeper didn't hold it. */
function behindForCorner(m: Match, e: MatchEvent): boolean {
  const end = e.tEnd ?? e.t;
  if (end == null) return false;
  return m.events.some((x) => x.kind === 'corner' && x.team === e.team && x.t != null && x.t >= end && x.t - end < 3);
}

export interface FeedLine {
  clock: string;
  importance: number;
  text: string;
  event: MatchEvent;
}

/** Commentary feed. minImportance 1 = the text feed; 2 = highlights only. */
export function commentary(m: Match, minImportance = 1, seed = 7): FeedLine[] {
  const narrator = new Narrator(m, new Rng(seed));
  const out: FeedLine[] = [];
  for (const e of m.events) {
    if (e.importance < minImportance && !['kickoff', 'halftime', 'fulltime'].includes(e.kind)) continue;
    const text = narrator.line(e);
    if (text) out.push({ clock: clock(e), importance: e.importance, text: text.replace('|||', ' '), event: e });
  }
  return out;
}
