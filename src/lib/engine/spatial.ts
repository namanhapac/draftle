// DRAFTLE spatial match engine.
//
// Every player and the ball have a real position on a 105 x 68 m pitch, updated
// every 0.25 s of match time. Off the ball, players move toward targets that
// come from the team's shape, tactics and what is happening around them
// (support angles, runs in behind, pressing, marking). On the ball, the
// carrier picks an action (pass, through ball, cross, carry, shot, clearance)
// by weighing what is actually on the pitch: passing lanes, pressure, space
// and shot quality. Outcomes are drawn when the action starts, so the ball's
// path, the interceptor's run and the keeper's dive all show the same result.
//
// Everything that matters is written to the same event ledger as before, so
// stats, ratings, commentary and the consistency checks work unchanged. Each
// tick is also recorded as a frame for the pitch viewer.

import type { ChanceType, Competition, CornerPlan, MatchEvent, MatchOptions, Mentality, Player, PlayerMatchState, Role, SetPieceTakers, ShotOutcome, Slot, Tactics, TeamSheet } from './types.ts';
import { Rng } from './rng.ts';
import { FORMATIONS, roleFit, roleOffset, slotBaseY } from './formations.ts';
import { attrOf, FAMILIARITY_WEIGHT, groupOf, type AnyAttr } from './attributes.ts';
import { talkLine, type TalkTone } from './talks.ts';
import { slotScore } from './selection.ts';
import { SEASON, shapeKnown } from './season.ts';
import { dutyMods, lean, validDuty, type DutyMods } from './duties.ts';
import { chemistryMultiplier, teamLinks, type LinkInfo } from './chemistry.ts';
import type { Counters } from './engine.ts';
import type { Trait } from './traits.ts';
import { BALL, airTime, dipFor, groundSpeedFor, groundTime, loftFor, predict, speedOf, stepBall, type BallState, type PathPoint } from './ball.ts';

export const W = 105;
export const H = 68;
export const DT = 0.25; // seconds per tick
const GOAL_HALF = 3.66;

/** Tunable numbers for the spatial engine. */
export const SPATIAL = {
  homeBoost: 1.03,
  chemistryInfluence: 1,
  formPerPoint: 0.02, // live form (-3..+3) is worth up to +-6% on every attribute
  // Balance: attributes are pulled toward attrPivot before use, so a squad of
  // 90-rated stars still beats a 76-rated XI most of the time but not 5-0 every
  // week. 1 = raw attributes, 0 = everyone equal.
  attrSpread: 0.6,
  attrPivot: 13,
  // Each team gets a seeded "on the day" multiplier (normal, this std dev) so
  // upsets happen and matches between similar sides feel open.
  dayVariance: 0.03,
  splitShrinkMatches: 15,
  splitPerRatingPoint: 0.1,
  redCardPenalty: 0.07,
  maxSubs: 5,
  // Decisions
  reaction: [0.45, 1.1] as [number, number], // seconds before a new carrier acts
  noise: 0.008, // decision noise (scaled by 1.4 - mental/20)
  lossWeight: 1.0,
  turnoverCost: 0.012, // extra cost of giving the ball away (counter-attack danger)
  safetyFirst: 0.02, // how much a side set up to defend prefers getting it clear over playing out
  shotBias: 1.2,
  // Passing
  passSpeed: 14, // m/s base for ground passes (+0.25 per creativity point)
  loftSpeed: 19,
  passErrPerM: 0.002, // inaccuracy per metre (scaled by 1.35 - creativity/20)
  interceptMax: 0.9,
  interceptSharp: 5,
  reachReact: 0.3,
  /** How far ahead of a runner (share of his top-speed distance over the flight) a ball into space is played. */
  runOnto: 0.75,
  /** Metres of space behind the opposing line that send forwards running in behind from deep. */
  spaceRun: 31,
  // Duels
  challengeRate: { low: 0.8, mid: 1.0, high: 1.3 } as Record<string, number>,
  /** From spatial-0.13 a low press tackles as readily as any side once the ball is in its zone. */
  challengeRate2: { low: 1.0, mid: 1.0, high: 1.3 } as Record<string, number>,
  /** How often a defender chasing from behind tries a tackle, against one goal-side of the man. */
  chaseTackle: 0.35,
  foulPerChallenge: 0.13,
  tackleBias: 0.25, // even players: the attacker wins about 45% of take-ons, as in top leagues
  yellowPerFoul: 0.12,
  straightRedPerFoul: 0.0015,
  // Shots
  finishSlope: 0.045,
  keeperSlope: 0.035,
  blockPer: 0.42,
  // Fatigue
  fatigue: 0.0125,
  injuryPerSecond: 0.24 / 5400,
  // Shape
  press: {
    trigger: { low: 9, mid: 15, high: 24 } as Record<string, number>,
    trigger2: { low: 15, mid: 15, high: 24 } as Record<string, number>, // spatial-0.13: a low press engages in its zone like anyone
    zone: { low: 42, mid: 68, high: 105 } as Record<string, number>, // own-frame x up to which we press
  },
  lineHeight: { deep: 21, normal: 29, high: 37 } as Record<string, number>,
  lineHeight2: { deep: 24, normal: 29, high: 37 } as Record<string, number>,
  /** Deepest a back line stands (m from goal) before the ball comes in. */
  lineFloor: 22,
  // Out of possession: how far apart the lines stand (x role offsets) and how
  // wide the block spreads, by pressing instruction.
  blockScale: { low: 0.6, mid: 0.72, high: 0.8 } as Record<string, number>,
  blockWidth: { low: 0.66, mid: 0.74, high: 0.78 } as Record<string, number>,
  // A ball played in behind: defenders facing the play need this long (s) to
  // turn before they can sprint back, less for good readers of the game.
  turn: [0.2, 0.55] as [number, number],
  /** Longest delay (s) for players caught upfield when the ball is lost, at balanced risk. */
  commitLag: 0.6,
  widthMul: { narrow: 0.82, normal: 0.95, wide: 1.08 } as Record<string, number>,
  tempo: { slow: 1.35, normal: 1, fast: 0.72 } as Record<string, number>,
  mentality: {
    // counter: how eagerly forwards break the moment the ball is won back.
    // push: how far the team pushes on with the ball (from spatial-0.13 the
    // line instruction is out of possession only). defend: focus without the ball.
    defensive: { attack: 0.92, defend: 1.05, line: -4, push: -4, runs: 0.75, shot: 0.9, fatigue: 0.95, counter: 1.35, risk: 0.8 },
    balanced: { attack: 1, defend: 1, line: 0, push: 0, runs: 1, shot: 1, fatigue: 1, counter: 1, risk: 1 },
    attacking: { attack: 1.07, defend: 0.95, line: 4, push: 4, runs: 1.3, shot: 1.1, fatigue: 1.08, counter: 0.85, risk: 1.3 },
  } as Record<Mentality, { attack: number; defend: number; line: number; push: number; runs: number; shot: number; fatigue: number; counter: number; risk: number }>,
  // Confidence swings. Kicks are added on events and fade back to zero with
  // a time constant of `fade` seconds; `effect` is the most a full swing moves
  // a nervy player's attributes. chase/protect: how far the scoreline late on
  // pulls a side toward attacking (behind) or defensive (ahead).
  momentum: {
    fade: 360,
    effect: 0.05,
    kick: { goal: 0.45, conceded: 0.35, onTarget: 0.06, bigChance: 0.05, save: 0.05, duel: 0.012 },
    chase: 0.55,
    protect: 0.35,
    // Half-time talks: confidence a talk gives, by tone and scoreline. A line
    // in the manager's own voice lands harder; a borrowed one rings hollow.
    talk: {
      behind: { calm: 0.05, encourage: 0.2, demand: 0.3, praise: -0.15, gamble: 0.35 },
      level: { calm: 0.1, encourage: 0.2, demand: 0.15, praise: 0.05, gamble: 0.05 },
      ahead: { calm: 0.15, encourage: 0.05, demand: -0.1, praise: 0.2, gamble: -0.2 },
    } as Record<'behind' | 'level' | 'ahead', Record<TalkTone, number>>,
    inCharacter: 1.5,
    outOfCharacter: 0.7,
  },
  pressingFatigue: { low: 0.85, mid: 1, high: 1.7 } as Record<string, number>,
  /** spatial-0.13: a pressing side runs harder all game, with the ball too (counter-pressing, pushing up). */
  pressingIntensity: { low: 0.9, mid: 1, high: 1.5 } as Record<string, number>,
  // Dead-ball time (seconds) before a restart is taken.
  /** Most a wall blocks of direct free kicks (spatial-0.12 set pieces). */
  wallBlock: 0.26,
  /** Physical ball (spatial-0.14): strike error, touches and keepers. */
  ball: {
    /** Pass direction error (radians) at skill 7, no pressure; less for better passers. */
    passYaw: 0.06,
    /** Pass pace error (share of speed). */
    passPace: 0.07,
    maxPass: 27,
    /** Ground pass speed on arrival (m/s) is this plus 0.4 per metre: firm to feet. */
    arrive: 6,
    /** A passer's read of an interception: most a defender who gets there first cuts out, how sharply that falls with time behind the receiver (per s), and the even point. */
    cutMax: 0.85,
    cutSharp: 5,
    cutBias: -0.5,
    /** Shot direction error (radians) at skill 7. */
    shotErr: 0.35,
    /** Shots are aimed this far inside a post, plus up to aimSpread more (m). */
    aimInset: 0.35,
    aimSpread: 1.0,
    /** Keeper's time to read a shot (s) at 12 goalkeeping; dive speed (m/s). */
    gkReact: 0.2,
    gkDive: 4.2,
    /** Chance an unready player gets a leg to a ball passing through his reach, before its speed. */
    reflex: 0.8,
    /** Extra reach (m) of a player going for a ball he expects. */
    prepReach: 0.4,
    /** Share of his normal reach a player has for a ball he wasn't expecting. */
    reflexReach: 0.7,
    /** Time (s) to read a ball played by someone else, at 10 anticipation. */
    read: 0.38,
    /** Chance a pass hits a man standing right in its way next to the passer (0.15 decision model's estimate). */
    passBlock: 0.8,
    /** Share of that time a defender in his own box needs for a cross. */
    boxRead: 0.5,
    /** How far a defender stretches to block a shot he has seen coming (m). */
    lunge: 0.9,
    /** Chance a defender stretching for a shot within that reach gets something on it. */
    blockReach: 0.6,
    /** Distance (m) at which a nearby opponent contests a ball in the air / on the ground. */
    contestAir: 2.0,
    /** Edge (attribute points) a defender facing an aerial ball has over the man in front of him. */
    defAir: 1.5,
    contestGround: 1.1,
    /** Control: added to the touch score (higher = cleaner first touches). */
    control: 0.8,
  },
  /**
   * Decision model (spatial-0.15): every player off the ball weighs his jobs.
   * These are what the jobs are worth and what leaving his zone costs; the
   * tactics pick which of them a side leans on. Nothing here targets a stat.
   */
  brain: {
    /**
     * What having the ball is worth, and what losing it costs: our xG minus theirs over the next minute, measured in the
     * engine's own matches (60 of them) from every time a player had it or lost it, by how far up the pitch (share of its
     * length, squared) and the chance from there; after: the same for having just shot (rebounds and corners against their
     * break). Measured again with players using these numbers, they come out much the same (0 to 0.003, 0.016 to 0.026, 0.75 to 0.78).
     */
    worth: { base: 0.003, up: 0.02, chance: 0.75, loss: 0.035, lossBase: -0.001, after: 0.005 },
    /**
     * Facing the play: he can play what is within free (radians) of the way he faces; past that he turns first, at rate[0]
     * plus rate[1] times his touch and quickness (rad/s). open: how far he can open his body to the pitch as it arrives with
     * nobody near. A man closing in at close (m/s) can get to him while he turns, and then takes it off him this often (lose).
     */
    turn: { free: 1.3, rate: [1.5, 2] as [number, number], open: 1, close: 4, lose: 0.5 },
    /** Ways (radians from straight ahead) he can take the ball. */
    ways: [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.7, -2.7],
    /** Holding on to it: for how long (s), and the risk of losing it with a man right on him. */
    hold: { time: 0.6, lose: 0.35 },
    /**
     * How fast (m/s) a keeper covers the last of his reach in a dive. Measured in the lab, goalkeepers took about 1.0 s from
     * the signal to the ball in a full-length dive, reaction included (Ibrahim et al. 2019, PMC7739625).
     */
    gkDive: 2.65,
    /** At full stretch (m from where he stood) a keeper only gets fingers to it: it keeps this share of its pace and goes round the post or over. */
    tip: { from: 1.5, keep: [0.5, 0.8] as [number, number] },
    /** A defender this close (m) to his own goal line, running back at it (m/s) or with a man this near him, puts it behind rather than across his own box. */
    behind: { line: 14, back: 1.5, man: 2 },
    /** A cross is there to be headed or hit first time, not brought under control, and players judge it that way. */
    crossFirst: true,
    /**
     * Strike error (radians, times 1.35 minus skill out of 20). Players shooting a dead ball at a cross 11 m away missed it by 0.93 m
     * on average (PeerJ 20806), about 0.067 rad each way, as much up and down as sideways. `open` is how much worse it is with
     * a moving ball in play, and `wall` with a free kick bent over a wall (inferred from 264 of them worth 16 xG in the Premier
     * League in 2023-24, Opta). No lab figure exists for `open`, so it is inferred from how many unblocked shots miss in the Premier League.
     */
    strike: { err: 0.09, open: 5, wall: 2.5 },
    /**
     * What a finisher adds to a shot in open play (0.23): his error shrinks by up to `edge` for the best and grows by as much for
     * the worst, level at skill `at`, most of it within `span` points. Between the best and the worst tenth of regular forwards
     * real scoring from the same chances differs by about 32% (occasionalinference.substack.com, "Does finishing skill matter in
     * soccer?"); it was 21% here.
     */
    finish: { at: 14.4, span: 1.5, edge: 0.08 },
    /** A shot already this far (m) off the target strays only by `keep` of what is left: it misses just the same, not by half the pitch. */
    wild: { free: 2, keep: 0.35 },
    /** Carrying it, he reads this far ahead (s) whether a defender will be in his way, and decides again if so. */
    lookUp: 0.5,
    /** Which way to carry it counts as one choice against each pass, so nine ways to dribble don't make a dribble nine times as likely. */
    oneCarry: true,
    /** A keeper facing a penalty commits to a side this long (s) before the kick. */
    penaltyEarly: 0.15,
    /** How long (s) the ball is out of play. Averages measured in the Premier League (Opta, 2025-26 and 2026-27): throw-ins 17.8, goal kicks 30.4, corners 36, free kicks 33, a stoppage with a substitution 73.6. */
    restart: { throw: [12, 23.5], goalkick: [23, 38], corner: [28, 44], freekick: [22, 44], sub: [55, 80] } as Record<string, [number, number]>,
    /**
     * How high the back line wants to hold (m from own goal), by line instruction. At the 2022 World Cup lines stood 38 m out in a
     * mid block and 18 m in a low one, with little between teams (Kinesiology 2024, article 26954): how deep a side sits has
     * more to do with where the ball is than with taste, so the instructions are not far apart.
     */
    line: { deep: 25, normal: 31, high: 37 } as Record<string, number>,
    /** Lowest it drops: just outside the six-yard box. */
    lineMin: 7,
    /** Distance the line keeps behind the ball: an unpressed carrier can hit it over, a pressed one can't, a ball in the air or loose is somewhere between. */
    gap: { free: 17, pressed: 9, loose: 13 },
    /** How often (s) the back line re-reads where to stand. */
    lineEvery: 0.5,
    /** Distance (m) from back line to front line of the block, by pressing. */
    depth: { low: 22, mid: 28, high: 36 } as Record<string, number>,
    /**
     * How long the whole block is (m), deepest man to striker. Measured at the 2022 World Cup: 27 m in a mid block (FIFA Training
     * Centre), and 28 m in a low one (Kinesiology 2024, article 26954).
     */
    blockLength: 28,
    /** How far the block slides toward the ball's side, and how wide it spreads. */
    shift: 0.5,
    width: 0.66,
    /** Cost of leaving one's zone for a job, per metre: a share of the threat of the opponents near it, plus a little of what the ball there would be worth. */
    leave: 0.05,
    leaveBase: 0.15,
    /** How much a team-mate whose zone overlaps makes it cheaper to leave: a spare centre back can step out, one of a pair can't. */
    spare: 1,
    /** Discipline by line, and how pressing loosens it for the front players. */
    discipline: { DEF: 1.35, MID: 1, ATT: 0.7 } as Record<string, number>,
    discPress: { low: 1.35, mid: 1, high: 0.7 } as Record<string, number>,
    discMent: { defensive: 1.15, balanced: 1, attacking: 0.9 } as Record<Mentality, number>,
    /** How far (m) from his zone a man will go to pick someone up or guard a spot, by line. */
    zoneR: { DEF: 13, MID: 16, ATT: 18 } as Record<string, number>,
    /** What closing down the carrier is worth (share of his threat) inside the side's pressing zone, by pressing, and outside it. */
    press: { low: 1, mid: 1, high: 1.1 } as Record<string, number>,
    pressOut: 0.6,
    /** A second man in, to trap him on the touchline or to swarm him in our third. */
    press2: { low: 0.15, mid: 0.25, high: 0.5 } as Record<string, number>,
    press2Own: 0.5,
    /** Cover behind the presser. */
    cover: 0.45,
    /** Squeezing the space round the ball (a block defending the ball's zone rather than men), by pressing, plus more for a defensive mentality. */
    squeeze: { low: 0.5, mid: 0.35, high: 0.2 } as Record<string, number>,
    squeezeDef: 0.15,
    /** Share of a man's threat that picking him up takes away. */
    mark: 0.7,
    /** A passer weighs what the man he passes to could do there with the defenders round him, as he does for himself on the ball. */
    seeMarkers: true,
    /**
     * A free kick is shot at goal when that beats putting it in the box, worth about 0.033 xG (StatsBomb open data: 3.3 xG per 100
     * corners, davidcarr.me/sports/corners). Real sides shoot from about one in five in the final third (Opta, 2022-23).
     */
    freeKickIn: 0.033,
    /** How long (s) after a pass is struck the other side sees where it is going and somebody sets off to close the receiver. */
    readPass: 0.2,
    /** The screen in front of the back line: what holding a spot in it is worth (share of what the ball there would be), how far ahead of the line and apart (m) the spots are, and how near the ball has to be. */
    screen: { worth: 1, ahead: 5, apart: 7, from: 60 },
    /** A man holding a spot takes whoever comes within this many metres of it with nobody on him, once he is this close (m) to our goal. */
    pickUp: { within: 9, from: 40 },
    /** How much running (m, both men together) a swap of jobs has to save for two defenders to make it. */
    swap: 3,
    /** How much nearer (m) to the carrier another man has to be for the one closing him to hand him over. */
    handOver: 2,
    /** How far a marker leans into the passing lane instead of goal-side, by pressing (aggressive sides look to intercept). */
    lane: { low: 0.6, mid: 0.6, high: 0.6 } as Record<string, number>,
    /** Extra threat of a man already running in behind. */
    runBonus: 1.2,
    /** What a spot in the box is worth to guard, as a share of the chance it would give. */
    zone: 0.3,
    /** Bonus for sticking with the job one already has (share of its value). */
    stick: 0.6,
    /** Thinking: seconds between re-reads (the top end shorter for better decision makers). */
    think: [0.7, 1.4] as [number, number],
    /** A run in behind: worth making when what it could bring beats this (energy, shape). */
    runCost: 0.006,
    /** Defenders closing the carrier aim where he will be this many seconds on, not where he is. */
    lead: 0.5,
    /** Room in front of a receiver: he carries on until a defender is this close, gaining this share of the room. */
    space: { meet: 5, carry: 0.6 },
    /** Staying home in possession: at most this many of their men left up are picked up one for one. */
    outlets: 3,
    /** How much further up than his place in the shape a full back counts when deciding who stays (far side, ball side). */
    fullBack: [2, 12] as [number, number],
    /** Joining the attack: how far beyond the ball (m) a player from deeper looks for a spot. */
    join: [-5, 3, 10],
    /** What being caught beyond the ball is worth avoiding, per metre, at balanced risk. */
    expose: 0.1,
    /** What each metre away from his place in the shape costs a player looking for space. */
    stray: 0.06,
    /** What each metre he has to run to get up there costs him. */
    runUp: 0.02,
    /** Numbers round the ball: a mate counts if he can be within reach (m) behind it in time at this pace (m/s); one of us for this share of theirs is an even attack; the range it can scale the worth of a spot by. */
    numbers: { reach: 14, pace: 6, share: 0.6, range: [0.4, 1.4] as [number, number] },
    /** Pace (m/s) of a carrier with nobody on him and nothing to break into, by tempo. */
    jog: { slow: 3, normal: 3.6, fast: 4.6 } as Record<string, number>,
    /** From this far up (m) with the ball the side sorts out who stays home, and how much higher than the back line the defenders who don't then play. */
    restFrom: 25,
    stepUp: 14,
    /** Holding the width where the shape has no winger: how far from the middle (m), and how far ahead of the ball. */
    wing: { out: 25, ahead: 5 },
    /** With this many of them or fewer between the ball and their goal, the attack is a break. */
    breakAt: 6,
    /** Room (m) in front of a man who gets it on a break for his first touch to be forward. */
    stride: 5,
    /** Letting a pass come instead of running back to it: how long (s) before their first man could get there he must have it, and the longest he waits. */
    letRun: { margin: 0.5, wait: 1.5 },
    /** Spots in the box are guarded once the ball is this close (m), fully from 10 m nearer. */
    boxFrom: 30,
    /** A job is as good as done within the first seconds of running (reach[0]); each second past that costs this share (reach[1]). */
    reach: [1.5, 0.5] as [number, number],
    /** A marker reads his man's movement this far ahead (s): standing, and running in behind. */
    markLead: [0.3, 0.9] as [number, number],
    /** Keeping the ball or giving it up (spatial-0.16). */
    ball: {
      /** What still having the ball afterwards is worth on top of what the spot is worth, by tempo. */
      keep: { slow: 0.012, normal: 0, fast: -0.004 } as Record<string, number>,
      /** The same, per point of appetite for risk under balanced (a defensive side: 0.2). */
      keepRisk: 0.015,
      /** What each metre upfield is worth to a side that sits back, per point of risk under balanced. */
      direct: 0.0008,
      /** Closing down a carrier outside the pressing zone, by pressing. */
      pressOut: { low: 0.4, mid: 0.6, high: 1 } as Record<string, number>,
      /** A side that sits back clears it from this much further up (m), and with a man this much further off (m), per point of risk under balanced. */
      clear: [40, 15] as [number, number],
      /** Appetite for risk and runs of a side that sits back, in the first seconds after winning the ball, and how long (s) those last. */
      breakOut: 1.3,
      breakFor: 8,
      /** How far up (m) a side that sits back still wants it away. */
      sitTo: 60,
      /** Focus without the ball (tackling, marking, reading the game): a side that gives the ball up gets this back for it. */
      focus: { defensive: { defend: 1.12 }, balanced: { defend: 1 }, attacking: { defend: 0.95 } } as Record<Mentality, { defend: number }>,
    },
    // 0.17: how much skill on the ball tells. All of it is measured from a good first-division player (`at`, on the
    // scale attributes have in play), so matches between such sides play as before.
    tech: {
      at: 13.9,
      /** Passing error shrinks (grows) by this share per point of passing above (below) that. */
      strike: 0.15,
      /** Being closed down spoils his pass and his touch less (more) by this share per point of composure. */
      calm: 0.12,
      /** What each point of first touch adds to bringing a ball under control, on top of what it did. */
      touch: 0.1,
      /** How far off (log odds) he can be about whether a pass will get there, and how that shrinks per point of decisions and vision. */
      misread: 0.25,
      read: 0.15,
      /**
       * A side that is better on the ball, and at winning it back, than the other trusts itself to keep it and waits
       * for its moment. What still having it is worth to that side, per point the two are apart, and at most.
       * (Making the weaker side hurry it forward instead cost it too many matches.)
       */
      trust: 0.015,
      trustMax: 0.02,
    },
    // 0.18: midfield had become a pinball machine. Players thought passes were safer than they were (rated 95%, got there
    // 86%), so one in seven was cut out and a side had it for two passes at a time; the Premier League averages 9.5-10.4 s
    // and 3-4 passes a sequence (Opta, 2024-26).
    settle: {
      /** How sure a passer is that a defender who gets there at the same moment cuts it out: most he counts on, and the lean (log odds). */
      cutMax: 0.92,
      cutBias: 1,
      /** What still having the ball afterwards is worth to any side, on top of `ball.keep`. */
      keep: 0.008,
      /** Share of the usual foul chance per challenge: longer spells mean more challenges, and fouls had gone from 21 to 30 a match (the Premier League has about 22). */
      foul: 0.7,
    },
    // 0.18: guarding the box. Ten men sat in front of goal and a third of the shots still came with nobody within 3 m: men
    // stood off as if each were the last one. Half of it comes from a deep line, half from a defensive mentality.
    guard: {
      /** In force with the ball this near our goal (m), fully from 10 m nearer. */
      from: 45,
      /** How much oftener a man with cover behind him goes in for the ball near goal. */
      tackle: 1.5,
      /** How much closer (m) than usual (1.6) the man closing him down gets: within reach of the ball. */
      touch: 0.7,
      /** How much closer (share) markers stand, and how much sooner they look again. */
      tight: 0.4,
      think: 0.5,
      /** How much more (share) closing the man on the ball is worth, and the men and spots round him. */
      close: 0.5,
    },
    // 0.18: where a keeper goes. Before, he was sent after any ball he would reach first, however far from his goal.
    keeper: {
      /** He leaves his line for a loose ball only inside this (m out, m either side of the middle)... */
      area: [14, 16] as [number, number],
      /** ...or, up to this far out (m), when he beats their man to it by this long (s) and none of his own gets there within this (s) of him. */
      sweep: 28,
      ahead: 0.8,
      mate: 0.6,
      /** With defenders between the man on the ball and goal he stands this far out (m) instead of going to meet him. */
      stand: 3.5,
    },
  },
  // 0.19: what makes one player, one referee and one match different from the next. Everything here changes what is
  // tried or how well it is struck; goals and the rest follow.
  tune: {
    foot: {
      /** A man this close (m) on his good side makes him use the other foot. */
      block: 2.2,
      /** How much further a strike strays per star the weaker foot is short of five (three stars are ordinary). */
      stray: 0.1,
      /** A winger on the "wrong" side is this much less use out by the line, per star: he comes inside. */
      wide: 0.05,
      /** How much that error puts him off trying. */
      doubt: 0.4,
    },
    /** How hard the ball bends (rad/s): a cross struck with the inside of the foot swings about 2 m. */
    bend: { cross: 0.07, corner: 0.09, shot: 0.09, freekick: 0.1 },
    /** Traits: how much keener (over 1) or how much truer (under 1). */
    trait: {
      longShot: 1.6, power: 2, curl: 0.93, through: 1.35, long: 1.35, cross: 1.25, takeOn: 1.15, strike: 0.9, air: 1.2, read: 0.05,
      dive: 1.25, diveFoul: 1.2, stand: 0.7, standFoul: 0.75, rough: 1, roughFoul: 1.15, stamina: 0.85, dead: 0.85, sweep: 6, sweepAhead: 0.4, claim: 2.5,
    },
    /** A referee is a draw: how often he blows, how quick he is with a card, how often he waves play on when he can. */
    referee: { whistle: [0.88, 1.12], cards: [0.6, 1.2], advantage: [0.3, 0.7], from: 48, room: 3.5 },
    /** Under pressure near his own line a defender puts it behind sooner than in 0.18 (corners were 3.4 a side; real sides get about 5). */
    behind: { line: 18, back: 1, man: 3 },
    /** Sides nobody is there to manage react to the score from these minutes. */
    react: { chase: 62, allIn: 76, protect: 76, dropOff: 84, legs: 80 },
    /** Where corners go when the manager hasn't said. */
    corners: { mixed: 0.4, near: 0.25, far: 0.23, short: 0.12, pull: 3.5, wait: 7 },
  },
  /** Longest (s) a half goes on after an attacking set piece is taken, while that side keeps the ball. */
  playOut: 15,
  restartDelay: { kickoff: 4, goal: 45, throw: [10, 20], goalkick: [18, 30], corner: [22, 34], freekick: [16, 32], penalty: [35, 50] } as Record<string, number | [number, number]>,
};

type Attr = AnyAttr;
const DEF_FOCUS = new Set<string>(['tackling', 'marking', 'anticipation', 'defending']);
/** What keeping the ball and winning it back come down to. */
const BALL_SKILL: Attr[] = ['passing', 'firstTouch', 'decisions', 'composure', 'tackling', 'marking', 'anticipation', 'acceleration'];
const raw = (p: Player, k: AnyAttr) => attrOf(p.attrs, k);

export interface Body {
  id: string;
  team: 0 | 1;
  idx: number; // roster index (frames)
  player: Player;
  st: PlayerMatchState;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  urgent: boolean;
  task: { x: number; y: number } | null;
  run: { phase: 'hold' | 'go'; y: number; switchAt: number; until: number; overlap: boolean } | null;
  runCooldown: number;
  support: { x: number; y: number } | null;
  supportUntil: number;
  cooldown: number;
  stumble: number;
  /** Caught facing the wrong way (ball played in behind, or lost upfield): turning, not yet sprinting back. */
  turn: number;
  /** Physical ball: can't play it again until then (just struck it, or it came off him). */
  nt: number;
  /** Decision model: the job he is doing off the ball, and when he next re-reads the play. */
  job: string | null;
  think: number;
  /** Decision model: which way he faces with the ball (radians), or null when it doesn't matter (dead ball, keeper holding it). */
  face: number | null;
  /** A short corner has been played: he keeps his place in the box until then, waiting for the cross. */
  stay?: { x: number; y: number; until: number; team: 0 | 1 };
}

/** The ball as last struck, deflected or knocked loose (physical ball). */
interface Kick {
  kind: FlightKind;
  from: Body;
  team: 0 | 1;
  t0: number;
  /** Who it is meant for, if anyone. */
  to: Body | null;
  /** Played to a team-mate (counts as a pass). */
  pass: boolean;
  /** Team-mates beyond the line when it was played. */
  offside: Body[];
  shot: {
    s: Body; xg: number; chance: ChanceType; creator?: Body; minute: number; extra?: number; t0: number;
    pos: { x: number; y: number }; keeper: Body | null; penalty: boolean;
    /** A defender got a touch on it: blocked, unless it still goes in. */
    blocker?: Body;
  } | null;
  log: BallFlight | null;
  corner: boolean;
  /** An opponent has touched it since it was played. */
  oppTouched: boolean;
}

interface Chase {
  b: Body;
  /** Seconds from now to where he meets it. */
  t: number;
  x: number;
  y: number;
  /** Time to spare: he can time his run. */
  slack: number;
}

interface OnPitch {
  player: Player;
  slot: Slot;
  st: PlayerMatchState;
}

export type FlightKind = 'pass' | 'through' | 'long' | 'cross' | 'shot' | 'clear';

type FlightRes =
  | { type: 'receive'; by: Body }
  | { type: 'intercept'; by: Body }
  | { type: 'aerial'; by: Body; attackWon: boolean }
  | { type: 'loose' }
  | { type: 'out'; restart: Omit<Restart, 'at' | 'taker'> }
  | { type: 'offside' }
  | { type: 'shot'; outcome: ShotOutcome; gk?: Body; blocker?: Body; xg: number };

interface Flight {
  kind: FlightKind;
  from: Body;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t0: number;
  dur: number;
  peak: number;
  res: FlightRes;
  corner?: boolean;
}

type RestartKind = 'kickoff' | 'throw' | 'goalkick' | 'corner' | 'freekick' | 'penalty';
interface Restart {
  kind: RestartKind;
  team: 0 | 1;
  x: number;
  y: number;
  at: number;
  taker: Body | null;
  direct?: boolean;
  /** Corners (0.19): where this one is going. */
  plan?: CornerPlan | 'mixed';
}

/** A set piece as the viewer shows it: from the whistle (t0) to the kick (at). */
export interface SetPiece {
  kind: 'freekick' | 'penalty' | 'corner';
  team: 0 | 1;
  /** Free kick close enough to shoot at goal. */
  direct: boolean;
  /** Distance to the goal centre in metres, where the ball was placed. */
  dist: number;
  /** Attacking-frame x (0..105, towards the goal being attacked). */
  ax: number;
  t0: number;
  at: number;
  taker: string | null;
}

/** A ball flight as the viewer draws it (curve, dip and speed are drawn from these). */
export interface BallFlight {
  kind: FlightKind;
  t0: number;
  dur: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  peak: number;
  /** Shots only. */
  outcome?: ShotOutcome;
}

/** One recorded tick for the viewer. Layout: see FRAME_HEAD. */
export const FRAME_HEAD = 8; // t, ballX, ballY, ballZ, ownerIdx, state(0 owned 1 flight 2 pending 3 dead), poss, minute

const boxes = new WeakMap<PathPoint[], [number, number, number, number]>();
/** The rectangle a predicted path stays inside. */
function boxOf(path: PathPoint[]): [number, number, number, number] {
  let bb = boxes.get(path);
  if (!bb) {
    bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of path) {
      if (p.x < bb[0]) bb[0] = p.x;
      if (p.y < bb[1]) bb[1] = p.y;
      if (p.x > bb[2]) bb[2] = p.x;
      if (p.y > bb[3]) bb[3] = p.y;
    }
    boxes.set(path, bb);
  }
  return bb;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sig = (z: number) => 1 / (1 + Math.exp(-z));
/** Math.hypot for two numbers, worked out the same way to the last bit (stored matches replay exactly), four times as fast. */
function hyp(a: number, b: number): number {
  const x = Math.abs(a), y = Math.abs(b), m = x > y ? x : y;
  if (m === 0) return 0;
  const p = x / m, q = y / m;
  return Math.sqrt(p * p + q * q) * m;
}

/** Attacking-frame transform (team 0 attacks +x). It is its own inverse. */
const fx = (t: 0 | 1, x: number) => (t === 0 ? x : W - x);
const fy = (t: 0 | 1, y: number) => (t === 0 ? y : H - y);

/** Chance of scoring from a spot (attacking frame), for an ordinary footed shot. */
export function xgAt(x: number, y: number): number {
  const dx = W - x;
  const dy = y - H / 2;
  const d = Math.max(0.5, hyp(dx, dy));
  const a1 = Math.atan2(dy - GOAL_HALF, dx);
  const a2 = Math.atan2(dy + GOAL_HALF, dx);
  const ang = Math.abs(a2 - a1);
  // Fitted to public xG-by-location figures: about 0.4 from 6 m, 0.17 from the
  // penalty spot, 0.08 from 16 m and 0.03 from 25 m, central, before pressure.
  return sig(-1.5 + 1.6 * ang - 0.1 * d);
}

/** How valuable it is to have the ball at a spot (attacking frame). */
function value(x: number, y: number, header = false, open = 1): number {
  const p = x / W;
  // How dangerous having the ball here is (like an expected-threat map): moving
  // it up through midfield is worth something, not only arriving in the box.
  // A ball in the air in the box is worth a header, not a shot on the ground.
  return 0.004 + 0.02 * p * p + 0.04 * p ** 6 + (x > 60 ? 0.7 * xgAt(x, y) * (header ? 0.4 : 1) * open : 0);
}

/** value() as measured in the decision model's own matches (brain.worth). */
function worth(x: number, y: number, header = false, open = 1): number {
  const w = SPATIAL.brain.worth;
  const p = x / W;
  return w.base + w.up * p * p + (x > 60 ? w.chance * xgAt(x, y) * (header ? 0.4 : 1) * open : 0);
}

/** Signed angle from a to b, -pi to pi. */
const angleTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

function inBox(x: number, y: number) {
  return x > W - 16.5 && Math.abs(y - H / 2) < 20.16;
}

export class SpatialMatch {
  readonly teams: [TeamSheet, TeamSheet];
  readonly opts: MatchOptions;
  /** Tactic trade-offs on (spatial-0.13 and later). */
  private readonly v2: boolean;
  /** Physical ball (spatial-0.14 and later). */
  private readonly pb: boolean;
  /** Every player decides off the ball too (spatial-0.15 and later). */
  private readonly br: boolean;
  /** spatial-0.16: tactics decide how much a side wants the ball. */
  private readonly b3: boolean;
  /** Skill on the ball tells (0.17): see SPATIAL.brain.tech. */
  private readonly b4: boolean;
  /** Calmer midfield, a parked bus that defends and keepers who stay home (0.18): see SPATIAL.brain.settle. */
  private readonly b5: boolean;
  /** Good feet, traits, a referee and sides that react (0.19): see SPATIAL.tune. */
  private readonly b6: boolean;
  private readonly b7: boolean;
  /** This match's referee: how often he blows, how quick with a card, how often he plays advantage. */
  private readonly ref = { whistle: 1, cards: 1, advantage: 0 };
  /** Draws that aren't about the play (the referee, corner plans) come from their own stream. */
  private side: Rng;
  /** Fouls the referee will come back to at the next stoppage. */
  private owed: { b: Body; p: number }[] = [];
  /** What the manager set, for a side that reacts to the score by itself, and whether an absent manager's assistant does. */
  private plans: [Tactics | null, Tactics | null] = [null, null];
  private assistant: [boolean, boolean] = [false, false];
  readonly events: MatchEvent[] = [];
  readonly score: [number, number] = [0, 0];
  readonly states = new Map<string, PlayerMatchState>();
  readonly counters = new Map<string, Counters & { passes: number; passesDone: number; dribbles: number }>();
  readonly byId = new Map<string, Player>();
  readonly roster: string[] = [];
  readonly frames: Float32Array[] = [];
  readonly possessionTime: [number, number] = [0, 0];
  /** Penalties, corners and free kicks, for the viewer. Never read by the engine. */
  readonly setPieces: SetPiece[] = [];
  /** Every ball flight, for the viewer. Never read by the engine. */
  readonly flights: BallFlight[] = [];
  links: [LinkInfo[], LinkInfo[]] = [[], []];
  /** Elapsed simulated seconds (frames use this). */
  t = 0;

  private bodies = new Map<string, Body>();
  private rosterIdx = new Map<string, number>();
  private chem: [number, number] = [1, 1];
  private day: [number, number] = [1, 1];
  private rng: Rng;
  private tactics: [Tactics, Tactics];
  private formation: [string, string];
  /** What playing a shape the team hasn't learned costs, 0 when it knows it (see season.ts). */
  private newShape: [number, number] = [0, 0];
  private takers: [SetPieceTakers, SetPieceTakers];
  /** Who stood where, and when: kick-off, shape changes, subs, injuries and red cards. Read by the line-ups. */
  readonly slotLog: { t: number; id: string; slot: Slot | null }[] = [];
  readonly formationLog: { t: number; team: 0 | 1; formation: string }[] = [];
  private minute = 0;
  private half: 1 | 2 = 1;
  private stoppage: [number, number];
  /** The attack from the last set piece near goal: the half doesn't end in the middle of it (0.20). */
  private playOut: { team: 0 | 1; until: number } | null = null;
  private subsUsed: [number, number] = [0, 0];
  private injuriesThisMatch: [number, number] = [0, 0];
  private finished = false;
  private nextFiller = 6;
  private recentPoss: [number, number] = [0, 0];
  private lastAutoSub: [number, number] = [-99, -99];
  /** Hurt players off the pitch whose place their manager can still fill. */
  private hurt: { id: string; team: 0 | 1; slot: Slot; duty?: string; x: number; y: number; t: number }[] = [];

  // Ball
  private ball = { x: W / 2, y: H / 2, z: 0 };
  private bs: 'owned' | 'flight' | 'pending' | 'dead' | 'free' = 'dead';
  private owner: Body | null = null;
  private flight: Flight | null = null;
  private pending: { by: Body; since: number } | null = null;
  private restart: Restart | null = null;
  private poss: 0 | 1 = 0;
  private decideAt = 0;
  private carriedAt = 0;
  /** The carrier is turning with the ball: where to, and when he is round. */
  private turning: { dir: number; until: number } | null = null;
  private carry: { x: number; y: number; until: number; pace?: number } | null = null;
  private gkHold = false;
  /** He is taking a free kick, throw-in or goal kick: he plays the ball away, he can't carry it or stand on it (0.21). */
  private placed: RestartKind | null = null;
  private lastPass: { from: Body; to: Body; kind: FlightKind; t: number; fromX: number; fromY: number; toX: number } | null = null;
  private carried = 0; // metres carried by the current owner
  private beatMan = false;
  // Transition: until this time after winning the ball, forwards break into
  // any space the other side has left behind its line.
  private breakUntil: [number, number] = [-1, -1];
  // When each team last lost the ball: players need a moment to switch to defending.
  private lostAt: [number, number] = [-99, -99];
  // Confidence: lifted by goals, good chances and won duels, knocked by
  // conceding. It fades back to zero over a few minutes.
  private conf: [number, number] = [0, 0];
  private talked = false;

  constructor(home: TeamSheet, away: TeamSheet, opts: MatchOptions) {
    this.teams = [home, away];
    this.opts = { homeAdvantage: true, autoSubs: true, ...opts };
    this.v2 = this.opts.tactics !== 1;
    this.pb = this.opts.ball !== 1;
    this.br = this.pb && this.opts.brain !== 1;
    this.b3 = this.br && this.opts.brain !== 2;
    this.b4 = this.b3 && this.opts.brain !== 3;
    this.b5 = this.b4 && this.opts.brain !== 4;
    this.b6 = this.b5 && this.opts.brain !== 5;
    this.b7 = this.b6 && this.opts.brain !== 6;
    this.side = new Rng((opts.seed ^ 0x4ef) >>> 0);
    if (this.b6) {
      const R = SPATIAL.tune.referee;
      const draw = ([lo, hi]: number[]) => lo + (hi - lo) * (this.side.next() + this.side.next()) / 2;
      this.ref = { whistle: draw(R.whistle), cards: draw(R.cards), advantage: draw(R.advantage) };
    }
    this.rng = new Rng(opts.seed);
    this.stoppage = [this.rng.int(1, 4), this.rng.int(2, 6)];
    // separate stream so the day factor doesn't shift every later draw
    const dayRng = new Rng((opts.seed ^ 0x5eed1e) >>> 0);
    const clampN = () => Math.max(-2.5, Math.min(2.5, dayRng.normal()));
    this.day = [1 + SPATIAL.dayVariance * clampN(), 1 + SPATIAL.dayVariance * clampN()];
    const tac = (t: TeamSheet): Tactics => ({ pressing: 'mid', tempo: 'normal', width: 'normal', line: 'normal', ...t.tactics, mentality: t.mentality });
    this.tactics = [tac(home), tac(away)];
    this.takers = [{ ...home.takers }, { ...away.takers }];
    for (const t of [0, 1] as const) {
      const sheet = this.teams[t];
      const slots = FORMATIONS[sheet.formation];
      if (!slots) throw new Error(`Unknown formation ${sheet.formation}`);
      if (sheet.startingXI.length !== 11) throw new Error(`${sheet.name}: starting XI must have 11 players`);
      for (const p of sheet.players) {
        if (this.byId.has(p.id)) throw new Error(`Player id ${p.id} is in both squads (each player can only belong to one team)`);
        this.byId.set(p.id, p);
        this.rosterIdx.set(p.id, this.roster.length);
        this.roster.push(p.id);
      }
      sheet.startingXI.forEach((id, i) => this.addState(id, t, slots[i], sheet.xiRoles?.[i]));
      for (const id of sheet.bench) this.addState(id, t, null);
    }
    this.formation = [home.formation, away.formation];
    this.learnedShape(0);
    this.learnedShape(1);
    this.formationLog.push({ t: 0, team: 0, formation: home.formation }, { t: 0, team: 1, formation: away.formation });
    for (const st of this.states.values()) if (st.slot) this.slotLog.push({ t: 0, id: st.id, slot: st.slot });
    for (const st of this.states.values()) if (st.slot) this.spawn(st.id);
    this.refreshChemistry();
    this.push({ minute: 0, team: 0, kind: 'kickoff', players: [], importance: 2 });
    this.setRestart('kickoff', 0, W / 2, H / 2, SPATIAL.restartDelay.kickoff as number);
    this.teleportToTargets();
  }

  // ======================= public API =======================

  get isFinished() {
    return this.finished;
  }
  get currentMinute() {
    return this.minute;
  }
  get frameStride() {
    return FRAME_HEAD + this.roster.length * 2;
  }

  /** Simulate until the given match minute (or the end). Returns true when the match is over. */
  runUntil(untilMinute = Infinity): boolean {
    while (!this.finished && this.minute < untilMinute) this.tick();
    return this.finished;
  }
  /** Simulate until the given elapsed time in seconds. */
  runUntilTime(sec: number): boolean {
    while (!this.finished && this.t < sec) this.tick();
    return this.finished;
  }
  run(): this {
    this.runUntil();
    return this;
  }
  /** Simulate to the half-time whistle (the match can carry on after with run()). */
  runToHalftime(): this {
    while (!this.finished && this.half === 1) this.tick();
    return this;
  }
  /** True once the first half is over. */
  get pastHalftime() {
    return this.half === 2;
  }
  /** True while play is stopped (a restart is being set up): substitutions go in then. */
  get ballDead() {
    return this.bs === 'dead';
  }
  /** Simulate on to the next stoppage (or the end). */
  runToDeadBall(): this {
    while (!this.finished && this.bs !== 'dead') this.tick();
    return this;
  }
  /** Which side a player belongs to. */
  teamOf(id: string): 0 | 1 {
    return this.states.get(id)!.team;
  }
  /** The side's goalkeeper on the pitch now, if any. */
  keeperOf(team: 0 | 1): string | null {
    for (const st of this.states.values()) if (st.team === team && st.slot?.role === 'GK') return st.id;
    return null;
  }

  mentalityOf(team: 0 | 1): Mentality {
    return this.tactics[team].mentality;
  }
  setMentality(team: 0 | 1, m: Mentality) {
    this.tactics[team].mentality = m;
    this.plans[team] = null;
  }
  tacticsOf(team: 0 | 1): Tactics {
    return { ...this.tactics[team] };
  }
  setTactics(team: 0 | 1, t: Partial<Tactics>) {
    this.tactics[team] = { ...this.tactics[team], ...t };
    this.plans[team] = null;
  }
  /** An absent manager's assistant takes over (or hands back): the side reacts to the score (before 0.22 tired players came off too). */
  setAssistant(team: 0 | 1, on: boolean) {
    if (this.b6) this.assistant[team] = on;
  }
  takersOf(team: 0 | 1): SetPieceTakers {
    return { ...this.takers[team] };
  }
  /** New set-piece takers. One already being lined up goes to the new man. */
  setTakers(team: 0 | 1, takers: SetPieceTakers) {
    this.takers[team] = { ...takers };
    const r = this.restart;
    if (!r || r.team !== team || (r.kind !== 'penalty' && r.kind !== 'corner' && r.kind !== 'freekick')) return;
    const named = this.namedTaker(r.kind, team, r.x, r.y);
    if (!named || named === r.taker) return;
    r.taker = named;
    const sp = this.setPieces[this.setPieces.length - 1];
    if (sp && sp.kind === r.kind && sp.at === r.at) sp.taker = named.id;
  }
  formationOf(team: 0 | 1): string {
    return this.formation[team];
  }
  /** The team's shape at match time t (seconds). */
  formationAt(team: 0 | 1, t: number): string {
    let f = this.formation[team];
    for (const x of this.formationLog) if (x.team === team && x.t <= t) f = x.formation;
    return f;
  }
  /** The slot a player stood in at match time t, or the last one he had if he has gone off. */
  slotAt(id: string, t: number): { slot: Slot | null; last: Slot | null } {
    let slot: Slot | null = null, last: Slot | null = null;
    for (const x of this.slotLog) {
      if (x.id !== id || x.t > t) continue;
      slot = x.slot;
      if (x.slot) last = x.slot;
    }
    return { slot, last };
  }

  /** New formation (and optionally player roles, aligned with ids) for the players on the pitch. */
  setShape(team: 0 | 1, formation: string, ids: string[], duties?: (string | null | undefined)[]): boolean {
    const slots = FORMATIONS[formation];
    if (!slots) return false;
    const on = new Set([...this.onPitch(team).map((o) => o.player.id), ...this.hurtOf(team).map((h) => h.id)]);
    if (ids.some((id) => !on.has(id)) || new Set(ids).size !== ids.length || ids.length !== on.size) return false;
    const use = slots.slice(0, ids.length);
    ids.forEach((id, i) => {
      const gap = this.hurt.find((h) => h.id === id);
      if (gap) {
        gap.slot = use[i];
        gap.duty = validDuty(use[i], duties ? duties[i] : gap.duty);
        return;
      }
      const st = this.states.get(id)!;
      st.slot = use[i];
      st.duty = validDuty(use[i], duties ? duties[i] : st.duty);
      this.slotLog.push({ t: this.t, id, slot: use[i] });
    });
    this.formation[team] = formation;
    this.learnedShape(team);
    this.formationLog.push({ t: this.t, team, formation });
    this.refreshChemistry();
    return true;
  }

  /** Hurt players whose place is still empty, with the slot each left. */
  hurtOf(team: 0 | 1): { id: string; slot: Slot; duty?: string }[] {
    return this.hurt.filter((h) => h.team === team);
  }

  substitute(team: 0 | 1, outId: string, inId: string): boolean {
    const out = this.states.get(outId);
    const inn = this.states.get(inId);
    if (!out || !inn || out.team !== team || inn.team !== team) return false;
    const gap = this.hurt.find((h) => h.id === outId);
    const slot = out.slot ?? gap?.slot;
    if (!slot || inn.slot || inn.appeared || inn.sentOff || this.subsUsed[team] >= SPATIAL.maxSubs) return false;
    inn.slot = slot;
    inn.duty = gap ? gap.duty : out.duty;
    inn.appeared = true;
    inn.minutesOn = Math.floor(this.minute);
    this.slotLog.push({ t: this.t, id: inId, slot: inn.slot });
    this.subsUsed[team]++;
    if (gap) {
      this.hurt = this.hurt.filter((h) => h !== gap);
      // straight away he takes the place where the man went down, later he comes on from the touchline
      this.spawn(inId, gap.x, this.t === gap.t ? gap.y : 0);
      this.tfCache = null;
    } else {
      out.slot = null;
      out.minutesOff = Math.floor(this.minute);
      this.slotLog.push({ t: this.t, id: outId, slot: null });
      const ob = this.bodies.get(outId)!;
      const nb = this.spawn(inId, ob.x, ob.y);
      this.replaceBody(ob, nb);
    }
    // The change takes time: play waits for it (several made at the same stoppage share it).
    const r = this.restart;
    if (this.br && this.bs === 'dead' && r && r.kind !== 'kickoff') {
      const [lo, hi] = SPATIAL.brain.restart.sub;
      const at = Math.max(r.at, this.t + lo + this.rng.next() * (hi - lo));
      const sp = this.setPieces[this.setPieces.length - 1];
      if (sp && sp.at === r.at) sp.at = at;
      r.at = at;
    }
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team, kind: 'sub', players: [inId], subOut: outId, importance: 1 });
    this.refreshChemistry();
    return true;
  }

  score0At(e: MatchEvent): number {
    return this.goalsUpTo(e, 0);
  }
  score1At(e: MatchEvent): number {
    return this.goalsUpTo(e, 1);
  }
  private goalsUpTo(e: MatchEvent, t: 0 | 1): number {
    let g = 0;
    for (const x of this.events) {
      if (x.kind === 'goal' && x.team === t) g++;
      if (x === e) break;
    }
    return g;
  }
  onPitchAt(e: MatchEvent): number {
    let reds = 0;
    for (const x of this.events) {
      if (x.kind === 'red' && x.team === e.team) reds++;
      if (x === e) break;
    }
    return 11 - reds;
  }

  onPitch(team: 0 | 1): OnPitch[] {
    const out: OnPitch[] = [];
    for (const st of this.states.values()) if (st.team === team && st.slot) out.push({ player: this.byId.get(st.id)!, slot: st.slot, st });
    return out;
  }

  /** Effective attribute for a player in his current slot. */
  eff(o: { player: Player; st: PlayerMatchState; slot?: Slot | null }, attr: Attr): number {
    const p = o.player;
    const slot = o.slot ?? o.st.slot;
    // Out of position, reading the game suffers most; pace not at all.
    const reads = FAMILIARITY_WEIGHT[attr] ?? 0.5;
    const fit = (slot ? 1 - (1 - roleFit(p.roles, slot.role)) * reads : 1) * (1 - this.newShape[o.st.team] * reads);
    const form = 1 + SPATIAL.formPerPoint * p.form;
    // Tired legs and tired minds: little effect while fresh, a real drop once
    // a player is running on empty.
    const energy = 1 - 0.4 * (1 - o.st.energy / 100) ** 1.5;
    // Confidence: calm heads (high mental) swing less either way.
    const conf = 1 + SPATIAL.momentum.effect * clamp(this.conf[o.st.team] + (o.st.talk ?? 0), -1, 1) * (1.4 - raw(p, 'composure') / 20);
    // Mentality is also focus: a side set up to defend is switched on without
    // the ball (marking, tackling, reading the play); one set up to attack is
    // a little looser at the back.
    const focus = this.v2 && this.poss !== o.st.team && DEF_FOCUS.has(attr) ? (this.b3 ? SPATIAL.brain.ball.focus : SPATIAL.mentality)[this.tactics[o.st.team].mentality].defend : 1;
    return this.squash(raw(p, attr)) * fit * form * energy * conf * focus * this.splitMod(p) * this.teamFactor(o.st.team) * this.philMod(o.st.team, groupOf(attr));
  }

  /**
   * The team's mentality as the players actually play it. The manager's
   * choice is the base; the scoreline pulls on it late on: chasing a game
   * the players push up and take more risks, protecting a lead they drop off.
   */
  private ment(t: 0 | 1) {
    const M = SPATIAL.mentality;
    const base = M[this.tactics[t].mentality];
    const diff = this.score[t] - this.score[t === 0 ? 1 : 0];
    if (diff === 0 || this.minute < 50) return base;
    const late = Math.min(1, (this.minute - 50) / 35);
    const size = Math.min(2, Math.abs(diff)) / 2;
    const pull = (diff < 0 ? SPATIAL.momentum.chase : SPATIAL.momentum.protect) * late * (0.5 + 0.5 * size);
    const to = diff < 0 ? M.attacking : M.defensive;
    const out = { ...base };
    for (const k of Object.keys(out) as (keyof typeof out)[]) out[k] = base[k] + (to[k] - base[k]) * pull;
    return out;
  }

  /**
   * What a half-time talk would do: the team's lift, and each player's. How it
   * lands depends on the tone against the scoreline, whether the line is in
   * the manager's own voice, and the player: hot heads feed on being
   * demanded of, nervous ones on calm and encouragement.
   */
  talkEffect(team: 0 | 1, talkId: string): { lift: number; players: Map<string, number> } | null {
    const line = talkLine(talkId);
    if (!line) return null;
    const m = SPATIAL.momentum;
    const diff = this.score[team] - this.score[team === 0 ? 1 : 0];
    const state = diff > 0 ? 'ahead' : diff < 0 ? 'behind' : 'level';
    const own = line.philosophy === this.teams[team].philosophy;
    const lift = m.talk[state][line.tone] * (own ? m.inCharacter : m.outOfCharacter);
    const players = new Map<string, number>();
    for (const st of this.states.values()) {
      if (st.team !== team || st.sentOff) continue;
      const p = this.byId.get(st.id)!;
      const nerves = (10 - raw(p, 'composure')) / 10; // -1 (ice cold) .. 0.9 (nervous)
      const fire = (raw(p, 'aggression') - 10) / 10;
      const head = (raw(p, 'decisions') - 10) / 10;
      const react = line.tone === 'demand' ? 1 + 0.5 * fire - 0.3 * nerves
        : line.tone === 'gamble' ? 1 + 0.4 * fire
        : line.tone === 'praise' ? 1 + 0.3 * head
        : 1 + 0.5 * nerves; // calm, encourage
      players.set(st.id, lift * clamp(react, 0.4, 1.6));
    }
    return { lift, players };
  }

  /** Gives a half-time team talk (see talkEffect). Returns false for an unknown talk. */
  teamTalk(team: 0 | 1, talkId: string): boolean {
    const fx = this.talkEffect(team, talkId);
    if (!fx) return false;
    for (const [id, v] of fx.players) this.states.get(id)!.talk = v;
    this.talked = true;
    return true;
  }

  /** How an event lifts or knocks each side's confidence. */
  private feelEvent(e: MatchEvent) {
    if (e.team === undefined) return;
    const t = e.team as 0 | 1;
    const o: 0 | 1 = t === 0 ? 1 : 0;
    const k = SPATIAL.momentum.kick;
    const bump = (side: 0 | 1, v: number) => (this.conf[side] = clamp(this.conf[side] + v, -1, 1));
    if (e.kind === 'goal') {
      bump(t, k.goal);
      bump(o, -k.conceded);
    } else if (e.kind === 'shot' && e.shot) {
      if (e.shot.onTarget) bump(t, k.onTarget);
      if (e.shot.xg >= 0.2) bump(o, -k.bigChance);
      if (e.shot.outcome === 'saved') bump(o, k.save);
    } else if (e.kind === 'tackle' || e.kind === 'interception') bump(t, k.duel);
    else if (e.kind === 'dribble') {
      bump(t, k.duel);
      bump(o, -k.duel / 2);
    }
  }

  private learnedShape(t: 0 | 1) {
    this.newShape[t] = SEASON.shape.effect * (1 - shapeKnown(this.teams[t].familiarity, this.formation[t]));
  }

  private squash(v: number): number {
    return SPATIAL.attrPivot + SPATIAL.attrSpread * (v - SPATIAL.attrPivot);
  }

  // ======================= setup =======================

  private addState(id: string, team: 0 | 1, slot: Slot | null, duty?: string) {
    if (!this.byId.has(id)) throw new Error(`Unknown player id ${id}`);
    this.states.set(id, { id, team, slot, ...(slot ? { duty: validDuty(slot, duty) } : {}), energy: this.teams[team].condition?.[id] ?? 100, yellow: 0, sentOff: false, injured: false, minutesOn: 0, minutesOff: null, appeared: slot !== null });
    this.counters.set(id, { keyPasses: 0, tackles: 0, interceptions: 0, fouls: 0, shots: 0, onTarget: 0, saves: 0, errors: 0, passes: 0, passesDone: 0, dribbles: 0 });
  }

  private spawn(id: string, x?: number, y?: number): Body {
    const st = this.states.get(id)!;
    const b: Body = {
      id,
      team: st.team,
      idx: this.rosterIdx.get(id)!,
      player: this.byId.get(id)!,
      st,
      x: x ?? W / 2,
      y: y ?? 0,
      vx: 0,
      vy: 0,
      tx: x ?? W / 2,
      ty: y ?? 0,
      urgent: false,
      task: null,
      run: null,
      runCooldown: 0,
      support: null,
      supportUntil: 0,
      cooldown: 0,
      stumble: 0,
      turn: 0,
      nt: 0,
      job: null,
      think: 0,
      face: null,
    };
    this.bodies.set(id, b);
    this.tfCache = null;
    return b;
  }

  private replaceBody(old: Body, nb: Body) {
    this.bodies.delete(old.id);
    this.tfCache = null;
    nb.x = old.x;
    nb.y = old.y;
    if (this.owner === old) this.owner = nb;
    if (this.pending?.by === old) this.pending.by = nb;
    if (this.restart?.taker === old) this.restart.taker = nb;
    if (this.flight) {
      const r = this.flight.res as { by?: Body };
      if (r.by === old) r.by = nb;
      if (this.flight.from === old) this.flight.from = nb;
    }
    if (this.lastPass?.to === old || this.lastPass?.from === old) this.lastPass = null;
    this.forgetBody(old, nb);
  }

  /** Physical ball: a player leaves the pitch while it is loose. */
  private forgetBody(old: Body, nb: Body | null) {
    const k = this.kick;
    if (k) {
      if (k.to === old) k.to = nb;
      if (k.from === old && nb) k.from = nb;
      k.offside = k.offside.filter((b) => b !== old);
      if (k.shot) {
        if (k.shot.s === old && nb) k.shot.s = nb;
        if (k.shot.creator === old) k.shot.creator = undefined;
        if (k.shot.keeper === old) k.shot.keeper = null;
      }
    }
    if (this.lastTouch === old) this.lastTouch = nb;
    for (const t of [0, 1] as const) if (this.lastOf[t] === old) this.lastOf[t] = nb;
    if (this.chase[0]?.b === old) this.chase[0] = null;
    if (this.chase[1]?.b === old) this.chase[1] = null;
    if (this.gkPlan?.gk === old) this.gkPlan = null;
  }

  /** Remove a player from the pitch (red card, injury with no subs). */
  private removeBody(b: Body) {
    this.bodies.delete(b.id);
    this.tfCache = null;
    if (this.pb) {
      this.forgetBody(b, null);
      if (this.kick?.from === b) {
        const nb = this.nearest([...this.bodies.values()], this.ball.x, this.ball.y);
        if (nb) this.kick.from = nb;
      }
      if (this.owner === b) {
        // Down with the ball: it is loose where he fell.
        const nb = this.nearest([...this.bodies.values()], this.ball.x, this.ball.y);
        if (nb) this.spill(nb, this.ball.x, this.ball.y, 0.5);
      }
    } else if (this.owner === b || this.pending?.by === b) {
      this.owner = null;
      this.bs = 'pending';
      const nb = this.nearest([...this.bodies.values()], this.ball.x, this.ball.y);
      if (nb) this.pending = { by: nb, since: this.t };
    }
    if (this.restart?.taker === b) this.restart.taker = this.pickTaker(this.restart.kind, this.restart.team, this.restart.x, this.restart.y);
    if (this.flight) {
      const r = this.flight.res as { by?: Body };
      if (r.by === b) this.flight.res = { type: 'loose' };
    }
  }

  private refreshChemistry() {
    this.tfCache = null;
    for (const t of [0, 1] as const) {
      const on = this.onPitch(t).map((o) => ({ player: o.player, slot: o.slot }));
      this.links[t] = teamLinks(on);
      const m = chemistryMultiplier(this.links[t]);
      this.chem[t] = 1 + (m - 1) * SPATIAL.chemistryInfluence;
    }
  }

  private splitMod(p: Player): number {
    const comp: Competition = this.opts.competition ?? 'league';
    if (comp === 'league' && !this.opts.bigGame) return 1;
    const key: Competition = comp === 'league' ? 'europe' : comp;
    const s = p.splits?.[key];
    if (!s) return 1;
    const shrunk = (s.delta * s.matches) / (s.matches + SPATIAL.splitShrinkMatches);
    return 1 + SPATIAL.splitPerRatingPoint * shrunk;
  }

  /** Manager philosophy. Small on purpose: attitude, not a cheat code. */
  private philMod(t: 0 | 1, attr: keyof Player['attrs']): number {
    const ph = this.teams[t].philosophy;
    if (!ph) return 1;
    switch (ph) {
      case 'fiery':
        return attr === 'physical' || attr === 'defending' ? 1.03 : 1;
      case 'cool':
        return attr === 'mental' ? 1.04 : 1;
      case 'motivator': {
        const behind = this.score[t] < this.score[t === 0 ? 1 : 0];
        if (behind) return attr === 'attacking' || attr === 'mental' ? 1.05 : 1;
        return attr === 'mental' ? 0.98 : 1;
      }
      case 'showman':
        return attr === 'creativity' || attr === 'attacking' ? 1.04 : attr === 'defending' ? 0.97 : 1;
      case 'oldschool':
        return attr === 'defending' ? 1.04 : attr === 'creativity' ? 0.97 : 1;
      case 'gambler':
        if (this.minute < 70) return 1;
        return attr === 'attacking' ? 1.06 : attr === 'defending' ? 0.95 : 1;
    }
    return 1;
  }

  /** teamFactor() per side, kept until the chemistry or the men on the pitch change. */
  private tfCache: [number, number] | null = null;
  private teamFactor(t: 0 | 1): number {
    if (!this.tfCache) this.tfCache = [this.teamFactorNow(0), this.teamFactorNow(1)];
    return this.tfCache[t];
  }
  private teamFactorNow(t: 0 | 1): number {
    let n = 0;
    for (const b of this.bodies.values()) if (b.team === t) n++;
    const missing = Math.max(0, 11 - n);
    const home = t === 0 && this.opts.homeAdvantage ? SPATIAL.homeBoost : 1;
    return this.chem[t] * home * this.day[t] * (1 - SPATIAL.redCardPenalty * missing);
  }

  /** The player's role modifiers (neutral for the standard role). */
  private dm(b: Body): DutyMods {
    return dutyMods(b.st.duty);
  }

  private has(b: Body, trait: Trait): boolean {
    return this.b6 && !!b.player.traits && b.player.traits.includes(trait);
  }

  /** How much further his weaker foot sends it astray (1 = as good as the other). */
  private weakFoot(b: Body): number {
    return 1 + SPATIAL.tune.foot.stray * (5 - (b.player.weakFoot ?? 3));
  }

  /** The foot he has to shoot with: a man close on his good side leaves him the other one. */
  private shootsWith(b: Body): 'good' | 'weak' {
    if (!this.b6 || !b.player.foot) return 'good';
    const t = b.team;
    const x = fx(t, b.x), y = fy(t, b.y);
    const gx = W - x, gy = H / 2 - y;
    let near = SPATIAL.tune.foot.block, side = 0;
    for (const o of this.bodies.values()) {
      if (o.team === t || this.isGk(o)) continue;
      const ox = fx(t, o.x) - x, oy = fy(t, o.y) - y;
      const d = hyp(ox, oy);
      // in the attacking frame y grows to his right
      if (d < near) { near = d; side = gx * oy - gy * ox; }
    }
    return side !== 0 && side > 0 === (b.player.foot === 'R') ? 'weak' : 'good';
  }

  /** On the flank his good foot isn't on: he crosses inswinging, or with the other foot if he is closed down. */
  private wrongSide(b: Body, y = fy(b.team, b.y)): boolean {
    return this.b6 && !!b.player.foot && y > H / 2 !== (b.player.foot === 'R');
  }

  /** How a cross leaves him: how much further it strays than off his good foot, and which way it bends. */
  private crossFoot(b: Body): { stray: number; w: number } {
    if (!this.b6 || !b.player.foot) return { stray: 1, w: 0 };
    const bend = SPATIAL.tune.bend.cross * (this.has(b, 'whips_crosses') ? 1.4 : 1);
    // off the inside of a right foot it bends to his left
    const good = b.player.foot === 'R' ? -bend : bend;
    if (!this.wrongSide(b)) return { stray: 1, w: good };
    const weak = this.weakFoot(b);
    if (this.minDist(b.team === 0 ? 1 : 0, b.x, b.y) > SPATIAL.tune.foot.block) return { stray: Math.min(weak, 1.08), w: good };
    return { stray: weak, w: -good * 0.5 };
  }

  private e(b: Body, a: Attr): number {
    return this.eff(b, a);
  }

  private topSpeed(b: Body): number {
    const e = 0.82 + 0.18 * (b.st.energy / 100);
    return (5.7 + 0.15 * this.squash(raw(b.player, 'pace'))) * e;
  }

  private teamBodies(t: 0 | 1): Body[] {
    const out: Body[] = [];
    for (const b of this.bodies.values()) if (b.team === t) out.push(b);
    return out;
  }

  private gkOf(t: 0 | 1): Body | undefined {
    for (const b of this.bodies.values()) if (b.team === t && b.st.slot?.role === 'GK') return b;
    return undefined;
  }

  private isGk(b: Body) {
    return b.st.slot?.role === 'GK';
  }

  private nearest(list: Body[], x: number, y: number): Body | null {
    let best: Body | null = null;
    let bd = Infinity;
    for (const b of list) {
      const d = hyp(b.x - x, b.y - y);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  private minDist(t: 0 | 1, x: number, y: number): number {
    let bd = Infinity;
    for (const b of this.bodies.values()) if (b.team === t) bd = Math.min(bd, hyp(b.x - x, b.y - y));
    return bd;
  }

  private minDistOutfield(t: 0 | 1, x: number, y: number): number {
    let bd = Infinity;
    for (const b of this.bodies.values()) if (b.team === t && !this.isGk(b)) bd = Math.min(bd, hyp(b.x - x, b.y - y));
    return bd;
  }

  /** Offside line for attackers of team t, as an attacking-frame x. */
  private offsideLine(t: 0 | 1): number {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    // the last man but one
    let last = -Infinity, second = -Infinity;
    for (const b of this.bodies.values()) {
      if (b.team !== d) continue;
      const x = fx(t, b.x);
      if (x > last) { second = last; last = x; } else if (x > second) second = x;
    }
    if (second === -Infinity) second = W;
    return Math.max(W / 2, second, fx(t, this.ball.x));
  }

  // ======================= main loop =======================

  private tick() {
    if (this.finished) return;
    this.t += DT;
    this.minute += DT / 60;
    this.fatigueAndInjuries();
    if (this.checkPeriodEnd()) {
      this.record();
      return;
    }
    if (this.opts.autoSubs && this.bs === 'dead') {
      if (this.b6) this.react();
      this.autoSubs();
    }
    if (this.minute >= this.nextFiller) {
      this.filler();
      this.nextFiller += 7 + this.rng.int(0, 6);
    }

    this.updateBall();
    this.updateTargets();
    this.moveBodies();
    if (this.bs === 'owned' && this.owner) {
      const o = this.owner;
      const dir = hyp(o.vx, o.vy) > 0.3 ? Math.atan2(o.vy, o.vx) : o.team === 0 ? 0 : Math.PI;
      this.ball.x = o.x + Math.cos(dir) * 0.6;
      this.ball.y = o.y + Math.sin(dir) * 0.6;
      this.ball.z = 0;
      this.carried += hyp(o.vx, o.vy) * DT;
      this.challenges();
    }
    if (this.bs !== 'dead') {
      this.possessionTime[this.poss] += DT;
      this.recentPoss[this.poss] += DT;
    }
    this.record();
  }

  private record() {
    const f = new Float32Array(this.frameStride);
    f[0] = this.t;
    f[1] = this.ball.x;
    f[2] = this.ball.y;
    f[3] = this.ball.z;
    f[4] = this.owner && this.bs === 'owned' ? this.owner.idx : -1;
    f[5] = { owned: 0, flight: 1, pending: 2, dead: 3, free: 4 }[this.bs];
    f[6] = this.poss;
    f[7] = this.minute;
    for (let i = 0; i < this.roster.length; i++) {
      f[FRAME_HEAD + 2 * i] = NaN;
      f[FRAME_HEAD + 2 * i + 1] = NaN;
    }
    for (const b of this.bodies.values()) {
      f[FRAME_HEAD + 2 * b.idx] = b.x;
      f[FRAME_HEAD + 2 * b.idx + 1] = b.y;
    }
    this.frames.push(f);
  }

  private fatigueAndInjuries() {
    const fade = Math.exp(-DT / SPATIAL.momentum.fade);
    this.conf[0] *= fade;
    this.conf[1] *= fade;
    if (this.talked) for (const st of this.states.values()) if (st.talk) st.talk *= fade;
    for (const b of this.bodies.values()) {
      const sp = hyp(b.vx, b.vy);
      const tac = this.tactics[b.team];
      // Pressing costs most while we are out of possession, chasing the ball.
      // A pressing side also runs harder with the ball: counter-pressing the
      // moment it's lost and pushing up behind every attack.
      const pressing = (b.team !== this.poss ? SPATIAL.pressingFatigue[tac.pressing] : 1) * (this.v2 ? SPATIAL.pressingIntensity[tac.pressing] : 1);
      const rate = SPATIAL.fatigue * (0.4 + (sp / 7) ** 2) * (1.3 - raw(b.player, 'stamina') / 20) * this.ment(b.team).fatigue * pressing * this.dm(b).fatigue * (this.has(b, 'never_stops') ? SPATIAL.tune.trait.stamina : 1);
      b.st.energy = Math.max(25, b.st.energy - rate * DT);
    }
    for (const t of [0, 1] as const) {
      if (this.injuriesThisMatch[t] >= 2) continue;
      const p = (this.injuriesThisMatch[t] === 0 ? 1 : 0.15) * SPATIAL.injuryPerSecond * DT;
      if (!this.rng.chance(p)) continue;
      const list = this.teamBodies(t).filter((b) => !this.isGk(b));
      if (!list.length) continue;
      const o = this.rng.weighted(list, (b) => 1 + (100 - b.st.energy) / 20);
      const games = this.rng.weighted([1, 2, 3, 4, 5, 6], (g) => ({ 1: 45, 2: 25, 3: 15, 4: 8, 5: 4, 6: 3 })[g]!);
      o.st.injured = true;
      this.injuriesThisMatch[t]++;
      // A person decides who comes on for him, if anyone still can.
      const choice = this.byHand(t) && this.subsUsed[t] < SPATIAL.maxSubs && [...this.states.values()].some((s) => s.team === t && !s.slot && !s.appeared && !s.sentOff && !s.injured);
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'injury', players: [o.id], importance: 2, injuryGames: games, ...(choice ? { choice } : {}), t: this.t });
      if (choice) this.hurt.push({ id: o.id, team: t, slot: o.st.slot!, duty: o.st.duty, x: o.x, y: o.y, t: this.t });
      const sub = this.byHand(t) ? undefined : this.bestBenchFor(t, o.st.slot!.role);
      if (!sub || !this.substitute(t, o.id, sub)) {
        o.st.slot = null;
        o.st.minutesOff = Math.floor(this.minute);
        this.slotLog.push({ t: this.t, id: o.id, slot: null });
        this.removeBody(o);
        this.refreshChemistry();
      }
    }
  }

  /** A free kick in the attacking half is waiting to be taken, or the attack from a set piece is still going. */
  private setPieceOn(): boolean {
    const r = this.restart;
    if (this.bs === 'dead') return r?.kind === 'freekick' && fx(r.team, r.x) > W / 2;
    return !!this.playOut && this.t < this.playOut.until && this.poss === this.playOut.team;
  }

  private checkPeriodEnd(): boolean {
    const shotInAir = (this.bs === 'flight' && this.flight?.kind === 'shot') || (this.bs === 'free' && !!this.kick?.shot);
    const settingUp = this.bs === 'dead' && (this.restart?.kind === 'penalty' || this.restart?.kind === 'corner');
    if (shotInAir || settingUp) return false;
    if (this.opts.whistle !== 1 && this.setPieceOn()) return false;
    if (this.half === 1 && this.minute >= 45 + this.stoppage[0]) {
      this.push({ minute: 45, extra: this.addedTime(0), team: 0, kind: 'halftime', players: [], importance: 2, t: this.t });
      this.minute = 45;
      this.half = 2;
      for (const st of this.states.values()) if (st.slot) st.energy = Math.min(100, st.energy + 6);
      this.owner = null;
      this.flight = null;
      this.pending = null;
      this.kick = null;
      this.gkPlan = null;
      this.setRestart('kickoff', 1, W / 2, H / 2, SPATIAL.restartDelay.kickoff as number);
      this.teleportToTargets();
      return true;
    }
    if (this.half === 2 && this.minute >= 90 + this.stoppage[1]) {
      this.push({ minute: 90, extra: this.addedTime(1), team: 0, kind: 'fulltime', players: [], importance: 2, t: this.t });
      this.finished = true;
      return true;
    }
    return false;
  }

  // ======================= ball =======================

  private updateBall() {
    if (this.bs === 'dead') {
      const r = this.restart!;
      this.ball.x = r.x;
      this.ball.y = r.y;
      this.ball.z = 0;
      if (!r.taker || !this.bodies.has(r.taker.id)) r.taker = this.pickTaker(r.kind, r.team, r.x, r.y);
      const tk = r.taker;
      if (!tk) return;
      const close = hyp(tk.x - r.x, tk.y - r.y) < 1.6;
      if (this.t >= r.at && (close || this.t >= r.at + 6)) {
        tk.x = r.x - (r.team === 0 ? 0.6 : -0.6);
        tk.y = r.y;
        this.executeRestart(r, tk);
      }
      return;
    }
    if (this.bs === 'free') return this.updateFree();
    if (this.bs === 'flight') {
      const f = this.flight!;
      const u = clamp((this.t - f.t0) / f.dur, 0, 1);
      this.ball.x = f.x0 + (f.x1 - f.x0) * u;
      this.ball.y = f.y0 + (f.y1 - f.y0) * u;
      this.ball.z = f.peak * 4 * u * (1 - u);
      if (u >= 1) this.land(f);
      return;
    }
    if (this.bs === 'pending') {
      const p = this.pending!;
      const b = p.by;
      // The ball rolls slowly toward the player collecting it.
      const d = hyp(b.x - this.ball.x, b.y - this.ball.y);
      if (d > 0.5) {
        const step = Math.min(d, 1.5 * DT);
        this.ball.x += ((b.x - this.ball.x) / d) * step;
        this.ball.y += ((b.y - this.ball.y) / d) * step;
      }
      if (d < 1.4 || this.t - p.since > 3) this.gain(b);
      return;
    }
    // owned: decision time?
    const o = this.owner!;
    if (this.carry && this.t >= this.carry.until) this.carry = null;
    if (this.turning) {
      if (this.t < this.turning.until) return;
      o.face = this.turning.dir;
      this.turning = null;
    }
    if (!this.gkHold && this.decideAt > this.t + 0.35) {
      const press = this.minDist(o.team === 0 ? 1 : 0, o.x, o.y);
      if (press < 2.6) {
        this.decideAt = this.t + 0.15 + this.rng.next() * 0.35 * (1.3 - this.e(o, 'decisions') / 20);
        this.carry = null;
      }
    }
    // Taking the ball forward with a man coming across him: he looks up and thinks again before they meet.
    const lu = SPATIAL.brain.lookUp;
    if (this.br && lu && !this.gkHold && this.carry && !this.duelPending && this.decideAt > this.t && this.t - this.carriedAt > 0.35) {
      const mx = this.carry.x - o.x, my = this.carry.y - o.y;
      const md = hyp(mx, my) || 1;
      for (const q of this.teamBodies(o.team === 0 ? 1 : 0)) {
        if (q.stumble > this.t || this.isGk(q)) continue;
        // Where the two of them will be in a moment.
        const ox = q.x + q.vx * lu - (o.x + o.vx * lu), oy = q.y + q.vy * lu - (o.y + o.vy * lu);
        const od = hyp(ox, oy);
        if (od < 2.4 && ((q.x - o.x) * mx + (q.y - o.y) * my) / (md * (hyp(q.x - o.x, q.y - o.y) || 1)) > 0.3) {
          this.decideAt = this.t;
          break;
        }
      }
    }
    if (this.t >= this.decideAt) this.decide(o);
  }

  /** A player takes control of the ball. */
  private gain(b: Body, opts: { held?: boolean } = {}) {
    const prev = this.poss;
    this.gainT = this.t;
    this.duelPending = null;
    this.bs = 'owned';
    this.owner = b;
    this.pending = null;
    this.flight = null;
    this.carry = null;
    this.ball.x = b.x;
    this.ball.y = b.y;
    this.ball.z = 0;
    if (this.pb) {
      this.kick = null;
      this.gkPlan = null;
      this.chase = [null, null];
      this.lastTouch = b;
      this.lastOf[b.team] = b;
    }
    this.poss = b.team;
    this.gkHold = !!opts.held;
    this.carried = 0;
    if (prev !== b.team) {
      this.beatMan = false;
      this.lastPass = null;
      if (!opts.held) this.breakUntil[b.team] = this.t + (this.b3 ? SPATIAL.brain.ball.breakFor : 5);
      this.lostAt[prev] = this.t;
      if (this.v2) this.caughtUpfield(prev, b);
    }
    this.turning = null;
    if (this.br) b.face = opts.held ? null : this.facing(b);
    const [lo, hi] = SPATIAL.reaction;
    let react = (lo + this.rng.next() * (hi - lo)) * SPATIAL.tempo[this.tactics[b.team].tempo];
    if (this.teams[b.team].philosophy === 'cool') react *= 1.06; // composed, a touch slower
    const press = this.minDist(b.team === 0 ? 1 : 0, b.x, b.y);
    if (press < 4) react *= 0.55;
    if (opts.held) react = 2.5 + this.rng.next() * 3;
    // Taking it in stride: a player who receives on the run keeps going while he
    // decides, instead of stopping dead, and a runner already knows what he wants.
    const sp = hyp(b.vx, b.vy);
    if (!opts.held && sp > 3.5) {
      if (b.run?.phase === 'go') react *= 0.6;
      const k = Math.min(1, 6 / sp);
      this.carry = { x: clamp(b.x + b.vx * k, 1.5, W - 1.5), y: clamp(b.y + b.vy * k, 1.5, H - 1.5), until: this.t + react };
    }
    // With them caught short and grass in front of him, his first touch is forward: he looks up on the move, not standing still.
    if (this.br && !opts.held && !this.isGk(b)) {
      const t = b.team;
      const x = fx(t, b.x);
      const y = fy(t, b.y);
      const room = this.roomAhead(t, x, y);
      if (room > SPATIAL.brain.stride && this.goalSide(t, x) <= SPATIAL.brain.breakAt) {
        const len = Math.min(room - 3, 10);
        // Straight on, bending toward goal the nearer he gets.
        const a = Math.atan2(H / 2 - y, W - x) * clamp((x - 40) / 40, 0, 1);
        this.carry = { x: fx(t, clamp(x + Math.cos(a) * len, 2, W - 2)), y: fy(t, clamp(y + Math.sin(a) * len, 2, H - 2)), until: this.t + react };
      }
    }
    this.decideAt = this.t + react;
  }

  /** Which way he faces as he takes the ball: on the run, where he is going; otherwise to where it came from, opened up toward goal if nobody is near. */
  private facing(b: Body): number {
    if (hyp(b.vx, b.vy) > 3.5) return Math.atan2(b.vy, b.vx);
    const goal = Math.atan2(H / 2 - b.y, fx(b.team, W) - b.x);
    if (speedOf(this.bst) < 2) return goal;
    const from = Math.atan2(-this.bst.vy, -this.bst.vx);
    const open = SPATIAL.brain.turn.open * clamp((this.minDist(b.team === 0 ? 1 : 0, b.x, b.y) - 2) / 4, 0, 1);
    const off = angleTo(from, goal);
    return from + Math.sign(off) * Math.min(Math.abs(off), open);
  }

  /** How long (s) he needs to turn before he can play it that way. */
  private turnTime(b: Body, dir: number): number {
    if (b.face === null) return 0;
    const T = SPATIAL.brain.turn;
    const over = Math.abs(angleTo(b.face, dir)) - T.free;
    return over <= 0 ? 0 : over / (T.rate[0] + (T.rate[1] * (this.e(b, 'firstTouch') + this.e(b, 'acceleration'))) / 40);
  }

  /** How many of the other side's outfield players are between the ball (attacking frame x) and their goal. */
  private goalSide(t: 0 | 1, x: number): number {
    let n = 0;
    for (const o of this.bodies.values()) if (o.team !== t && !this.isGk(o) && fx(t, o.x) > x - 1) n++;
    return n;
  }

  private land(f: Flight) {
    const r = f.res;
    this.flight = null;
    this.ball.z = 0;
    switch (r.type) {
      case 'receive':
      case 'intercept':
        this.bs = 'pending';
        this.pending = { by: r.by, since: this.t };
        if (hyp(r.by.x - f.x1, r.by.y - f.y1) < 2) this.gain(r.by);
        return;
      case 'aerial': {
        const att = f.from.team;
        if (r.attackWon && f.kind === 'cross' && r.by.team === att && inBox(fx(att, f.x1), fy(att, f.y1))) {
          r.by.x = f.x1;
          r.by.y = f.y1;
          this.owner = r.by;
          this.poss = att;
          return this.shoot(r.by, { header: true, corner: f.corner });
        }
        if (r.by.team !== att && this.isGk(r.by)) {
          r.by.x = f.x1;
          r.by.y = f.y1;
          this.gain(r.by, { held: true });
          return;
        }
        if (r.by.team !== att && fx(r.by.team, f.x1) < 30) {
          // A cross, or a long ball with an attacker on him, is headed away; with
          // nobody close he can bring it down.
          const closest = this.minDist(att, f.x1, f.y1);
          if (f.kind === 'cross' || closest < 3.5) return this.clearance(r.by, f.x1, f.y1, f.kind === 'cross' ? 'cross' : 'header');
        }
        this.bs = 'pending';
        this.pending = { by: r.by, since: this.t };
        return;
      }
      case 'loose':
        return this.looseBall(f.x1, f.y1);
      case 'out':
        return this.setRestart(r.restart.kind, r.restart.team, r.restart.x, r.restart.y);
      case 'offside':
        return;
      case 'shot':
        return this.shotLanded(f, r);
    }
  }

  private looseBall(x: number, y: number, attackerShare = 1) {
    if (this.pb) return this.spill(this.lastTouch, x, y);
    const list = [...this.bodies.values()].filter((b) => hyp(b.x - x, b.y - y) < 12);
    const pool = list.length ? list : [this.nearest([...this.bodies.values()], x, y)!];
    const winner = this.rng.weighted(pool, (b) => (1 / (1 + hyp(b.x - x, b.y - y)) ** 2) * (b.team === this.poss ? attackerShare : 1) * (0.6 + (this.e(b, 'anticipation') + this.e(b, 'acceleration')) / 50));
    this.bs = 'pending';
    this.ball.x = x;
    this.ball.y = y;
    this.pending = { by: winner, since: this.t };
  }

  private clearance(by: Body, x: number, y: number, header: false | 'header' | 'cross' = false) {
    if (this.pb) return this.clearPhys(by, x, y, header);
    const t = by.team;
    // A clearance goes as far as it can be hit: against a high line that can be
    // over the top, into the space behind for someone to chase.
    const tx = fx(t, clamp(fx(t, x) + 35 + this.rng.next() * 30 * (0.6 + this.e(by, 'strength') / 50), 38, 85));
    const ty = clamp(y + (this.rng.next() - 0.5) * 40, 2, H - 2);
    this.poss = t;
    // Defensive headers under pressure often go behind; a clearance on the ground rarely does.
    if (this.rng.chance(header === 'cross' ? 0.2 : header ? 0.04 : 0.015)) {
      // Headed behind for a corner.
      const att: 0 | 1 = t === 0 ? 1 : 0;
      this.launch({ kind: 'clear', from: by, x1: fx(att, W + 1), y1: y < H / 2 ? -1 : H + 1, speed: 14, peak: 2, res: { type: 'out', restart: { kind: 'corner', team: att, x: fx(att, W - 0.5), y: y < H / 2 ? 0.5 : H - 0.5 } } });
      return;
    }
    if (this.rng.chance(0.18)) {
      const side = ty < H / 2 ? -0.5 : H + 0.5;
      this.launch({ kind: 'clear', from: by, x1: tx, y1: side, speed: 20, peak: 9, res: { type: 'out', restart: { kind: 'throw', team: t === 0 ? 1 : 0, x: tx, y: side < 0 ? 0 : H } } });
      return;
    }
    this.launch({ kind: 'clear', from: by, x1: tx, y1: ty, speed: 21, peak: 10, res: { type: 'loose' } });
  }

  // ======================= decisions =======================

  private decide(c: Body) {
    const t = c.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const cx = fx(t, c.x);
    const cy = fy(t, c.y);
    const tac = this.tactics[t];
    const ment = this.ment(t);
    const crea = this.e(c, 'creativity');
    // What the ball is worth at a spot: under the decision model, what it really leads to (brain.worth).
    const val = this.br ? worth : value;
    const press = this.minDist(d, c.x, c.y);
    const opts: { U: number; go: () => void; k?: string; dir?: number; keep?: number }[] = [];
    // Losing the ball costs more when few of us are behind it to stop a counter.
    let behind = 0;
    for (const m of this.teamBodies(t)) if (!this.isGk(m) && fx(t, m.x) < cx - 4) behind++;
    // Mentality is appetite for risk: attacking teams accept more ball losses for progress.
    const turnover = (SPATIAL.turnoverCost * (1 + 2 * Math.max(0, 5 - behind) / 5)) / ment.risk;
    const mineX = this.br ? this.teamBodies(t).filter((m) => !this.isGk(m)).map((m) => fx(t, m.x)) : [];
    // Getting it upfield is worth what we can do with it there: how many of us can be round the ball by then,
    // against how many of them are still between it and their goal. Alone against a set defence it is worth
    // waiting for help; with them caught upfield it is worth going at once.
    const theirX = this.br ? this.teamBodies(d).filter((o) => !this.isGk(o)).map((o) => fx(t, o.x)) : [];
    const numbers = (x: number, dt: number) => {
      if (!this.br || x < 45 || x > W - 13) return 1;
      const N = SPATIAL.brain.numbers;
      let us = 0;
      for (const mx of mineX) us += sig((mx + N.pace * dt - (x - N.reach)) / 3);
      let them = 0;
      for (const ox of theirX) them += sig((ox + N.pace * 0.6 * dt - x) / 3);
      const s = clamp(us / Math.max(1, them * N.share), N.range[0], N.range[1]);
      const fade = clamp((x - 45) / 10, 0, 1) * clamp((W - 13 - x) / 12, 0, 1);
      return 1 + (s - 1) * fade;
    };
    // He runs flat out at a side caught short, or when somebody is on him; otherwise he brings it forward and lets the others get up.
    const carryPace = (x: number) => {
      const jog = SPATIAL.brain.jog[tac.tempo];
      if (press < 4 || cx > W - 25) return 99;
      let them = 0;
      for (const ox of theirX) if (ox > x) them++;
      let us = 1;
      for (const mx of mineX) if (mx > x - 10) us++;
      return jog + 4 * clamp((us / Math.max(1, them) - 0.5) / 0.4, 0, 1);
    };
    // What losing it at a spot costs. A side set up to defend fears it more, and will give it away further up instead.
    const lossAt = (x: number, y: number) => this.br
      ? (SPATIAL.brain.worth.loss * (1 - x / W) ** 2 + SPATIAL.brain.worth.lossBase) / ment.risk
      : val(W - x, H - y) * SPATIAL.lossWeight + turnover;
    const lossHere = lossAt(cx, cy);
    const offLine = this.offsideLine(t);
    const cdm = this.dm(c);
    // Sitting back: how much he wants it away from his own goal rather than kept, which fades as the ball gets upfield.
    const sit = this.b3 ? Math.max(0, 1 - ment.risk) * clamp((SPATIAL.brain.ball.sitTo - cx) / 20, 0, 1) : 0;

    // 1. Shoot
    // Nobody can score straight from a throw-in.
    const xgNow = cx > 66 && !this.isGk(c) && this.placed !== 'throw' ? this.shotXg(c, false) : 0;
    if (xgNow >= 0.03) {
      const xg = xgNow;
      const tendency = 0.8 + this.e(c, 'finishing') / 40;
      const far = hyp(W - cx, cy - H / 2) > 20 ? 0.75 : 1;
      // Players see the bodies in the way: shooting into a wall is a poor option.
      const open = this.br ? 1 : 1 - this.blockOdds(c).pBlock;
      const doubt = this.shootsWith(c) === 'weak' ? 1 / (1 + SPATIAL.tune.foot.doubt * (this.weakFoot(c) - 1)) : 1;
      const keen = far < 1 && this.has(c, 'long_shots') ? SPATIAL.tune.trait.longShot : 1;
      opts.push({ U: (xg * doubt * keen * open * (this.br ? 1 : SPATIAL.shotBias) * ment.shot * tendency * far + (this.br ? SPATIAL.brain.worth.after : 0.003)) * cdm.shot, go: () => this.shoot(c, {}), dir: Math.atan2(H / 2 - c.y, fx(t, W) - c.x) });
    }

    // 2. Passes (ground, through, long, cross)
    const TT = SPATIAL.brain.tech;
    const misread = this.b4 && TT.misread ? TT.misread * clamp(Math.exp((TT.at - (this.e(c, 'decisions') + this.e(c, 'vision')) / 2) * TT.read), 0.4, 2) : 0;
    const TR = SPATIAL.tune.trait;
    const throughKeen = this.has(c, 'killer_pass') ? TR.through : 1;
    const longKeen = this.has(c, 'long_passes') ? TR.long : 1;
    const crossKeen = (this.has(c, 'whips_crosses') ? TR.cross : 1) / (this.b6 ? 1 + SPATIAL.tune.foot.doubt * (this.crossFoot(c).stray - 1) : 1);
    const manKeen = this.has(c, 'runs_at_men') ? TR.takeOn : 1;
    // Out by the line on the side his good foot isn't, he is worth less than inside: that is why such wingers cut in.
    const wideLoss = this.b6 && c.player.foot ? SPATIAL.tune.foot.wide * (5 - (c.player.weakFoot ?? 3)) : 0;
    const suits = (px: number, py: number) => !wideLoss || px < W - 32 || !this.wrongSide(c, py) ? 1 : 1 - wideLoss * clamp((Math.abs(py - H / 2) - 10) / 14, 0, 1);
    const wideFinal = cx > 78 && Math.abs(cy - H / 2) > 13;
    for (const m of this.teamBodies(t)) {
      if (m === c) continue;
      const mx = fx(t, m.x);
      const my = fy(t, m.y);
      const dist0 = hyp(m.x - c.x, m.y - c.y);
      if (dist0 < 4 || dist0 > 60) continue;
      if (this.isGk(m) && (press > 6 || cx > 30)) continue;
      // Offside position now = can't be passed to.
      if (mx > offLine + 0.3 + this.rng.normal() * 0.9 * (1.4 - this.e(c, 'offTheBall') / 20) && mx > cx) continue;
      let kind: FlightKind = dist0 > 30 ? 'long' : 'pass';
      const running = m.run?.phase === 'go';
      if (running && mx > cx + 4) kind = 'through';
      if (wideFinal && inBox(mx, my)) kind = 'cross';
      // A runner can also be found with a ball over the top of the defence.
      const variants: [FlightKind, boolean][] = [[kind, false]];
      if (running && mx > cx + 4 && dist0 > 15 && kind !== 'cross') variants.push(['long', true]);
      // With a real ball, a long pass can go along the ground too.
      if (this.pb && kind === 'long' && dist0 < 45) variants.push(['pass', false]);
      for (const [vk, overTop] of variants) {
      const kind = vk;
      const plan = this.planPass(c, m, kind, overTop);
      if (!plan) continue;
      // He sees roughly whether it will get there, not exactly: a good reader of the game is seldom far out.
      if (misread) plan.p = sig(Math.log(plan.p / (1 - plan.p)) + misread * this.rng.normal());
      const tx = fx(t, plan.x);
      const ty = fy(t, plan.y);
      // A ball into space behind the line is worth more than the spot itself:
      // the runner has room to carry it on toward goal.
      const vx = this.br ? Math.max(this.spaceAhead(t, tx, ty), running && tx > offLine - 2 ? this.breakAhead(t, tx, ty, this.minDistOutfield(d, plan.x, plan.y) - 2) : tx) : running && tx > offLine - 2 ? (this.br ? this.breakAhead(t, tx, ty, this.minDistOutfield(d, plan.x, plan.y) - 2) : Math.min(W - 12, tx + clamp(this.minDistOutfield(d, plan.x, plan.y) - 2, 0, 15) * 0.8)) : tx;
      // Look one step ahead: a receiver with an opponent on him may well lose it,
      // and that matters most deep in our own half.
      const dRecv = this.minDist(d, plan.x, plan.y);
      const recvRisk = kind === 'cross' ? 0 : 0.3 * Math.exp(-dRecv / 3.5);
      const open = this.br && SPATIAL.brain.seeMarkers && kind !== 'cross' && vx > 60 ? this.openAt(t, fx(t, vx), plan.y) : 1;
      let U = plan.p * (val(vx, ty, kind === 'cross', open) * (kind === 'cross' ? 1 : numbers(tx, plan.dur + 0.5)) - recvRisk * lossAt(tx, ty)) - (1 - plan.p) * lossAt((cx + tx) / 2, (cy + ty) / 2);
      // Tempo: slow = favour safe, fast = favour forward.
      if (tac.tempo === 'slow' && !this.b3) U += 0.004 * (plan.p - 0.8);
      if (tac.tempo === 'fast') U += 0.00008 * (tx - cx);
      U += (sit ? SPATIAL.brain.ball.direct * sit : this.b3 && ment.risk < 1 ? 0 : 0.00012 * (ment.risk - 1)) * (tx - cx);
      // On the break, go forward quickly before the other side gets back.
      if (this.t < this.breakUntil[t]) U += 0.00008 * (ment.counter - 0.85) * 2 * (tx - cx);
      if (kind === 'cross' && tac.width === 'wide') U *= 1.1;
      if (kind === 'through' || kind === 'long') U = lean(U, cdm.through * (kind === 'through' || overTop ? throughKeen : longKeen));
      else if (kind === 'cross') U = lean(U, cdm.cross * (0.85 + 0.15 * this.dm(m).box) * crossKeen);
      else if (dist0 < 16) U = lean(U, cdm.safe);
      opts.push({ U, go: () => this.executePass(c, m, kind, plan, overTop), k: (overTop ? 'over' : kind) + ':' + plan.p.toFixed(2) + '@' + Math.round(tx), dir: Math.atan2(plan.y - c.y, plan.x - c.x), keep: plan.p * (1 - recvRisk) });
      }
    }

    // 3. Carry
    if (!this.placed && (!this.isGk(c) || press > 12)) {
      const goalAng = Math.atan2(H / 2 - cy, W - cx);
      const runLen = this.br && cx > 25 && theirX.filter((ox) => ox > cx - 1).length <= SPATIAL.brain.breakAt ? Math.min(18, this.roomAhead(t, cx, cy) * 0.7) : 0;
      // He can also take it sideways or back, away from trouble.
      for (const da of this.br ? SPATIAL.brain.ways : [0, 0.6, -0.6, 1.2, -1.2]) {
        const a = (cx < 70 ? 0 : goalAng * 0.7) + da;
        // In the crowded last 20 m a dribble gains a few metres, not seven.
        const len = cx > W - 20 ? 4 : 7;
        const px = clamp(cx + Math.cos(a) * len, 2, W - 1.5);
        const py = clamp(cy + Math.sin(a) * len, 1.5, H - 1.5);
        // A keeper doesn't go for a walk with it.
        if (this.b5 && this.isGk(c) && (px > SPATIAL.brain.keeper.area[0] + 2 || Math.abs(py - H / 2) > SPATIAL.brain.keeper.area[1])) continue;
        const ax = fx(t, px);
        const ay = fy(t, py);
        // Is someone standing in the way? Then it's a take-on.
        let blocker: Body | null = null;
        let bd = 2.4;
        for (const o of this.teamBodies(d)) {
          if (this.isGk(o) && fx(d, o.x) > 16) continue;
          if (o.stumble > this.t) continue;
          const sd = this.segDist(c.x, c.y, ax, ay, o);
          const end = hyp(o.x - ax, o.y - ay);
          const dd = Math.min(sd, end);
          if (dd < bd) {
            bd = dd;
            blocker = o;
          }
        }
        if (!blocker) {
          const space = (px > W - 32 ? 0.7 : 1) * Math.min(this.minDist(d, ax, ay), this.minDist(d, (ax + c.x) / 2, (ay + c.y) / 2) + 1);
          const pLose = clamp(0.04 + 0.35 * Math.exp(-space / 3), 0.04, 0.4);
          const U = (1 - pLose) * val(px, py, false, px > 60 ? this.openAt(t, ax, ay) : 1) * suits(px, py) * numbers(px, len / 6) - pLose * lossHere;
          opts.push({ U: lean(U, cdm.carry), go: () => this.startCarry(c, ax, ay, this.br ? carryPace(px) : undefined), k: 'carry', dir: Math.atan2(ay - c.y, ax - c.x), keep: 1 - pLose });
          // A clear run ahead of him: he can keep going for as long as nobody comes across.
          if (runLen > len + 3 && da === 0) {
            const qx = clamp(cx + Math.cos(a) * runLen, 2, W - 1.5);
            const qy = clamp(cy + Math.sin(a) * runLen, 1.5, H - 1.5);
            const Uq = (1 - pLose) * val(qx, qy, false, qx > 60 ? this.openAt(t, fx(t, qx), fy(t, qy)) : 1) * numbers(qx, runLen / 6) - pLose * lossHere;
            opts.push({ U: lean(Uq, cdm.carry), go: () => this.startCarry(c, fx(t, qx), fy(t, qy), carryPace(qx), runLen / 6), k: 'run', dir: Math.atan2(fy(t, qy) - c.y, fx(t, qx) - c.x), keep: 1 - pLose });
          }
        } else {
          const o = blocker;
          const { pBeat, pFoul } = this.takeOnOdds(o, c);
          const U = pBeat * val(px, py, false, px > 60 ? this.openAt(t, ax, ay, o) : 1) * suits(px, py) * numbers(px, len / 5) + pFoul * val(cx, cy) * 1.15 - (1 - pBeat - pFoul) * lossHere * 1.2;
          opts.push({ U: lean(U, cdm.carry * manKeen), go: () => this.takeOn(c, o, ax, ay), k: 'takeon:' + pBeat.toFixed(2), dir: Math.atan2(ay - c.y, ax - c.x), keep: pBeat + pFoul });
        }
      }
    }

    // Or keep it where he is for a moment, his body between the ball and whoever is near, while the others move.
    if (this.br && !this.placed && !this.isGk(c)) {
      const pLose = clamp(0.04 + SPATIAL.brain.hold.lose * Math.exp(-press / 3), 0.04, 0.4);
      const U = (1 - pLose) * val(cx, cy, false, cx > 60 ? this.openAt(t, c.x, c.y) : 1) - pLose * lossHere;
      opts.push({ U, go: () => { this.carry = null; this.decideAt = this.t + SPATIAL.brain.hold.time; }, k: 'hold', keep: 1 - pLose });
    }

    // 4. Clear / long ball out of trouble
    // A side set up to defend (low appetite for risk) gets it away sooner,
    // under less pressure, instead of trying to play out from the back.
    const safety = this.v2 && !this.br ? Math.max(0, 1 - ment.risk) : 0;
    const early = SPATIAL.brain.ball.clear;
    if (cx < 28 + 40 * safety + early[0] * sit && press < 5 + 15 * safety + early[1] * sit) {
      // A clearance lands around halfway as a 50-50: worth it only when keeping
      // the ball here is riskier than giving it up up there.
      const U = 0.45 * val(50, H / 2) - 0.55 * (this.br ? lossAt(50, H / 2) : val(W - 50, H / 2) + SPATIAL.turnoverCost * 0.5) + SPATIAL.safetyFirst * safety + (sit ? SPATIAL.brain.ball.direct * sit * (50 - cx) : 0);
      opts.push({ U, go: () => this.clearance(c, c.x, c.y), k: 'clear', keep: 0.45 });
    }

    if (!opts.length) {
      // Nobody to give a dead ball to: it goes long.
      if (this.placed) return this.clearance(c, c.x, c.y);
      this.decideAt = this.t + 0.5;
      return;
    }
    // Having it still is worth something in itself to a side that wants the ball, and less to one that plays without it.
    if (this.b3) {
      const K = SPATIAL.brain.ball;
      const keep = K.keep[tac.tempo] - K.keepRisk * sit + (this.b4 ? clamp(this.edge(t) * TT.trust, 0, TT.trustMax) : 0) + (this.b5 ? SPATIAL.brain.settle.keep : 0);
      if (keep) for (const o of opts) o.U += keep * (o.keep ?? 0);
    }
    // Playing it behind him means turning first, with whoever is near closing in on him.
    // (Not at a dead ball: he has walked round it before he takes it.)
    if (this.br && !this.placed) for (const o of opts) {
      const turn = o.dir === undefined ? 0 : this.turnTime(c, o.dir);
      if (!turn) continue;
      const T = SPATIAL.brain.turn;
      const lose = T.lose * clamp(1 - (press - 1.2) / (T.close * turn), 0, 1);
      o.U = (1 - lose) * o.U - lose * lossHere;
      const go = o.go;
      const dir = o.dir!;
      if (turn > DT / 2) o.go = () => { this.turning = { dir, until: this.t + turn }; this.decideAt = this.t + turn; };
      else o.go = go;
    }
    const tau = SPATIAL.noise * (1.4 - this.e(c, 'decisions') / 20) * (0.3 + 0.7 * value(cx, cy) / 0.05);
    let best = opts[0];
    let bestS = -Infinity;
    // Which way to take it is one choice, not nine: he picks the best way first, then weighs that against the passes.
    if (this.br && SPATIAL.brain.oneCarry) {
      const run = opts.filter((o) => o.k === 'carry' || o.k === 'run' || o.k?.startsWith('takeon'));
      if (run.length > 1) {
        const top = run.reduce((a, b) => (b.U > a.U ? b : a));
        for (let i = opts.length - 1; i >= 0; i--) if (opts[i] !== top && run.includes(opts[i])) opts.splice(i, 1);
        best = opts[0];
      }
    }
    for (const o of opts) {
      // Gumbel noise: a softmax pick, sharper for better decision makers.
      const s = o.U - tau * Math.log(-Math.log(Math.max(1e-9, this.rng.next())));
      if (s > bestS) {
        bestS = s;
        best = o;
      }
    }
    void crea;
    best.go();
  }

  private startCarry(c: Body, x: number, y: number, pace?: number, dur?: number) {
    if (this.br) c.face = Math.atan2(y - c.y, x - c.x);
    this.carry = { x, y, until: this.t + (dur ?? 0.9 + this.rng.next() * 1.0), pace };
    this.carriedAt = this.t;
    this.decideAt = this.carry.until;
  }

  /** Where a pass would go and how likely it is to arrive (deterministic estimate). */
  private planPass(c: Body, m: Body, kind: FlightKind, overTop = false): { x: number; y: number; p: number; dur: number; speed: number; peak: number } | null {
    const t = c.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const crea = this.e(c, kind === 'through' ? 'vision' : kind === 'cross' ? 'crossing' : 'passing');
    const lofted = kind === 'long' || kind === 'cross';
    const speed = lofted ? SPATIAL.loftSpeed : SPATIAL.passSpeed + 0.25 * crea;
    let dist = hyp(m.x - c.x, m.y - c.y);
    let dur = dist / speed + (lofted ? 0.35 : 0.05);
    // Lead the receiver.
    const lead = kind === 'through' || overTop ? 1.0 : 0.55;
    let x = m.x + m.vx * dur * lead;
    let y = m.y + m.vy * dur * lead;
    // A runner is played into the space ahead of him, so he meets the ball in
    // stride at full pace instead of getting there first and waiting.
    if (this.v2 && (kind === 'through' || overTop) && m.run?.phase === 'go') {
      const rx = m.tx - m.x;
      const ry = m.ty - m.y;
      const rl = hyp(rx, ry);
      if (rl > 1) {
        const reach = this.topSpeed(m) * dur * SPATIAL.runOnto;
        x = m.x + (rx / rl) * reach;
        y = m.y + (ry / rl) * reach;
      }
    }
    if (kind === 'through' || overTop) {
      const dir = t === 0 ? 1 : -1;
      x += dir * 2.5;
    }
    x = clamp(x, 1, W - 1);
    y = clamp(y, 1, H - 1);
    dist = hyp(x - c.x, y - c.y);
    dur = dist / speed + (lofted ? 0.35 : 0.05);
    if (this.pb) {
      const o = this.passOdds(c, m, kind, overTop, x, y);
      return { x, y, p: o.p, dur: o.dur, speed, peak: lofted ? 3 + dist * 0.12 : kind === 'through' ? 0.3 : 0 };
    }
    let p = 1 - dist * SPATIAL.passErrPerM * (1.35 - crea / 20) * (kind === 'through' ? 1.4 : 1);
    if (lofted) {
      // Contest where it lands.
      const opp = this.nearest(this.teamBodies(d), x, y);
      if (opp) {
        // The passer knows a long ball can drift toward the defender.
        const reach = this.topSpeed(opp) * dur * 0.85 + 1.5 + this.loftError(c, dist, kind === 'cross');
        const od = hyp(opp.x - x, opp.y - y);
        if (od < reach) {
          const A = 0.6 * this.e(m, 'heading') + 0.4 * this.e(m, 'strength');
          const D = this.isGk(opp) ? 0.5 * this.e(opp, 'goalkeeping') + 0.5 * this.e(opp, 'physical') : 0.4 * this.e(opp, 'heading') + 0.3 * this.e(opp, 'marking') + 0.3 * this.e(opp, 'strength');
          const closeness = clamp(1 - od / reach, 0, 1);
          p *= 1 - closeness * (1 - sig((A - D) * 0.22) * 0.9) - (kind === 'cross' ? 0.18 : 0.05);
        }
      }
    } else {
      for (const o of this.teamBodies(d)) {
        const pi = this.interceptChance(c, x, y, dur, o);
        p *= 1 - pi;
      }
      // Pressure on the receiver.
      const dr = this.minDist(d, x, y);
      if (dr < 2.5) p *= 1 - 0.22 * (2.5 - dr) / 2.5;
    }
    p = clamp(p, 0.01, 0.995);
    return { x, y, p, dur, speed, peak: lofted ? 3 + dist * 0.12 : kind === 'through' ? 0.3 : 0 };
  }

  /** Typical landing error (m) of a lofted ball over this distance. */
  private loftError(c: Body, dist: number, cross = false): number {
    return dist * 0.07 * (1.35 - this.e(c, cross ? 'crossing' : 'passing') / 20);
  }

  private interceptChance(c: Body, x: number, y: number, dur: number, o: Body): number {
    const dx = x - c.x;
    const dy = y - c.y;
    const L2 = dx * dx + dy * dy || 1;
    let s = ((o.x - c.x) * dx + (o.y - c.y) * dy) / L2;
    s = clamp(s, 0.04, 1);
    const px = c.x + dx * s;
    const py = c.y + dy * s;
    const perp = hyp(o.x - px, o.y - py);
    if (perp > 14) return 0;
    const tb = s * dur;
    const reach = Math.max(0, perp - (this.isGk(o) ? 1.6 : 1.0)) / (this.topSpeed(o) * 0.85) + SPATIAL.reachReact;
    const margin = reach - tb;
    const skill = this.isGk(o) ? 0.8 + this.e(o, 'goalkeeping') / 60 : 0.75 + 0.25 * (this.e(o, 'anticipation') / 14);
    return (SPATIAL.interceptMax / (1 + Math.exp(margin * SPATIAL.interceptSharp))) * skill;
  }

  private executePass(c: Body, m: Body, kind: FlightKind, plan: { x: number; y: number; p: number; dur: number; speed: number; peak: number }, overTop = false) {
    if (this.pb) return this.passPhys(c, m, kind, plan, overTop);
    const t = c.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    this.counters.get(c.id)!.passes++;
    const lofted = kind === 'long' || kind === 'cross';
    // Offside check on the receiver as the ball is played.
    const offLine = this.offsideLine(t);
    // The receiver keeps moving while the pass is shaped: a runner timed to the
    // moment can still be a step past the line when the ball is struck.
    const mAtStrike = m.x + m.vx * 0.1;
    if (fx(t, mAtStrike) > offLine + 0.4 && fx(t, mAtStrike) > fx(t, c.x)) {
      this.launchRaw(kind, c, plan.x, plan.y, plan.dur, plan.peak, { type: 'offside' });
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'offside', players: [m.id], importance: 0, pos: this.evPos(m.x, m.y), t: this.t });
      this.setRestart('freekick', d, m.x, m.y);
      // The flight still plays out visually, but the whistle has gone.
      this.flight = { kind, from: c, x0: this.ball.x, y0: this.ball.y, x1: plan.x, y1: plan.y, t0: this.t, dur: Math.min(plan.dur, 1), peak: plan.peak, res: { type: 'offside' } };
      this.bs = 'dead';
      return;
    }
    // Draw the outcome now; the viewer shows it as the ball travels.
    let res: FlightRes;
    let x1 = plan.x;
    let y1 = plan.y;
    let dur = plan.dur;
    let cut = false;
    if (lofted) {
      const overhit = 0.03 + hyp(plan.x - c.x, plan.y - c.y) * 0.0005 * (1.35 - this.e(c, kind === 'cross' ? 'crossing' : 'passing') / 20);
      if (this.rng.chance(overhit)) {
        const r = this.outOfPlayFrom(t, plan.x, plan.y, kind === 'cross');
        x1 = r.x;
        y1 = r.y;
        res = { type: 'out', restart: r.restart };
      } else {
        // A ball in the air is harder to place: it lands off target by more the
        // longer it is, less for a good passer, and the receiver has to get there.
        const err = this.loftError(c, hyp(plan.x - c.x, plan.y - c.y), kind === 'cross');
        x1 = clamp(plan.x + this.rng.normal() * err, 1, W - 1);
        y1 = clamp(plan.y + this.rng.normal() * err, 1, H - 1);
        res = this.aerialRes(c, m, x1, y1, plan.dur, kind === 'cross' ? 1 : 0.6);
      }
    } else {
      res = { type: 'receive', by: m };
      // Each defender along the path gets a go, nearest along the line first.
      const opps = this.teamBodies(d)
        .map((o) => ({ o, s: this.projS(c, plan.x, plan.y, o) }))
        .sort((a, b) => a.s - b.s);
      const accuracy = 1 - hyp(plan.x - c.x, plan.y - c.y) * SPATIAL.passErrPerM * (1.35 - this.e(c, kind === 'through' ? 'vision' : 'passing') / 20) * (kind === 'through' ? 1.4 : 1);
      if (!this.rng.chance(accuracy)) {
        // Misplaced: either out of play, or to the nearest opponent near the target.
        const opp = this.nearest(this.teamBodies(d), plan.x, plan.y);
        if (this.rng.chance(0.45)) {
          const r = this.outOfPlayFrom(t, plan.x, plan.y, false);
          x1 = r.x;
          y1 = r.y;
          dur = hyp(x1 - c.x, y1 - c.y) / plan.speed + 0.05;
          res = { type: 'out', restart: r.restart };
        } else if (opp) {
          x1 = (plan.x * 2 + opp.x) / 3;
          y1 = (plan.y * 2 + opp.y) / 3;
          dur = hyp(x1 - c.x, y1 - c.y) / plan.speed + 0.05;
          res = { type: 'intercept', by: opp };
        }
      } else {
        for (const { o, s } of opps) {
          if (this.rng.chance(this.interceptChance(c, plan.x, plan.y, plan.dur, o))) {
            const ss = clamp(s, 0.08, 1);
            x1 = c.x + (plan.x - c.x) * ss;
            y1 = c.y + (plan.y - c.y) * ss;
            dur = plan.dur * ss;
            res = { type: 'intercept', by: o };
            cut = true;
            break;
          }
        }
        if (res.type === 'receive') {
          const dr = this.minDist(d, plan.x, plan.y);
          if (dr < 2.5 && this.rng.chance(0.22 * (2.5 - dr) / 2.5)) {
            const opp = this.nearest(this.teamBodies(d), plan.x, plan.y)!;
            res = { type: 'intercept', by: opp };
          }
        }
      }
    }
    if (res.type === 'intercept') {
      const by = res.by;
      const cnt = this.counters.get(by.id)!;
      if (cut) cnt.interceptions++;
      const ax = fx(t, x1);
      const imp = ax > 70 ? 1 : this.rng.chance(0.06) ? 1 : 0;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: d, kind: 'interception', players: ax > 60 ? [by.id, c.id] : [by.id], importance: imp, pos: this.evPos(x1, y1), t: this.t + dur });
    } else if (res.type === 'receive' || (res.type === 'aerial' && res.by.team === t)) {
      this.counters.get(c.id)!.passesDone++;
    }
    this.lastPass = { from: c, to: m, kind, t: this.t, fromX: fx(t, c.x), fromY: fy(t, c.y), toX: fx(t, x1) };
    if (this.v2 && (kind === 'through' || kind === 'long') && m.run?.phase === 'go' && res.type !== 'out') this.caughtTurning(t, x1, y1);
    this.launchRaw(kind, c, x1, y1, dur, plan.peak, res);
  }

  /**
   * A ball played over or through a line: the defenders it goes past were
   * facing the play and have to turn before they can chase. Those already on
   * their way back are not caught out.
   */
  private caughtTurning(t: 0 | 1, x1: number, y1: number) {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const lx = fx(t, x1);
    const [lo, hi] = SPATIAL.turn;
    for (const o of this.teamBodies(d)) {
      if (this.isGk(o)) continue;
      const ox = fx(t, o.x);
      if (ox > lx - 1 || lx - ox > 35 || Math.abs(o.y - y1) > 25) continue;
      const back = t === 0 ? o.vx : -o.vx; // his speed toward his own goal
      if (back > 2) continue;
      o.turn = Math.max(o.turn, this.t + lo + (hi - lo) * (1 - this.e(o, 'anticipation') / 20));
    }
  }

  /**
   * Rest defence: when the ball is lost, players who had pushed on beyond it
   * were facing the other goal and need a moment to turn and get back. The
   * more a side commits (its appetite for risk), the longer that moment; the
   * men near the ball can still counter-press straight away.
   */
  private caughtUpfield(lost: 0 | 1, winner: Body) {
    const bx = fx(lost, winner.x);
    const [lo, hi] = SPATIAL.turn;
    const commit = SPATIAL.commitLag * this.ment(lost).risk;
    for (const o of this.teamBodies(lost)) {
      if (this.isGk(o)) continue;
      if (fx(lost, o.x) < bx + 6 || hyp(o.x - winner.x, o.y - winner.y) < 10) continue;
      const lag = (commit * (lo + (hi - lo) * (1 - this.e(o, 'anticipation') / 20))) / hi;
      o.turn = Math.max(o.turn, this.t + lag);
    }
  }

  private projS(c: Body, x: number, y: number, o: Body) {
    const dx = x - c.x;
    const dy = y - c.y;
    const L2 = dx * dx + dy * dy || 1;
    return ((o.x - c.x) * dx + (o.y - c.y) * dy) / L2;
  }

  /** Decide an aerial ball at its landing spot. */
  private aerialRes(c: Body, target: Body | null, x: number, y: number, dur: number, defBoost: number): FlightRes {
    const t = c.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    // GK claims in his six-yard box/area.
    const gk = this.gkOf(d);
    const dx = fx(d, x);
    if (gk && dx < 13 && Math.abs(y - H / 2) < 12) {
      const pClaim = (dx < 6 ? 0.34 : 0.14) * (this.e(gk, 'goalkeeping') / 14);
      if (this.rng.chance(pClaim)) return { type: 'aerial', by: gk, attackWon: false };
    }
    const reachOf = (b: Body) => this.topSpeed(b) * dur * 0.85 + 1.5;
    const atts = this.teamBodies(t).filter((b) => b !== c && hyp(b.x - x, b.y - y) < reachOf(b));
    if (target && !atts.includes(target)) atts.push(target);
    const defs = this.teamBodies(d).filter((b) => !this.isGk(b) && hyp(b.x - x, b.y - y) < reachOf(b));
    // A ball dropping behind the defence: the keeper can come out and sweep.
    if (gk && dx >= 13 && dx < 26 && hyp(gk.x - x, gk.y - y) < reachOf(gk) * this.dm(gk).rush) defs.push(gk);
    const best = (list: Body[], f: (b: Body) => number) => list.reduce<Body | null>((a, b) => (!a || f(b) > f(a) ? b : a), null);
    const aScore = (b: Body) => (0.6 * this.e(b, 'heading') + 0.4 * this.e(b, 'strength')) * (1 - hyp(b.x - x, b.y - y) / (reachOf(b) * 2.2));
    const dScore = (b: Body) => (this.isGk(b) ? 0.5 * this.e(b, 'goalkeeping') + 0.5 * this.e(b, 'physical') : 0.4 * this.e(b, 'heading') + 0.3 * this.e(b, 'marking') + 0.3 * this.e(b, 'strength')) * (1 - hyp(b.x - x, b.y - y) / (reachOf(b) * 2.2));
    const A = best(atts, aScore);
    const D = best(defs, dScore);
    if (!D) return A ? { type: 'aerial', by: A, attackWon: true } : { type: 'loose' };
    if (!A) return { type: 'aerial', by: D, attackWon: false };
    const crowd = 1 + 0.12 * Math.max(0, defs.length - atts.length);
    const pA = sig((aScore(A) - dScore(D)) * 0.25) * (1 - 0.25 * defBoost) / crowd;
    return this.rng.chance(pA) ? { type: 'aerial', by: A, attackWon: true } : { type: 'aerial', by: D, attackWon: false };
  }

  private outOfPlayFrom(t: 0 | 1, x: number, y: number, cross: boolean): { x: number; y: number; restart: Omit<Restart, 'at' | 'taker'> } {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    if (cross || fx(t, x) > W - 4) {
      const gx = fx(t, W + 1);
      return { x: gx, y: clamp(y + (this.rng.next() - 0.5) * 10, 5, H - 5), restart: { kind: 'goalkick', team: d, x: fx(d, 5.5), y: H / 2 + (this.rng.chance(0.5) ? -9 : 9) } };
    }
    const side = y < H / 2 ? -1 : H + 1;
    const ox = clamp(x + (this.rng.next() - 0.5) * 8, 2, W - 2);
    return { x: ox, y: side, restart: { kind: 'throw', team: d, x: ox, y: side < 0 ? 0 : H } };
  }

  private launchRaw(kind: FlightKind, from: Body, x1: number, y1: number, dur: number, peak: number, res: FlightRes) {
    this.bs = 'flight';
    this.owner = null;
    this.carry = null;
    this.flight = { kind, from, x0: this.ball.x, y0: this.ball.y, x1, y1, t0: this.t, dur: Math.max(0.15, dur), peak, res };
    this.flights.push({ kind, t0: this.t, dur: this.flight.dur, x0: this.ball.x, y0: this.ball.y, x1, y1, peak, outcome: res.type === 'shot' ? res.outcome : undefined });
    // Tell the player the ball is meant for where to go.
    const by = (res as { by?: Body }).by;
    if (by && res.type !== 'shot') by.task = { x: x1, y: y1 };
  }

  private launch(o: { kind: FlightKind; from: Body; x1: number; y1: number; speed: number; peak: number; res: FlightRes }) {
    const dur = hyp(o.x1 - this.ball.x, o.y1 - this.ball.y) / o.speed + 0.1;
    this.launchRaw(o.kind, o.from, o.x1, o.y1, dur, o.peak, o.res);
  }

  // ======================= shots =======================

  private shotXg(s: Body, header: boolean): number {
    const t = s.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const x = fx(t, s.x);
    const y = fy(t, s.y);
    let xg = xgAt(x, y) * (header ? 0.4 : 1);
    const press = this.minDist(d, s.x, s.y);
    if (press < 2.5) xg *= 0.62 + 0.15 * press;
    // Nobody between the shooter and goal apart from the keeper: one-on-one.
    const gx = fx(t, W);
    const between = this.teamBodies(d).filter((o) => !this.isGk(o) && this.segDist(s.x, s.y, gx, H / 2, o) < 2.2).length;
    if (this.br) {
      // How much of the goal he can actually see: bodies between him and it cover part of the mouth.
      xg *= 1 - 0.85 * this.goalCover(s);
      if (between === 0 && x > 80) xg *= 1.2;
      return clamp(xg, 0.01, 0.85);
    }
    if (between === 0 && x > 80) xg *= 1.2;
    if (between >= 2) xg *= 0.85;
    return clamp(xg, 0.01, 0.85);
  }

  /** Share of the goal mouth hidden behind outfield opponents, as the shooter sees it (spatial-0.15). */
  private goalCover(s: Body): number {
    const t = s.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const x = fx(t, s.x);
    const y = fy(t, s.y);
    const dx = W - x;
    const a1 = Math.atan2(H / 2 - GOAL_HALF - y, dx);
    const a2 = Math.atan2(H / 2 + GOAL_HALF - y, dx);
    const span = a2 - a1;
    if (span <= 0) return 0;
    const iv: [number, number][] = [];
    for (const o of this.teamBodies(d)) {
      if (this.isGk(o)) continue;
      const ox = fx(t, o.x) - x;
      const oy = fy(t, o.y) - y;
      if (ox <= 0.2) continue;
      const dd = hyp(ox, oy);
      const a = Math.atan2(oy, ox);
      // A body (and a leg he can get across) is about 0.9 m wide; close up he hides more.
      const w = Math.atan(0.45 / dd);
      const lo = Math.max(a1, a - w);
      const hi = Math.min(a2, a + w);
      if (hi > lo) iv.push([lo, hi]);
    }
    if (!iv.length) return 0;
    iv.sort((p, q) => p[0] - q[0]);
    let cov = 0;
    let [cl, ch] = iv[0];
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] > ch) {
        cov += ch - cl;
        [cl, ch] = iv[i];
      } else ch = Math.max(ch, iv[i][1]);
    }
    cov += ch - cl;
    return clamp(cov / span, 0, 1);
  }

  /** Chance the shot is blocked by defenders in the lane to goal, and by whom. */
  private blockOdds(s: Body, freekick = false): { blocker?: Body; pBlock: number } {
    const t = s.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const gx = fx(t, W);
    let blocker: Body | undefined;
    let bsd = Infinity;
    let keep = 1;
    for (const o of this.teamBodies(d)) {
      if (this.isGk(o)) continue;
      const sd = this.segDist(s.x, s.y, gx, H / 2, o);
      if (sd < 1.8) {
        keep *= 1 - SPATIAL.blockPer * (1.8 - sd) / 1.8 * (freekick ? 1.4 : 1);
        if (sd < bsd) {
          bsd = sd;
          blocker = o;
        }
      }
    }
    return { blocker, pBlock: 1 - keep };
  }

  /**
   * How open a spot is for a shot (0..1): defenders in the lane to goal would
   * block it, and one close by would hurry it, as in shoot(). `ignore` is a
   * defender the move would leave behind (the man being dribbled past).
   */
  private openAt(t: 0 | 1, ax: number, ay: number, ignore?: Body): number {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const gx = fx(t, W);
    let keep = 1;
    let near = Infinity;
    for (const o of this.teamBodies(d)) {
      if (o === ignore) continue;
      const dd = hyp(o.x - ax, o.y - ay);
      if (this.isGk(o)) continue;
      if (dd < near) near = dd;
      const sd = this.segDist(ax, ay, gx, H / 2, o);
      if (sd < 1.8) keep *= 1 - SPATIAL.blockPer * (1.8 - sd) / 1.8;
    }
    return keep * (near < 2.5 ? 0.62 + 0.15 * near : 1);
  }

  private segDist(x0: number, y0: number, x1: number, y1: number, o: Body) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const L2 = dx * dx + dy * dy || 1;
    const s = clamp(((o.x - x0) * dx + (o.y - y0) * dy) / L2, 0, 1);
    if (s <= 0.02 || s >= 0.98) return 99;
    return hyp(o.x - (x0 + dx * s), o.y - (y0 + dy * s));
  }

  private chanceType(s: Body, opts: { header?: boolean; corner?: boolean; freekick?: boolean; penalty?: boolean }): ChanceType {
    if (opts.penalty) return 'penalty';
    if (opts.freekick) return 'free_kick';
    if (opts.corner) return 'corner';
    if (opts.header) return 'cross';
    const t = s.team;
    const x = fx(t, s.x);
    const y = fy(t, s.y);
    const dist = hyp(W - x, y - H / 2);
    if (dist > 22) return 'long_shot';
    const lp = this.lastPass;
    if (lp && lp.to === s && this.t - lp.t < 6) {
      if (lp.kind === 'through') return 'through_ball';
      if (lp.kind === 'cross') return 'cross';
      if (lp.fromX > W - 20 && Math.abs(lp.fromY - H / 2) > 9 && lp.toX < lp.fromX) return 'cutback';
      if (this.carried > 8 || this.beatMan) return 'dribble';
      return 'open_play';
    }
    return 'dribble';
  }

  private gainT = 0;
  private shoot(s: Body, opts: { header?: boolean; corner?: boolean; freekick?: boolean; penalty?: boolean }) {
    if (this.pb) return this.shootPhys(s, opts);
    const t = s.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const chance = this.chanceType(s, opts);
    // A direct free kick: harder than an open shot from there before 0.12, now about as likely (the wall is the obstacle).
    let xg = opts.penalty ? 0.78 : this.shotXg(s, !!opts.header) * (opts.freekick ? (this.opts.setPieces === 1 ? 0.6 : 0.95) : 1);
    xg = Math.round(clamp(xg, 0.01, 0.85) * 100) / 100;
    const gk = this.gkOf(d);
    const far = hyp(fx(t, s.x) - W, fy(t, s.y) - H / 2) > 18;
    const skillAttr = opts.header ? 'heading' : far && !opts.penalty ? 'longShots' : 'finishing';
    const finish = 0.75 * this.e(s, skillAttr) + 0.25 * this.e(s, 'composure');
    const keeper = gk ? this.e(gk, 'goalkeeping') : 4;
    const slope = opts.penalty ? 0.5 : 1;
    const pGoal = clamp(xg * (1 + SPATIAL.finishSlope * slope * (finish - 12)) * (1 - SPATIAL.keeperSlope * slope * (keeper - 12)), 0.005, 0.95);
    // Blockers in the lane get there first: a shot into a crowd is often blocked.
    const gx = fx(t, W);
    const lane = opts.penalty ? { blocker: undefined, pBlock: 0 } : this.blockOdds(s, !!opts.freekick);
    const { blocker } = lane;
    // A direct free kick is struck up and over the wall: it hits it about a quarter
    // of the time (before 0.12 nearly every one was blocked and none went in).
    const pBlock = opts.freekick && this.opts.setPieces !== 1 ? Math.min(lane.pBlock, SPATIAL.wallBlock) : lane.pBlock;
    let outcome: ShotOutcome;
    if (blocker && this.rng.chance(pBlock)) outcome = 'blocked';
    else if (this.rng.chance(pGoal)) outcome = 'goal';
    else if (this.rng.chance(clamp(0.3 + 0.4 * xg + 0.02 * (keeper - 12), 0.15, 0.8))) outcome = gk ? 'saved' : 'goal';
    else outcome = 'off_target';

    const onTarget = outcome === 'goal' || outcome === 'saved';
    const sc = this.counters.get(s.id)!;
    sc.shots++;
    if (onTarget) sc.onTarget++;
    if (outcome === 'saved' && gk) this.counters.get(gk.id)!.saves++;
    if (outcome === 'blocked' && blocker) this.counters.get(blocker.id)!.tackles++;
    const lp = this.lastPass;
    const creator = lp && lp.to === s && lp.from !== s && this.t - lp.t < 7 && lp.from.team === t ? lp.from : undefined;
    if (creator) this.counters.get(creator.id)!.keyPasses++;

    // Where the ball goes.
    const gy = H / 2;
    let x1 = gx;
    let y1 = gy;
    let peak = opts.header ? 1.5 : 0.8;
    if (outcome === 'goal') y1 = gy + (this.rng.next() - 0.5) * 6.4;
    else if (outcome === 'saved') y1 = gy + (this.rng.next() - 0.5) * 5;
    else if (outcome === 'off_target') {
      const over = this.rng.chance(0.35);
      y1 = over ? gy + (this.rng.next() - 0.5) * 6 : gy + (this.rng.chance(0.5) ? 1 : -1) * (GOAL_HALF + 0.5 + this.rng.next() * 4);
      if (over) peak = 3.2;
    } else if (blocker) {
      x1 = blocker.x;
      y1 = blocker.y;
    }
    if (outcome === 'goal') x1 = fx(t, W + 1.2);
    if (outcome === 'saved' && gk) x1 = fx(t, W - 0.8);
    const speed = opts.header ? 13 : 23 + 0.3 * this.e(s, 'longShots');
    const dur = hyp(x1 - this.ball.x, y1 - this.ball.y) / speed + 0.05;
    if (gk && outcome === 'saved') gk.task = { x: x1, y: y1 };

    const assist = outcome === 'goal' && creator ? creator.id : undefined;
    const players = [s.id];
    if (creator) players.push(creator.id);
    if (outcome === 'saved' && gk) players.push(gk.id);
    if (outcome === 'blocked' && blocker) players.push(blocker.id);
    const importance = outcome === 'goal' ? 3 : xg >= 0.2 || chance === 'penalty' ? 3 : onTarget ? 2 : 1;
    this.push({
      minute: this.clockMinute(),
      extra: this.clockExtra(),
      team: t,
      kind: outcome === 'goal' ? 'goal' : 'shot',
      players,
      importance,
      pos: this.evPos(s.x, s.y),
      shot: { xg, outcome, chance, assist, onTarget },
      t: this.t,
      tEnd: this.t + dur,
    });
    if (outcome === 'goal') this.score[t]++;
    this.lastPass = null;
    this.launchRaw('shot', s, x1, y1, dur, peak, { type: 'shot', outcome, gk, blocker, xg });
  }

  private shotLanded(f: Flight, r: { outcome: ShotOutcome; gk?: Body; blocker?: Body; xg: number }) {
    const t = f.from.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    switch (r.outcome) {
      case 'goal':
        this.setRestart('kickoff', d, W / 2, H / 2, SPATIAL.restartDelay.goal as number);
        return;
      case 'off_target':
        this.setRestart('goalkick', d, fx(d, 5.5), H / 2 + (this.rng.chance(0.5) ? -9 : 9));
        return;
      case 'saved': {
        const gk = r.gk;
        if (gk) {
          gk.x = f.x1 - (t === 0 ? 0.3 : -0.3);
          gk.y = f.y1;
        }
        const hold = clamp(0.62 + 0.02 * ((gk ? this.e(gk, 'goalkeeping') : 10) - 12) - 0.5 * r.xg, 0.2, 0.85);
        if (gk && this.rng.chance(hold)) return this.gain(gk, { held: true });
        if (this.rng.chance(0.3)) return this.cornerFor(t, f.y1);
        const rx = fx(t, W - 7 - this.rng.next() * 8);
        const ry = clamp(f.y1 + (this.rng.next() - 0.5) * 22, 10, H - 10);
        this.poss = t;
        this.launchRaw('clear', gk ?? f.from, rx, ry, 0.6, 0.6, { type: 'loose' });
        this.flight!.x0 = f.x1;
        this.flight!.y0 = f.y1;
        return;
      }
      case 'blocked': {
        if (this.rng.chance(0.25)) return this.cornerFor(t, f.y1);
        const bx = fx(t, clamp(fx(t, f.x1) - 3 - this.rng.next() * 10, 50, W - 4));
        const by = clamp(f.y1 + (this.rng.next() - 0.5) * 16, 3, H - 3);
        this.poss = t;
        this.launchRaw('clear', r.blocker ?? f.from, bx, by, 0.5, 0.3, { type: 'loose' });
        return;
      }
    }
  }

  private cornerFor(t: 0 | 1, y: number) {
    const cy = y < H / 2 ? 0.5 : H - 0.5;
    this.setRestart('corner', t, fx(t, W - 0.5), cy);
  }

  // ======================= duels =======================

  private duelPending: { def: Body; att: Body; at: number; outcome: 'beat' | 'tackle' | 'foul' } | null = null;

  private takeOnOdds(def: Body, att: Body) {
    // Cover: a team-mate close behind the defender means beating him is not enough.
    let cover = 0;
    for (const o of this.teamBodies(def.team)) if (o !== def && !this.isGk(o) && hyp(o.x - att.x, o.y - att.y) < 5) cover++;
    const D = 0.55 * this.e(def, this.isGk(def) ? 'goalkeeping' : 'tackling') + 0.25 * this.e(def, 'acceleration') + 0.2 * this.e(def, 'marking') + 1.2 * Math.min(2, cover);
    const A = 0.5 * this.e(att, 'dribbling') + 0.3 * this.e(att, 'acceleration') + 0.2 * this.e(att, 'firstTouch');
    const pFoul = SPATIAL.foulPerChallenge * (this.b5 ? SPATIAL.brain.settle.foul : 1) * (1 + (raw(def.player, 'aggression') - 10) / 30 + (12 - raw(def.player, 'composure')) / 40) * (inBox(fx(att.team, att.x), fy(att.team, att.y)) ? (this.b6 ? 0.2 : 0.25) : this.ref.whistle * this.foulsLike(def));
    const pBeat = sig((A - D) * 0.18 - SPATIAL.tackleBias) * (1 - pFoul);
    return { pBeat, pFoul };
  }

  /** How often his way of defending ends in a foul, against the ordinary way. */
  private foulsLike(b: Body): number {
    if (!this.b6 || !b.player.traits) return 1;
    const T = SPATIAL.tune.trait;
    return (this.has(b, 'dives_in') ? T.diveFoul : 1) * (this.has(b, 'stays_on_feet') ? T.standFoul : 1) * (this.has(b, 'plays_rough') ? T.roughFoul : 1);
  }

  /** The carrier runs at a defender. The outcome is drawn now and happens when they meet. */
  private takeOn(c: Body, def: Body, x: number, y: number) {
    const { pBeat, pFoul } = this.takeOnOdds(def, c);
    const r = this.rng.next();
    const outcome = r < pFoul ? 'foul' : r < pFoul + pBeat ? 'beat' : 'tackle';
    const meet = Math.max(0.3, (hyp(def.x - c.x, def.y - c.y) - 1) / (this.topSpeed(c) * 0.84));
    if (this.br) c.face = Math.atan2(y - c.y, x - c.x);
    this.carry = { x, y, until: this.t + meet + 0.9 };
    this.decideAt = this.carry.until;
    this.duelPending = { def, att: c, at: this.t + Math.min(meet, 1.2), outcome };
    def.task = null;
  }

  private challenges() {
    const c = this.owner!;
    const dp = this.duelPending;
    if (dp) {
      if (dp.att !== c || !this.bodies.has(dp.def.id)) this.duelPending = null;
      else if (this.t >= dp.at) {
        this.duelPending = null;
        // He set off outside the box and they meet inside it: the defender is careful where they meet, not where the run began.
        if (this.br && inBox(fx(c.team, c.x), fy(c.team, c.y))) {
          const { pBeat, pFoul } = this.takeOnOdds(dp.def, c);
          const r = this.rng.next();
          return this.resolveDuel(dp.def, c, r < pFoul ? 'foul' : r < pFoul + pBeat ? 'beat' : 'tackle');
        }
        return this.resolveDuel(dp.def, c, dp.outcome);
      }
      return;
    }
    if (this.gkHold) return;
    const dd: 0 | 1 = c.team === 0 ? 1 : 0;
    // Running into a defender who stands his ground means a duel.
    if (this.carry) {
      for (const o of this.teamBodies(dd)) {
        if (o.stumble > this.t || o.cooldown > this.t) continue;
        if (this.isGk(o) && fx(dd, o.x) > 16) continue;
        const ox = o.x - c.x;
        const oy = o.y - c.y;
        const od = hyp(ox, oy);
        const mx = this.carry.x - c.x;
        const my = this.carry.y - c.y;
        const md = hyp(mx, my) || 1;
        if (od < 1.5 && (ox * mx + oy * my) / (od * md) > 0.3) {
          const { pBeat, pFoul } = this.takeOnOdds(o, c);
          const r = this.rng.next();
          o.cooldown = this.t + 2;
          return this.resolveDuel(o, c, r < pFoul ? 'foul' : r < pFoul + pBeat ? 'beat' : 'tackle');
        }
      }
    }
    // A presser who gets touch-tight to a player dwelling on the ball tries to win it.
    if (this.t - this.gainT < (this.turning ? 0.25 : 0.7)) return;
    const d: 0 | 1 = c.team === 0 ? 1 : 0;
    let rate = (this.v2 ? SPATIAL.challengeRate2 : SPATIAL.challengeRate)[this.tactics[d].pressing];
    const grd = this.guarding(d);
    // With enough of his own between the ball and goal he can go for it: miss, and somebody is behind him.
    if (grd && this.teamBodies(d).filter((o) => fx(d, o.x) < fx(d, c.x)).length > 4) rate *= 1 + SPATIAL.brain.guard.tackle * grd;
    for (const o of this.teamBodies(d)) {
      if (this.isGk(o) && fx(d, o.x) > 16) continue;
      if (o.cooldown > this.t || o.stumble > this.t) continue;
      if (hyp(o.x - c.x, o.y - c.y) > 1.6) continue;
      // In his own box a defender stays on his feet and blocks rather than dives
      // in: a mistimed tackle there is a penalty. Calmer defenders hold back more.
      const ownBox = inBox(fx(c.team, c.x), fy(c.team, c.y));
      const restraint = ownBox ? 0.25 + 0.5 * (1 - this.e(o, 'decisions') / 20) : 1;
      // Chasing from behind: a defender who has lost the goal side can only
      // try to nick it, and risks a foul when he does.
      const chasing = this.v2 && fx(c.team, o.x) < fx(c.team, c.x) - 0.5;
      if (!this.rng.chance(1 - Math.exp(-rate * this.dm(o).press * (this.has(o, 'dives_in') ? SPATIAL.tune.trait.dive : this.has(o, 'stays_on_feet') ? SPATIAL.tune.trait.stand : 1) * restraint * (chasing ? SPATIAL.chaseTackle : 1) * DT))) continue;
      o.cooldown = this.t + 3;
      let { pBeat, pFoul } = this.takeOnOdds(o, c);
      if (chasing) {
        pFoul = Math.min(0.5, pFoul * 2);
        pBeat = Math.min(1 - pFoul, pBeat + 0.25);
      }
      const r = this.rng.next();
      // Shielding: a player not running at the defender keeps it more often than he beats him.
      const outcome = r < pFoul ? 'foul' : r < pFoul + (1 - pBeat - pFoul) * 0.7 ? 'tackle' : 'shield';
      if (outcome === 'shield') return;
      return this.resolveDuel(o, c, outcome);
    }
  }

  private resolveDuel(def: Body, att: Body, outcome: 'beat' | 'tackle' | 'foul') {
    const ax = fx(att.team, att.x);
    if (outcome === 'foul') return this.foul(def, att);
    if (outcome === 'tackle') {
      this.counters.get(def.id)!.tackles++;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: def.team, kind: 'tackle', players: ax > 60 ? [def.id, att.id] : [def.id], importance: ax > 72 ? 1 : this.rng.chance(0.05) ? 1 : 0, pos: this.evPos(att.x, att.y), t: this.t });
      att.stumble = this.t + 0.8;
      if (this.rng.chance(0.62)) return this.gain(def);
      if (this.rng.chance(0.3)) {
        const side = att.y < H / 2 ? 0 : H;
        this.poss = def.team;
        return this.setRestart('throw', def.team, att.x, side);
      }
      return this.looseBall(att.x + (this.rng.next() - 0.5) * 8, att.y + (this.rng.next() - 0.5) * 8);
    }
    // Beaten.
    def.cooldown = this.t + 1.8;
    def.stumble = this.t + 1.0;
    def.vx *= 0.2;
    def.vy *= 0.2;
    this.counters.get(att.id)!.dribbles++;
    this.beatMan = true;
    if (ax > 62) this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: att.team, kind: 'dribble', players: [att.id, def.id], importance: ax > 75 ? 1 : 0, pos: this.evPos(att.x, att.y), t: this.t });
    this.decideAt = Math.min(this.decideAt, this.t + 0.5);
  }

  private foul(def: Body, att: Body) {
    const t = att.team;
    const x = fx(t, att.x);
    const y = fy(t, att.y);
    this.counters.get(def.id)!.fouls++;
    const pen = inBox(x, y);
    if (this.b6 && !pen && this.playsOn(def, att, x)) return;
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: def.team, kind: pen ? 'penalty' : 'foul', players: [def.id, att.id], importance: pen ? 3 : x > 70 ? 1 : 0, pos: this.evPos(att.x, att.y), t: this.t });
    this.cardCheck(def, pen ? 0.35 : x > 55 ? SPATIAL.yellowPerFoul * 1.25 : SPATIAL.yellowPerFoul);
    this.owner = null;
    if (pen) this.setRestart('penalty', t, fx(t, W - 11), H / 2);
    else this.setRestart('freekick', t, att.x, att.y);
  }

  /**
   * Advantage (0.19): the referee lets a foul go when the attack is better off without the whistle, because
   * the man fouled is through his man or a team-mate has the ball in room. Any card waits for the next stoppage.
   */
  private playsOn(def: Body, att: Body, x: number): boolean {
    const R = SPATIAL.tune.referee;
    const t = att.team;
    const d = def.team;
    if (x < R.from || this.owner !== att) return false;
    const others = this.teamBodies(d).filter((o) => o !== def && !this.isGk(o));
    const alone = (b: Body) => Math.min(...others.map((o) => hyp(o.x - b.x, o.y - b.y))) > R.room;
    // Nobody else in front of him for a few metres: he rides it.
    const clear = !others.some((o) => fx(t, o.x) > x - 1 && hyp(o.x - att.x, o.y - att.y) < 7);
    const mate = clear ? null : this.nearest(this.teamBodies(t).filter((m) => m !== att && !this.isGk(m) && fx(t, m.x) > x - 3 && fx(t, m.x) < this.offsideLine(t) && hyp(m.x - att.x, m.y - att.y) < 12 && alone(m)), att.x, att.y);
    if ((!clear && !mate) || !this.side.chance(this.ref.advantage)) return false;
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: d, kind: 'foul', players: [def.id, att.id], importance: 1, pos: this.evPos(att.x, att.y), t: this.t, advantage: true });
    this.owed.push({ b: def, p: x > 55 ? SPATIAL.yellowPerFoul * 1.25 : SPATIAL.yellowPerFoul });
    def.cooldown = this.t + 2;
    def.stumble = this.t + 1.2;
    def.vx *= 0.2;
    def.vy *= 0.2;
    if (!mate) {
      this.decideAt = Math.min(this.decideAt, this.t + 0.5);
      return true;
    }
    att.stumble = this.t + 1;
    const dist = Math.max(2, hyp(mate.x - this.ball.x, mate.y - this.ball.y));
    const a = Math.atan2(mate.y - this.ball.y, mate.x - this.ball.x);
    const v = groundSpeedFor(dist, 5);
    this.strikeBall({ kind: 'pass', from: att, team: t, t0: this.t, to: mate, pass: false, offside: [], shot: null, log: null, corner: false, oppTouched: false }, Math.cos(a) * v, Math.sin(a) * v, 0);
    return true;
  }

  private cardCheck(b: Body, pYellow: number) {
    if (b.st.sentOff) return;
    if (this.b6) pYellow *= this.ref.cards;
    if (this.rng.chance(SPATIAL.straightRedPerFoul)) return this.sendOff(b);
    if (this.teams[b.team].philosophy === 'fiery') pYellow *= 1.35;
    if (this.rng.chance(b.st.yellow > 0 ? pYellow * 0.45 : pYellow)) {
      b.st.yellow++;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: b.team, kind: 'yellow', players: [b.id], importance: b.st.yellow >= 2 ? 3 : 2, t: this.t });
      if (b.st.yellow >= 2) this.sendOff(b);
    }
  }

  private sendOff(b: Body) {
    b.st.sentOff = true;
    b.st.slot = null;
    this.slotLog.push({ t: this.t, id: b.id, slot: null });
    b.st.minutesOff = Math.floor(this.minute);
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: b.team, kind: 'red', players: [b.id], importance: 3, t: this.t });
    this.removeBody(b);
    this.refreshChemistry();
  }

  // ======================= restarts =======================

  private setRestart(kind: RestartKind, team: 0 | 1, x: number, y: number, delay?: number) {
    if (this.owed.length) {
      // Play has stopped: now the referee goes back to the fouls he let go.
      const owed = this.owed;
      this.owed = [];
      for (const o of owed) if (this.bodies.has(o.b.id)) this.cardCheck(o.b, o.p);
    }
    const dl = (this.br && SPATIAL.brain.restart[kind]) || SPATIAL.restartDelay[kind];
    const wait = delay ?? (Array.isArray(dl) ? dl[0] + this.rng.next() * (dl[1] - dl[0]) : dl);
    this.bs = 'dead';
    this.owner = null;
    this.pending = null;
    this.carry = null;
    this.gkHold = false;
    if (this.flight && this.flight.res.type !== 'offside') this.flight = null;
    if (this.pb) {
      this.kick = null;
      this.gkPlan = null;
      this.chase = [null, null];
      this.bst.vx = this.bst.vy = this.bst.vz = 0;
    }
    x = clamp(x, kind === 'corner' ? 0.5 : 1, kind === 'corner' ? W - 0.5 : W - 1);
    const taker = this.pickTaker(kind, team, x, y);
    let direct = kind === 'freekick' && fx(team, x) > 76 && Math.abs(y - H / 2) < 18 && !inBox(fx(team, x), fy(team, y));
    if (this.br && direct && SPATIAL.brain.freeKickIn && taker) direct = xgAt(fx(team, x), fy(team, y)) * (0.4 + (0.6 * this.e(taker, 'longShots')) / 14) > SPATIAL.brain.freeKickIn;
    this.restart = { kind, team, x, y, at: this.t + wait, taker, direct };
    if (this.b6 && kind === 'corner') this.restart.plan = this.cornerPlan(team);
    this.ball.x = x;
    this.ball.y = y;
    this.poss = team;
    if (kind === 'corner') this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team, kind: 'corner', players: this.restart.taker ? [this.restart.taker.id] : [], importance: 1, pos: this.evPos(x, y), t: this.t });
    if (kind === 'corner' || kind === 'penalty' || kind === 'freekick') {
      this.setPieces.push({ kind, team, direct: !!direct || kind === 'penalty', dist: hyp(W - fx(team, x), H / 2 - fy(team, y)), ax: fx(team, x), t0: this.t, at: this.restart.at, taker: this.restart.taker?.id ?? null });
    }
    for (const b of this.bodies.values()) {
      b.run = null;
      b.task = null;
    }
  }

  /** Where a corner goes: what the manager asked for, or a mix (nobody comes short with the box to fill and a goal needed). */
  private cornerPlan(team: 0 | 1): CornerPlan | 'mixed' {
    const set = this.takers[team].cornerPlan;
    if (set) return set;
    const C = SPATIAL.tune.corners;
    return this.side.weighted(['mixed', 'near', 'far', 'short'] as const, (k) => C[k]);
  }

  /** The man the manager chose for this set piece, if he is on the pitch. */
  private namedTaker(kind: RestartKind, team: 0 | 1, x: number, y: number): Body | null {
    const k = this.takers[team];
    const id = kind === 'penalty' ? k.penalties
      : kind === 'corner' ? (fy(team, y) < H / 2 ? k.cornersLeft : k.cornersRight)
      : kind === 'freekick' && fx(team, x) > 70 ? k.freeKicks
      : undefined;
    return (id && this.teamBodies(team).find((b) => b.id === id)) || null;
  }

  private pickTaker(kind: RestartKind, team: 0 | 1, x: number, y: number): Body | null {
    const list = this.teamBodies(team);
    if (!list.length) return null;
    const named = this.namedTaker(kind, team, x, y);
    if (named) return named;
    const sheet = this.teams[team];
    const outfield = list.filter((b) => !this.isGk(b));
    const dead = (b: Body) => (this.has(b, 'dead_ball') ? 2 : 0);
    switch (kind) {
      case 'goalkick':
        return this.gkOf(team) ?? list[0];
      case 'penalty':
        return list.find((b) => b.id === sheet.penaltyTaker) ?? [...outfield].sort((a, b) => raw(b.player, 'finishing') + raw(b.player, 'composure') + dead(b) - raw(a.player, 'finishing') - raw(a.player, 'composure') - dead(a))[0];
      case 'corner':
        return list.find((b) => b.id === sheet.setPieceTaker) ?? [...outfield].sort((a, b) => raw(b.player, 'crossing') + dead(b) - raw(a.player, 'crossing') - dead(a))[0];
      case 'freekick':
        if (fx(team, x) > 70) return list.find((b) => b.id === sheet.setPieceTaker) ?? this.nearest(outfield, x, y);
        if (fx(team, x) < 20) return this.gkOf(team) ?? this.nearest(outfield, x, y);
        return this.nearest(outfield, x, y);
      case 'kickoff':
        return outfield.find((b) => b.st.slot?.role === 'ST') ?? outfield.find((b) => b.st.slot?.line === 'ATT') ?? outfield[0];
      case 'throw':
        return this.nearest(outfield, x, y);
    }
  }

  private executeRestart(r: Restart, tk: Body) {
    const t = r.team;
    const sp = this.setPieces[this.setPieces.length - 1];
    if (sp && sp.kind === r.kind && sp.at === r.at) { sp.at = this.t; sp.taker = tk.id; }
    const nearGoal = r.kind === 'penalty' || r.kind === 'corner' || (r.kind === 'freekick' && fx(t, r.x) > W / 2);
    this.playOut = nearGoal ? { team: t, until: this.t + SPATIAL.playOut } : null;
    this.restart = null;
    this.flight = null;
    this.bs = 'owned';
    this.owner = tk;
    this.poss = t;
    this.ball.x = r.x;
    this.ball.y = r.y;
    this.lastPass = null;
    this.beatMan = false;
    this.carried = 0;
    switch (r.kind) {
      case 'penalty':
        return this.shoot(tk, { penalty: true });
      case 'corner': {
        if (r.plan === 'short') {
          const mate = this.nearest(this.teamBodies(t).filter((b) => b !== tk && !this.isGk(b)), r.x, r.y);
          const plan = mate && hyp(mate.x - r.x, mate.y - r.y) < 16 ? this.planPass(tk, mate, 'pass') : null;
          if (mate && plan) {
            const until = this.t + SPATIAL.tune.corners.wait;
            for (const b of this.bodies.values()) if (b !== tk && b !== mate && inBox(fx(t, b.x), fy(t, b.y)) && !this.isGk(b)) b.stay = { x: b.tx, y: b.ty, until, team: t };
            return this.executePass(tk, mate, 'pass', plan);
          }
        }
        if (this.pb) return this.cornerPhys(tk, r);
        const targets = this.teamBodies(t).filter((b) => b !== tk && inBox(fx(t, b.x), fy(t, b.y)));
        const m = targets.length ? this.rng.weighted(targets, (b) => (0.6 * this.e(b, 'heading') + 0.4 * this.e(b, 'strength')) ** 2) : null;
        const lx = m ? m.x : fx(t, W - 8);
        const ly = m ? m.y : H / 2;
        const dur = hyp(lx - r.x, ly - r.y) / 20 + 0.4;
        const res = this.aerialRes(tk, m, lx, ly, dur, 1.6);
        this.lastPass = m ? { from: tk, to: m, kind: 'cross', t: this.t, fromX: fx(t, r.x), fromY: fy(t, r.y), toX: fx(t, lx) } : null;
        this.counters.get(tk.id)!.passes++;
        this.launchRaw('cross', tk, lx, ly, dur, 5, res);
        this.flight!.corner = true;
        return;
      }
      case 'freekick':
        if (r.direct && ((this.br && SPATIAL.brain.freeKickIn) || this.rng.chance(0.55))) return this.shoot(tk, { freekick: true });
        break;
      case 'kickoff': {
        const mates = this.teamBodies(t).filter((b) => b !== tk && !this.isGk(b));
        const m = this.nearest(mates, fx(t, W / 2 - 10), H / 2);
        if (m) {
          const plan = this.planPass(tk, m, 'pass');
          if (plan) return this.executePass(tk, m, 'pass', { ...plan, p: 1 });
        }
        break;
      }
    }
    this.gkHold = r.kind === 'goalkick';
    this.decideAt = this.t + 0.1;
    tk.face = null;
    this.placed = this.opts.restarts === 1 ? null : r.kind;
    this.decide(tk);
    this.placed = null;
    this.gkHold = false;
  }

  // ======================= movement =======================

  private refPoint(): { x: number; y: number } {
    if (this.bs === 'flight' && this.flight) return { x: this.flight.x1, y: this.flight.y1 };
    if (this.bs === 'free') {
      const c = [this.chase[0], this.chase[1]].filter((c): c is Chase => !!c).sort((a, b) => a.t - b.t)[0];
      if (c) return { x: c.x, y: c.y };
    }
    if (this.bs === 'dead' && this.restart) return { x: this.restart.x, y: this.restart.y };
    return { x: this.ball.x, y: this.ball.y };
  }

  /** Base position from the team's shape (absolute coords). */
  private shapePos(b: Body, inPoss: boolean, ref: { x: number; y: number }): { x: number; y: number } {
    const t = b.team;
    const slot = b.st.slot!;
    const tac = this.tactics[t];
    const ment = this.ment(t);
    const bx = fx(t, ref.x);
    const by = fy(t, ref.y);
    const slots = FORMATIONS[this.formation[t]];
    let si = slots.indexOf(slot);
    if (si < 0) si = 0;
    const baseY = slotBaseY(this.formation[t])[si];
    const dm = this.dm(b);
    if (slot.role === 'GK') {
      let gx: number;
      if (inPoss) gx = clamp(3 + bx * 0.1, 4, (tac.line === 'high' ? 16 : 12) + dm.keeperLine);
      else gx = bx < 30 ? 2 + bx * 0.04 : 4 + (tac.line === 'high' && bx > 50 ? 6 : 0);
      const gy = H / 2 + (by - H / 2) * (inPoss ? 0.1 : 0.16);
      return { x: fx(t, gx), y: fy(t, gy) };
    }
    let L: number;
    let scale: number;
    let wm: number;
    let shift: number;
    if (inPoss) {
      // From spatial-0.13 the line instruction is about defending: with the
      // ball, how far the team pushes on comes from the mentality alone.
      // Under the decision model it comes from who is free to join in and who stays home, not from moving everybody up or back.
      L = this.v2 ? clamp(bx - 30, 15, 56) + (this.br ? 0 : ment.push) : clamp(bx - 30, 15, 56) + ment.line + (tac.line === 'high' ? 4 : tac.line === 'deep' ? -4 : 0);
      scale = 1;
      wm = SPATIAL.widthMul[tac.width];
      shift = 0.22;
    } else {
      // The back line's height comes from the line instruction alone; pressing
      // pushes the midfield and forwards up, which stretches the gap between them.
      // A back line holds the edge of its box at the deepest: it only drops
      // further as the ball comes in (bx - 13 below).
      const base = this.v2 ? Math.max(SPATIAL.lineFloor, SPATIAL.lineHeight2[tac.line] + ment.line) : SPATIAL.lineHeight[tac.line] + ment.line;
      L = clamp(Math.min(base, bx - 13), 7, base);
      if (slot.line !== 'DEF' && tac.pressing === 'high') L += 8 * clamp((bx - 13 - 7) / 30, 0, 1);
      // A block that sits off the ball stays tight between and across its
      // lines; a pressing side stretches as its front players go.
      scale = this.v2 ? SPATIAL.blockScale[tac.pressing] : 0.72;
      wm = this.v2 ? SPATIAL.blockWidth[tac.pressing] : 0.74;
      shift = 0.4;
    }
    let x = L + roleOffset(slot) * scale + (inPoss ? dm.depth : dm.defDepth);
    if (!inPoss && tac.pressing === 'low' && slot.line === 'ATT') x = Math.min(x, L + 26);
    // A side sitting off the ball brings its wide forwards back into the
    // midfield line, so the block has the numbers to hold out; only the
    // striker stays up as the outlet.
    if (this.v2 && !inPoss && slot.line === 'ATT' && slot.role !== 'ST') {
      const drop = Math.min(1, (tac.pressing === 'low' ? 0.7 : 0) + (tac.mentality === 'defensive' ? 0.5 : 0));
      const mid = L + 21 * scale + 3;
      if (drop > 0 && x > mid) x -= drop * (x - mid);
    }
    // The striker stays up as an outlet when we defend deep, so winning the
    // ball back gives us somewhere to go.
    if (!inPoss && slot.role === 'ST') x = Math.max(x, tac.pressing === 'low' ? 44 : 47);
    let y = H / 2 + (baseY - H / 2) * wm * (inPoss ? dm.width : 1) + (by - H / 2) * shift;
    if (inPoss) {
      // Strikers and wingers sit on the last line, not beyond it.
      const off = this.offsideLine(t);
      if (x > off - 1) x = off - 1 - this.rng.next() * 0.01;
    }
    x = clamp(x, 2, W - 2);
    y = clamp(y, 2, H - 2);
    return { x: fx(t, x), y: fy(t, y) };
  }

  private kickoffPos(b: Body, kicking: boolean): { x: number; y: number } {
    const t = b.team;
    const p = this.shapePos(b, false, { x: W / 2, y: H / 2 });
    let x = Math.min(fx(t, p.x), W / 2 - (kicking ? 1.2 : 3.5));
    const y = fy(t, p.y);
    if (!kicking && Math.abs(y - H / 2) < 9.2) x = Math.min(x, W / 2 - 9.5);
    return { x: fx(t, x), y: fy(t, y) };
  }

  private teleportToTargets() {
    this.updateTargets();
    for (const b of this.bodies.values()) {
      b.x = b.tx;
      b.y = b.ty;
      b.vx = 0;
      b.vy = 0;
    }
  }

  private updateTargets() {
    const ref = this.refPoint();
    if (this.bs === 'dead' && this.restart) return this.restartTargets(this.restart, ref);
    const att = this.poss;
    const def: 0 | 1 = att === 0 ? 1 : 0;
    const carrier = this.bs === 'owned' ? this.owner : null;
    for (const b of this.bodies.values()) {
      b.urgent = false;
      if (this.br && b.team === def && !this.isGk(b)) continue; // the block works these out
      const p = this.shapePos(b, b.team === att, ref);
      b.tx = p.x;
      b.ty = p.y;
    }
    if (this.br) {
      this.brainAttack(att, carrier, ref);
      this.brainDefend(def, carrier, ref);
    } else {
      this.attackingMovement(att, carrier, ref);
      this.defendingMovement(def, carrier, ref);
    }
    if (this.b6) for (const b of this.bodies.values()) {
      if (!b.stay) continue;
      if (this.t > b.stay.until || this.poss !== b.stay.team || b === carrier) { b.stay = undefined; continue; }
      b.tx = b.stay.x;
      b.ty = b.stay.y;
      b.urgent = false;
    }
    // Explicit jobs override everything: receive, intercept, collect.
    for (const b of this.bodies.values()) {
      if (b.task) {
        b.tx = b.task.x;
        b.ty = b.task.y;
        b.urgent = true;
      }
    }
    if (this.bs === 'free') {
      this.assignChasers();
      for (const c of this.chase) {
        if (!c) continue;
        // A man the ball wasn't played to needs a moment to read it before he sets off.
        const k = this.kick;
        if (this.br && k && k.to !== c.b && this.t - k.t0 < SPATIAL.ball.read - 0.012 * (this.e(c.b, 'anticipation') - 10)) continue;
        c.b.tx = c.x;
        c.b.ty = c.y;
        c.b.urgent = true;
      }
      const gp = this.gkPlan;
      if (gp && gp.kick === this.kick && this.bodies.has(gp.gk.id)) {
        gp.gk.tx = gp.x;
        gp.gk.ty = gp.y;
        gp.gk.urgent = true;
      }
    }
    if (this.bs === 'pending' && this.pending) {
      const pb = this.pending.by;
      pb.tx = this.ball.x;
      pb.ty = this.ball.y;
      pb.urgent = true;
    }
    if (carrier) {
      if (this.carry) {
        carrier.tx = this.carry.x;
        carrier.ty = this.carry.y;
      } else {
        carrier.tx = carrier.x + (carrier.team === 0 ? 0.6 : -0.6);
        carrier.ty = carrier.y;
      }
      carrier.urgent = false;
      carrier.task = null;
    }
    // Tasks are consumed once the ball has arrived.
    if (this.bs !== 'flight' && this.bs !== 'free') for (const b of this.bodies.values()) b.task = null;
    if (this.bs === 'free') for (const b of this.bodies.values()) if (b !== this.gkPlan?.gk) b.task = null;
  }

  private attackingMovement(t: 0 | 1, c: Body | null, ref: { x: number; y: number }) {
    const tac = this.tactics[t];
    const ment = this.ment(t);
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const off = this.offsideLine(t);
    const rx = fx(t, ref.x);
    const ry = fy(t, ref.y);
    const mates = this.teamBodies(t).filter((b) => b !== c && !this.isGk(b));
    // Runs in behind.
    for (const b of mates) {
      const role = b.st.slot!.role;
      if (b.run) {
        if (!c || this.t > b.run.until) {
          b.run = null;
          b.runCooldown = this.t + 2.5 + this.rng.next() * 2;
        } else if (b.run.phase === 'hold' && this.t >= b.run.switchAt) {
          b.run.phase = 'go';
          this.decideAt = Math.min(this.decideAt, this.t + this.rng.next() * 0.3);
        }
      }
      // Counter-attack: just after winning the ball, forwards sprint into the
      // space behind a line that has pushed up. The higher the line and the
      // more space behind it, the more likely the break.
      const space = W - off;
      if (!b.run && c && b.runCooldown < this.t && this.t < this.breakUntil[t] && space > 22) {
        const breakW = ({ ST: 1, LW: 0.85, RW: 0.85, AM: 0.5, CM: 0.15 } as Record<string, number>)[role] ?? 0;
        const bx = fx(t, b.x);
        if (breakW > 0 && bx > rx - 12 && off - bx < 30) {
          const pace = this.e(b, 'pace') / 14;
          const rate = 1.4 * breakW * this.dm(b).runs * ment.counter * pace * Math.min(1.5, (space - 22) / 20 + 0.4);
          if (this.rng.chance(rate * DT)) {
            const by = fy(t, b.y);
            b.run = { phase: 'go', y: clamp(by + (H / 2 - by) * 0.35, 4, H - 4), switchAt: this.t, until: this.t + 4.5, overlap: false };
          }
        }
      }
      // Runs start once we're out of our third, or straight away when the
      // other side's line leaves a big space behind it to run into.
      if (!b.run && c && b.runCooldown < this.t && (rx > 32 || (this.v2 && space > SPATIAL.spaceRun && fx(t, b.x) > off - 25))) {
        const roleW = { ST: 1, LW: 0.8, RW: 0.8, AM: 0.55, CM: 0.2, LB: 0, RB: 0, DM: 0.03, CB: 0, GK: 0 }[role] ?? 0;
        const overlap = (role === 'LB' || role === 'RB') && rx > 50 && Math.sign(fy(t, b.y) - H / 2) === Math.sign(ry - H / 2) && Math.abs(ry - H / 2) > 14;
        const w = overlap ? 0.6 * this.dm(b).overlap : roleW * this.dm(b).runs;
        const rate = 0.2 * w * (this.e(b, 'offTheBall') / 14) * ment.runs * (tac.tempo === 'fast' ? 1.2 : 1);
        if (w > 0 && this.rng.chance(rate * DT)) {
          const by = fy(t, b.y);
          const yr = overlap ? by : by + (H / 2 - by) * 0.3 + (this.rng.next() - 0.5) * 8;
          b.run = { phase: overlap ? 'go' : 'hold', y: clamp(yr, 3, H - 3), switchAt: this.t + 0.4 + this.rng.next() * 0.8, until: this.t + 3.2, overlap };
        }
      }
      if (b.run) {
        const bx = fx(t, b.x);
        if (b.run.overlap) {
          b.tx = fx(t, clamp(rx + 12, bx, W - 6));
          b.ty = fy(t, b.run.y);
          b.urgent = true;
        } else if (b.run.phase === 'hold') {
          b.tx = fx(t, Math.min(off - 1.5, Math.max(bx, off - 5)));
          b.ty = fy(t, b.run.y);
        } else {
          b.tx = fx(t, clamp(off + 14, bx + 4, W - 5));
          b.ty = fy(t, clamp(b.run.y + (H / 2 - b.run.y) * 0.25, 4, H - 4));
          b.urgent = true;
        }
      }
    }
    if (!c) return;
    const cx = fx(t, c.x);
    const cy = fy(t, c.y);
    // Box presence when the ball is wide in the final third.
    if (cx > 74 && Math.abs(cy - H / 2) > 13) {
      const near = cy < H / 2 ? -1 : 1;
      const spots = [
        { x: W - 6, y: H / 2 + near * 4 }, // near post
        { x: W - 11, y: H / 2 }, // penalty spot
        { x: W - 7, y: H / 2 - near * 6 }, // far post
        { x: W - 19, y: H / 2 - near * 2 }, // edge
      ];
      const order = ['ST', 'LW', 'RW', 'AM', 'CM'];
      const boxRank = (b: Body) => order.indexOf(b.st.slot!.role) - (this.dm(b).box - 1) * 4;
      const cands = mates.filter((b) => !b.run && order.includes(b.st.slot!.role)).sort((a, b) => boxRank(a) - boxRank(b));
      cands.slice(0, spots.length).forEach((b, i) => {
        const s = spots[i];
        b.tx = fx(t, Math.min(s.x, off + (cx > W - 18 ? 30 : 0)));
        b.ty = fy(t, s.y);
        b.urgent = true;
      });
    }
    // Support angles: the three nearest teammates offer a pass.
    const supporters = mates
      .filter((b) => !b.run)
      .sort((a, b) => hyp(a.x - c.x, a.y - c.y) - hyp(b.x - c.x, b.y - c.y))
      .slice(0, 3);
    for (const b of supporters) {
      if (!b.support || this.t >= b.supportUntil) {
        b.support = this.supportSpot(b, c, d, off, c);
        b.supportUntil = this.t + 1 + this.rng.next() * 0.6;
      }
      b.tx = b.support.x;
      b.ty = b.support.y;
    }
    for (const b of mates) if (!supporters.includes(b)) b.support = null;
  }

  private supportSpot(b: Body, c: { x: number; y: number }, d: 0 | 1, off: number, on: Body): { x: number; y: number } {
    const t = b.team;
    const cx = fx(t, c.x);
    const cy = fy(t, c.y);
    const anchor = { x: fx(t, b.tx), y: fy(t, b.ty) };
    let best = anchor;
    let bestS = -Infinity;
    for (let k = 0; k < 7; k++) {
      const ang = -1.9 + k * 0.63;
      const r = 10 + (k % 2) * 5;
      let px = cx + Math.cos(ang) * r;
      let py = cy + Math.sin(ang) * r;
      px = 0.65 * px + 0.35 * anchor.x;
      py = 0.65 * py + 0.35 * anchor.y;
      px = clamp(Math.min(px, off - 0.8), 2, W - 2);
      py = clamp(py, 2.5, H - 2.5);
      const ax = fx(t, px);
      const ay = fy(t, py);
      const free = Math.min(10, this.minDist(d, ax, ay));
      let crowd = 0;
      for (const m of this.teamBodies(t)) if (m !== b && m !== on) crowd += Math.max(0, 7 - hyp(m.x - ax, m.y - ay));
      const sc = free + 0.12 * (px - cx) - 0.07 * hyp(px - anchor.x, py - anchor.y) - 0.5 * crowd + this.rng.next();
      if (sc > bestS) {
        bestS = sc;
        best = { x: px, y: py };
      }
    }
    return { x: fx(t, best.x), y: fy(t, best.y) };
  }

  private defendingMovement(d: 0 | 1, c: Body | null, ref: { x: number; y: number }) {
    const t: 0 | 1 = d === 0 ? 1 : 0;
    const tac = this.tactics[d];
    const own = { x: fx(d, 0), y: H / 2 };
    const defs = this.teamBodies(d).filter((b) => !this.isGk(b));
    const bxOwn = fx(d, ref.x);
    const goalSide = (x: number, y: number, k: number) => {
      const dx = own.x - x;
      const dy = own.y - y;
      const L = hyp(dx, dy) || 1;
      return { x: x + (dx / L) * k, y: y + (dy / L) * k };
    };
    const sorted = [...defs].sort((a, b) => hyp(a.x - ref.x, a.y - ref.y) / this.dm(a).press - hyp(b.x - ref.x, b.y - ref.y) / this.dm(b).press);
    const zoneOk = bxOwn < SPATIAL.press.zone[tac.pressing];
    const trig = (this.v2 ? SPATIAL.press.trigger2 : SPATIAL.press.trigger)[tac.pressing];
    const pressers = new Set<Body>();
    if (sorted[0] && !this.gkHold) {
      const p1 = sorted[0];
      const dist = hyp(p1.x - ref.x, p1.y - ref.y);
      // Just lost it: the nearest man needs a moment to react before he can press.
      const switching = this.t - this.lostAt[d] < 0.3 + 0.6 * (1 - this.e(p1, 'anticipation') / 20);
      const ptrig = switching ? 0 : trig * this.dm(p1).press;
      const g = goalSide(ref.x, ref.y, zoneOk && dist < ptrig ? 1.7 : 5);
      p1.tx = g.x;
      p1.ty = g.y;
      p1.urgent = zoneOk && dist < ptrig;
      pressers.add(p1);
      if (sorted[1] && (tac.pressing === 'high' || bxOwn < 30) && hyp(sorted[1].x - ref.x, sorted[1].y - ref.y) < 18) {
        const g2 = goalSide(ref.x, ref.y, 6);
        sorted[1].tx = (g2.x + sorted[1].tx) / 2;
        sorted[1].ty = (g2.y + sorted[1].ty) / 2;
        pressers.add(sorted[1]);
      }
    }
    // The keeper comes off his line to meet a carrier bearing down on goal.
    const gk = this.gkOf(d);
    if (gk && c && c.team === t) {
      const cxo = fx(d, c.x);
      const dgoal = hyp(cxo, c.y - H / 2);
      if (dgoal < 15 * this.dm(gk).rush && Math.abs(c.y - H / 2) < 14) {
        const k = clamp(1 - 2 / dgoal, 0.2, 0.85);
        gk.tx = own.x + (c.x - own.x) * k;
        gk.ty = own.y + (c.y - own.y) * k;
        gk.urgent = true;
      }
    }
    // Everyone near the ball, or anyone when it's in our third, moves with urgency.
    for (const b of defs) if (bxOwn < 36 || hyp(b.x - ref.x, b.y - ref.y) < 14) b.urgent = true;
    // Marking: each other defender picks up the nearest attacker in his zone.
    const attackers = this.teamBodies(t).filter((b) => !this.isGk(b) && b !== c);
    const taken = new Set<Body>();
    for (const b of defs) {
      if (pressers.has(b)) continue;
      const ax = b.tx;
      const ay = b.ty;
      let tgt: Body | null = null;
      let bd = b.st.slot!.line === 'DEF' ? 13 : 10;
      // A defender reads a run only after a moment; sharper minds read it sooner.
      const lag = 0.2 + 0.6 * (1 - this.e(b, 'marking') / 20);
      const seen = (a: Body) => !!a.run && (a.run.overlap || (a.run.phase === 'go' && this.t - a.run.switchAt > lag));
      for (const a of attackers) {
        if (taken.has(a)) continue;
        const dd = hyp(a.x - ax, a.y - ay);
        const running = seen(a);
        if (dd < (running ? bd + 5 : bd)) {
          bd = dd;
          tgt = a;
        }
      }
      if (!tgt) continue;
      taken.add(tgt);
      const g = goalSide(tgt.x, tgt.y, 2.4);
      const running = seen(tgt);
      const k = running ? 0.92 : fx(d, tgt.x) < 30 ? 0.8 : 0.55;
      b.tx = ax + (g.x - ax) * k;
      b.ty = ay + (g.y - ay) * k;
      if (running) b.urgent = true;
    }
  }

  // ======================= decision model (spatial-0.15) =======================
  //
  // Every outfield player off the ball decides what to do, not only the man on
  // it. Without the ball a side first reads where its block can stand: the back
  // line holds as high as the instruction asks, but drops off when the man on
  // the ball has time to play it over the top. Then each player weighs his jobs
  // against what leaving his zone would give away: close the ball down, cover
  // the man who does, pick up an opponent (goal-side, or across the lane he
  // would be found through), track a runner, or guard a spot in the box. The
  // jobs are shared out so two players don't take the same one, and a player
  // sticks with his until he next re-reads the play. With the ball, a side
  // keeps some players back against the counter, and the rest choose between
  // showing for it, running in behind, getting into the box and holding the
  // shape. Tactics and formation are what these choices weigh, not rules on top.

  private blockLine: [number, number] = [27, 27];
  /** Who each side was last closing down. */
  private pressOn: [string, string] = ['', ''];
  private blockAt: [number, number] = [-1, -1];

  /** How likely a ball from (sx, sy) to (x, y) is to get past team d's outfield players (a quick read, not the passer's full one). */
  /** How far a man getting it at (x, y) could carry it before the first defender in front of him meets him. Attacking frame. */
  private spaceAhead(t: 0 | 1, x: number, y: number): number {
    return Math.max(x, Math.min(W - 11, x + Math.max(0, this.roomAhead(t, x, y) - SPATIAL.brain.space.meet) * SPATIAL.brain.space.carry));
  }

  /** Metres from (x, y) to the first defender in front. Attacking frame. */
  private roomAhead(t: 0 | 1, x: number, y: number): number {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    let near = W - 11 - x;
    for (const o of this.teamBodies(d)) {
      if (this.isGk(o)) continue;
      const dx = fx(t, o.x) - x;
      const dy = Math.abs(fy(t, o.y) - y);
      if (dx < -2 || dy > 6 + Math.max(0, dx)) continue;
      near = Math.min(near, hyp(dx, dy));
    }
    return near;
  }

  /** Where a man who gets the ball at (x, y) in behind can take it before he is caught: with nobody goal-side he runs on to the box. Attacking frame. */
  private breakAhead(t: 0 | 1, x: number, y: number, lead: number): number {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    let goalSide = 0;
    for (const o of this.teamBodies(d)) if (!this.isGk(o) && fx(t, o.x) > x + 1 && Math.abs(fy(t, o.y) - y) < 25) goalSide++;
    const gain = goalSide === 0 ? clamp(lead, 0, 12) * 2.5 : goalSide === 1 ? clamp(lead, 0, 12) : clamp(lead, 0, 15) * 0.8;
    return Math.max(x, Math.min(W - 11, x + gain));
  }

  private laneOpen(sx: number, sy: number, x: number, y: number, d: 0 | 1, skip?: Body): number {
    const L2 = (x - sx) ** 2 + (y - sy) ** 2;
    if (L2 < 1) return 1;
    const L = Math.sqrt(L2);
    let p = 1;
    for (const o of this.bodies.values()) {
      if (o.team !== d || o === skip || this.isGk(o)) continue;
      const u = clamp(((o.x - sx) * (x - sx) + (o.y - sy) * (y - sy)) / L2, 0, 1);
      const off = hyp(o.x - (sx + (x - sx) * u), o.y - (sy + (y - sy) * u));
      if (off > 12) continue;
      const tb = (u * L) / 15;
      const to = 0.3 + Math.max(0, off - 0.9) / 6.5;
      p *= 1 - 0.85 * sig((tb - to) * 5);
    }
    return p;
  }

  /** When a player next re-reads the play: sooner for better decision makers. */
  /** How far a side is set up to guard its box (0 to 1) with the ball where it is, from its line and mentality. */
  private guarding(d: 0 | 1): number {
    if (!this.b5) return 0;
    const tac = this.tactics[d];
    const set = (tac.line === 'deep' ? 0.5 : 0) + (tac.mentality === 'defensive' ? 0.5 : 0);
    return set && set * clamp((SPATIAL.brain.guard.from - fx(d, this.ball.x)) / 10, 0, 1);
  }

  private nextThink(b: Body): number {
    const [lo, hi] = SPATIAL.brain.think;
    return this.t + lo + (hi - lo) * (1.3 - this.e(b, 'decisions') / 20) * this.rng.next();
  }

  private brainDefend(d: 0 | 1, c: Body | null, ref: { x: number; y: number }) {
    const B = SPATIAL.brain;
    const t: 0 | 1 = d === 0 ? 1 : 0;
    const tac = this.tactics[d];
    const ment = this.ment(d);
    // Own frame: x is metres from our goal, y mirrored the same way.
    const bx = fx(d, ref.x);
    const by = fy(d, ref.y);
    const defs = this.teamBodies(d).filter((b) => !this.isGk(b));
    const G = B.guard;
    const grd = this.guarding(d);
    const absX = (x: number) => fx(d, x);
    const absY = (y: number) => fy(d, y);
    let pressed = false;
    if (c) for (const o of defs) if (hyp(o.x - c.x, o.y - c.y) < 3.5 && fx(d, o.x) < fx(d, c.x) + 1) pressed = true;
    // 1. The back line: as high as asked, but never so high an unpressed man can hit it over.
    if (this.t >= this.blockAt[d]) {
      const pref = B.line[tac.line] + ment.line * 0.75;
      const gap = (this.bs !== 'owned' ? B.gap.loose : pressed ? B.gap.pressed : B.gap.free) * clamp((bx - 8) / 30, 0.35, 1);
      // Deepest it goes: the penalty spot while the ball is outside the box, the six-yard line once it is in.
      const floor = clamp(bx - 6, B.lineMin, 11);
      this.blockLine[d] = clamp(Math.min(pref, bx - gap), floor, Math.max(floor, pref));
      this.blockAt[d] = this.t + B.lineEvery;
    }
    const line = this.blockLine[d];
    // The striker belongs to the block too: he waits for the break at the front of it, not on their last man's shoulder.
    const outlet = Math.min(line + B.blockLength, Math.max(tac.pressing === 'low' ? 42 : 46, this.offsideLine(d) - 1.5));
    // 2. Each player's zone in the block.
    const depth = B.depth[tac.pressing];
    const comp = depth / 41;
    const shift = (by - H / 2) * B.shift;
    const slots = FORMATIONS[this.formation[d]];
    const baseYs = slotBaseY(this.formation[d]);
    const anchor = new Map<Body, { x: number; y: number }>();
    for (const b of defs) {
      const slot = b.st.slot!;
      let si = slots.indexOf(slot);
      if (si < 0) si = 0;
      let x = line + roleOffset(slot) * comp + this.dm(b).defDepth;
      // Never ahead of the ball, bar the forwards; the striker stays up as an outlet.
      if (slot.line !== 'ATT') x = Math.min(x, Math.max(line, bx - 1.5));
      // The striker stays up as the outlet for a counter.
      if (slot.role === 'ST') x = Math.max(Math.min(x, bx + 6), outlet);
      const y = H / 2 + (baseYs[si] - H / 2) * B.width + shift;
      anchor.set(b, { x: clamp(x, 3, W - 3), y: clamp(y, 2, H - 2) });
    }
    // What leaving a zone gives away: the men near it who would be free, and a little for the space itself.
    const threats: { x: number; y: number; v: number }[] = [];
    const zoneDanger = (x: number, y: number) => {
      let occ = 0;
      for (const q of threats) {
        const dd = (q.x - x) ** 2 + (q.y - y) ** 2;
        if (dd < 400) occ += q.v * Math.exp(-dd / 72);
      }
      return B.leaveBase * value(W - x, H - y) + occ;
    };
    // How tightly each man keeps to his zone: the pressing instruction is about how far up the pitch the side goes after the ball, so near our own goal everyone steps in.
    const ownThird = bx < 35;
    const disc = (b: Body) => B.discipline[b.st.slot!.line] * (b.st.slot!.line === 'DEF' || ownThird ? 1 : B.discPress[tac.pressing]) * B.discMent[tac.mentality] / this.dm(b).press ** 0.5;
    // 3. Jobs worth doing.
    interface DJob { key: string; x: number; y: number; v: number; urgent: boolean }
    const jobs: DJob[] = [];
    const src = c ? { x: c.x, y: c.y } : ref;
    // Who to close down: the man on the ball or, once they have read it, the man a pass is on its way to, where he will get it.
    let on: { b: Body; x: number; y: number; vx: number; vy: number } | null = null;
    const ch = this.chase[t];
    if (c) on = this.gkHold ? null : { b: c, x: c.x, y: c.y, vx: c.vx, vy: c.vy };
    else if (this.kick?.pass && this.kick.team === t && ch && this.t - this.kick.t0 >= B.readPass) on = { b: ch.b, x: ch.x, y: ch.y, vx: 0, vy: 0 };
    const offT = this.offsideLine(t);
    const seenLag = (b: Body) => 0.2 + 0.6 * (1 - this.e(b, 'marking') / 20);
    let bestOpt: { x: number; y: number; v: number } | null = null;
    for (const a of this.teamBodies(t)) {
      if (a === c || a === on?.b || this.isGk(a)) continue;
      const running = !!a.run && (a.run.overlap || (a.run.phase === 'go' && this.t - a.run.switchAt > 0.35));
      const lead = running ? B.markLead[1] : B.markLead[0];
      const px = clamp(a.x + a.vx * lead, 0.5, W - 0.5);
      const py = clamp(a.y + a.vy * lead, 0.5, H - 0.5);
      const ax = fx(t, px);
      const ay = fy(t, py);
      let v = value(Math.min(ax, W - 1), ay);
      if (ax > offT + 0.5 && !running) v *= 0.3;
      const ds = hyp(px - src.x, py - src.y);
      if (ds > 30) v *= 30 / ds;
      if (running) v *= 1 + B.runBonus;
      if (!bestOpt || v > bestOpt.v) bestOpt = { x: a.x, y: a.y, v };
      threats.push({ x: fx(d, px), y: fy(d, py), v });
      // Where to stand: goal-side of him, tighter near goal and near the ball, leaning into the lane.
      const ox = fx(d, px);
      const oy = fy(d, py);
      const L = hyp(ox, oy - H / 2) || 1;
      const tight = clamp(0.7 + 0.06 * L + (ds > 25 ? 1.5 : 0), 0.9, 4.5) * (1 - G.tight * grd);
      const gx = ox - (ox / L) * tight;
      const gy = oy + ((H / 2 - oy) / L) * tight;
      const sx = fx(d, src.x), sy = fy(d, src.y);
      const sl = hyp(sx - ox, sy - oy) || 1;
      const k = Math.min(0.9, 3 / sl);
      const lx = ox + (sx - ox) * k;
      const ly = oy + (sy - oy) * k;
      const lam = running ? 0.1 : B.lane[tac.pressing] * (ox > fx(d, src.x) ? 0.5 : 1);
      let mx = gx * (1 - lam) + lx * lam;
      const my = gy * (1 - lam) + ly * lam;
      // Back-line players don't follow a man standing offside: the line plays him offside.
      if (!running && ax > offT + 0.5) mx = Math.max(mx, line);
      jobs.push({ key: 'm:' + a.id, x: absX(mx), y: absY(my), v: v * B.mark * (1 + G.close * grd), urgent: running || ds < 25 || bx < 36 });
    }
    if (on) {
      const cx = fx(t, on.x);
      const cy = fy(t, on.y);
      const cThreat = Math.max(value(cx, cy), (bestOpt?.v ?? 0) * 0.6) * (1 + G.close * grd);
      const inZone = bx < SPATIAL.press.zone[tac.pressing] || bx < 35;
      // Approach goal-side, angled to cut off his most dangerous pass.
      // Where he is going, not where he is: get there first.
      const ox = fx(d, on.x + on.vx * B.lead), oy = fy(d, on.y + on.vy * B.lead);
      let ux = -ox, uy = H / 2 - oy;
      const ul = hyp(ux, uy) || 1;
      ux /= ul;
      uy /= ul;
      if (bestOpt) {
        const vx = fx(d, bestOpt.x) - ox, vy = fy(d, bestOpt.y) - oy;
        const vl = hyp(vx, vy) || 1;
        ux = 0.6 * ux + 0.4 * (vx / vl);
        uy = 0.6 * uy + 0.4 * (vy / vl);
        const n = hyp(ux, uy) || 1;
        ux /= n;
        uy /= n;
      }
      const off = 1.6 - G.touch * grd;
      jobs.push({ key: 'p', x: absX(ox + ux * off), y: absY(oy + uy * off), v: cThreat * (inZone ? B.press[tac.pressing] : this.b3 ? B.ball.pressOut[tac.pressing] : B.pressOut), urgent: true });
      // A second man: trap him against the line, or swarm him near our goal.
      const trap = Math.abs(oy - H / 2) > 22 || bx < 30 || tac.pressing === 'high';
      if (trap && inZone) jobs.push({ key: 'p2', x: absX(ox - 2), y: absY(oy + (oy > H / 2 ? -2.5 : 2.5)), v: cThreat * (ownThird ? B.press2Own : B.press2[tac.pressing]), urgent: true });
      // Cover behind whoever goes.
      const gl = hyp(ox, oy - H / 2) || 1;
      jobs.push({ key: 'c', x: absX(ox - (ox / gl) * 7), y: absY(oy + ((H / 2 - oy) / gl) * 7), v: cThreat * B.cover, urgent: bx < 45 });
      // Squeeze round the ball: in front of goal, inside him and goal-side outside, so the space near it is shut.
      const sq = cThreat * (B.squeeze[tac.pressing] + (tac.mentality === 'defensive' ? B.squeezeDef : 0));
      const inside = oy > H / 2 ? -1 : 1;
      const sqs: [number, number][] = [[ox - (ox / gl) * 4.5, oy + ((H / 2 - oy) / gl) * 4.5], [ox - 1, oy + inside * 6], [ox - 4.5, oy - inside * 3.5]];
      sqs.forEach(([x, y], i) => jobs.push({ key: 's' + i, x: absX(clamp(x, 2, W - 2)), y: absY(clamp(y, 1.5, H - 1.5)), v: sq / (1 + 0.5 * i), urgent: true }));
    }
    // The space in front of the back line, between the ball and goal: held by a screen that slides across with the ball,
    // so the way through is shut and the ball has to go round.
    if (B.screen.worth && bx < B.screen.from) {
      const x = Math.max(line + 3, Math.min(line + B.screen.ahead, bx - 3));
      const mid = H / 2 + (by - H / 2) * 0.35;
      [0, -1, 1].forEach((k) => {
        const y = mid + k * B.screen.apart;
        jobs.push({ key: 'h' + k, x: absX(x), y: absY(y), v: value(W - x, H - y) * B.screen.worth * (k ? 0.8 : 1), urgent: bx < 45 });
      });
    }
    // Spots in the box when the ball is near it.
    if (bx < B.boxFrom) {
      const wide = Math.abs(by - H / 2) > 13;
      const near = by < H / 2 ? -1 : 1;
      // Wide, the cross is the danger: near post, the middle and the far post. Central, the shot is: the spot and the edge of the box.
      const spots: [string, number, number, number][] = wide
        ? [['z0', 5, H / 2 + near * 3, 1], ['z1', 8, H / 2, 1], ['z2', 6.5, H / 2 - near * 4, 0.8], ['z3', 12, H / 2 + near * 1, 0.6], ['z4', 17, H / 2 + (by - H / 2) * 0.3, 0.5]]
        : [['z1', 9, H / 2 + (by - H / 2) * 0.2, 0.6], ['z3', 13, H / 2 + (by - H / 2) * 0.35, 0.9], ['z4', 18, H / 2 + (by - H / 2) * 0.5, 1]];
      for (const [key, x, y, w] of spots) jobs.push({ key, x: absX(x), y: absY(y), v: xgAt(W - x, H - y) * B.zone * w * clamp((B.boxFrom - bx) / 10, 0, 1), urgent: true });
    }
    // 4. Share the jobs out: whoever does each best for what it costs him to leave his zone.
    const jobOf = new Map<Body, DJob>();
    const taken = new Set<string>();
    // How far each man's zone is covered by those next to him.
    const shared = new Map<Body, number>();
    for (const b of defs) {
      const p = anchor.get(b)!;
      let k = 1;
      for (const q of defs) {
        if (q === b) continue;
        const r = anchor.get(q)!;
        k += B.spare * Math.exp(-((r.x - p.x) ** 2 + (r.y - p.y) ** 2) / 72);
      }
      shared.set(b, k);
    }
    const util = (b: Body, j: DJob) => {
      const an = anchor.get(b)!;
      const share = shared.get(b)!;
      const dz = hyp(absX(an.x) - j.x, absY(an.y) - j.y);
      // Men and spots are picked up by whoever's zone they are in; only the ball draws a player further.
      if (j.key[0] !== 'p' && j.key !== 'c' && dz > B.zoneR[b.st.slot!.line] * (share / disc(b)) ** 0.5) return -1;
      const tr = hyp(b.x - j.x, b.y - j.y) / this.topSpeed(b);
      const reach = 1 / (1 + Math.max(0, tr - B.reach[0]) * B.reach[1]);
      let gain = j.v * reach;
      if (j.key === 'p' || j.key === 'p2') {
        // Just lost it: a moment to switch on before anyone can press.
        if (this.t - this.lostAt[d] < 0.3 + 0.6 * (1 - this.e(b, 'anticipation') / 20)) gain *= 0.3;
        gain *= this.dm(b).press;
      } else if (j.key[0] === 'm') gain *= 0.75 + this.e(b, 'marking') / 40;
      if (b.job === j.key) gain *= 1 + B.stick;
      return gain - (B.leave * dz * disc(b) * zoneDanger(an.x, an.y)) / share;
    };
    // A new man on the ball: whoever had him picked up goes to him, and those round the last one look again.
    // The same when the man closing him has been left behind and somebody else is nearer.
    if (on) {
      const o = on;
      const round = (j: string | null) => j === 'p' || j === 'p2' || j === 'c' || (!!j && j[0] === 's');
      const dist = (b: Body) => hyp(b.x - o.x, b.y - o.y);
      const presser = defs.find((b) => b.job === 'p');
      const fresh = this.pressOn[d] !== o.b.id;
      const near = this.nearest(defs, o.x, o.y);
      if (fresh || (presser && near && near !== presser && dist(near) < dist(presser) - B.handOver)) {
        for (const b of defs) {
          if (fresh && b.job === 'm:' + o.b.id) b.job = 'p';
          else if (round(b.job)) b.job = null;
          else if (b !== near) continue;
          b.think = 0;
        }
      }
      this.pressOn[d] = o.b.id;
    }
    // Players still on a job keep it until they next re-read the play.
    for (const b of defs) {
      if (!b.job || this.t >= b.think) continue;
      const j = jobs.find((q) => q.key === b.job);
      if (j && !taken.has(j.key)) {
        jobOf.set(b, j);
        taken.add(j.key);
      } else b.think = 0;
    }
    const cands: { b: Body; j: DJob; u: number }[] = [];
    for (const b of defs) {
      if (jobOf.has(b)) continue;
      for (const j of jobs) {
        if (taken.has(j.key)) continue;
        const u = util(b, j);
        if (u > 0) cands.push({ b, j, u });
      }
    }
    cands.sort((p, q) => q.u - p.u);
    for (const { b, j } of cands) {
      if (jobOf.has(b) || taken.has(j.key)) continue;
      jobOf.set(b, j);
      taken.add(j.key);
    }
    // Two men each nearer the other's job swap: a marker hands his man on rather than chase him across a team-mate.
    if (B.swap < 50) {
      const held = [...jobOf.keys()];
      const far = (b: Body, j: DJob) => hyp(b.x - j.x, b.y - j.y);
      for (let pass = 0; pass < 2; pass++) {
        let moved = false;
        for (let i = 0; i < held.length; i++) {
          for (let k = i + 1; k < held.length; k++) {
            const a = held[i];
            const b = held[k];
            const ja = jobOf.get(a)!;
            const jb = jobOf.get(b)!;
            if (far(a, ja) + far(b, jb) < far(a, jb) + far(b, ja) + B.swap) continue;
            if (util(a, jb) <= 0 || util(b, ja) <= 0) continue;
            jobOf.set(a, jb);
            jobOf.set(b, ja);
            moved = true;
          }
        }
        if (!moved) break;
      }
    }
    // A man guarding space picks up whoever comes into it and has nobody: the spot is only worth holding while it is empty.
    if (B.pickUp.within) {
      const open = jobs.filter((j) => j.key[0] === 'm' && !taken.has(j.key) && fx(d, j.x) < B.pickUp.from).sort((p, q) => q.v - p.v);
      for (const m of open) {
        let best: Body | null = null;
        let bd = B.pickUp.within;
        for (const b of defs) {
          const j = jobOf.get(b);
          if (j && j.key[0] !== 'h' && j.key[0] !== 'z') continue;
          const an = anchor.get(b)!;
          const near = Math.min(hyp(m.x - b.x, m.y - b.y), hyp(m.x - (j ? j.x : absX(an.x)), m.y - (j ? j.y : absY(an.y))) + 2);
          if (near < bd) {
            bd = near;
            best = b;
          }
        }
        if (best) jobOf.set(best, m);
      }
    }
    // 5. Go and do it.
    for (const b of defs) {
      const j = jobOf.get(b);
      const an = anchor.get(b)!;
      const was = b.job;
      if (j) {
        b.tx = j.x;
        b.ty = j.y;
        b.urgent = j.urgent;
        b.job = j.key;
      } else {
        b.tx = absX(an.x);
        b.ty = absY(an.y);
        // Back into shape quickly if the ball is near our goal or he has been bypassed.
        const own = fx(d, b.x);
        b.urgent = bx < 36 || (own > bx && hyp(b.x - b.tx, b.y - b.ty) > 5) || hyp(b.x - ref.x, b.y - ref.y) < 14;
        b.job = null;
      }
      if (b.job !== was || this.t >= b.think) {
        b.think = this.nextThink(b);
        if (grd) b.think = this.t + (b.think - this.t) * (1 - G.think * grd);
      }
    }
    // The keeper comes off his line to meet a carrier bearing down on goal.
    const gk = this.gkOf(d);
    if (gk) {
      const p = this.shapePos(gk, false, ref);
      gk.tx = p.x;
      gk.ty = p.y;
      if (c && c.team === t) {
        const own = { x: fx(d, 0), y: H / 2 };
        const dgoal = hyp(fx(d, c.x), c.y - H / 2);
        // Caught out of his goal with them coming: he gets back, he doesn't stroll.
        if (this.b5 && bx < 60 && hyp(gk.x - gk.tx, gk.y - gk.ty) > 3) gk.urgent = true;
        if (dgoal < 15 * this.dm(gk).rush && Math.abs(c.y - H / 2) < 14) {
          let k = clamp(1 - 2 / dgoal, 0.2, 0.85);
          // Only a man who is through is his to meet; with defenders in the way he holds his ground in front of goal.
          if (this.b5 && defs.some((o) => this.segDist(c.x, c.y, own.x, own.y, o) < 2.2)) k = Math.min(k, SPATIAL.brain.keeper.stand / dgoal);
          gk.tx = own.x + (c.x - own.x) * k;
          gk.ty = own.y + (c.y - own.y) * k;
          gk.urgent = true;
        }
      }
    }
  }

  private brainAttack(t: 0 | 1, c: Body | null, ref: { x: number; y: number }) {
    const B = SPATIAL.brain;
    const tac = this.tactics[t];
    let ment = this.ment(t);
    // A side that sits back does so to break: for a few seconds after winning it, it goes with as many as anyone.
    if (this.b3 && B.ball.breakOut && ment.risk < 1 && this.t < this.breakUntil[t]) ment = { ...ment, risk: B.ball.breakOut, runs: B.ball.breakOut };
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const off = this.offsideLine(t);
    const rx = fx(t, ref.x);
    const mates = this.teamBodies(t).filter((b) => b !== c && !this.isGk(b));
    for (const b of mates) b.job = null;
    // 1. Cover against the counter: the deepest few stay behind the ball and keep an eye on their forwards.
    const rest = new Set<Body>();
    const wings = new Set<Body>();
    if (rx > B.restFrom) {
      const outlets = this.teamBodies(d).filter((o) => !this.isGk(o) && fx(t, o.x) < rx - 14).sort((a, b) => fx(t, a.x) - fx(t, b.x));
      // A man for each of theirs left up there, and as many to spare as the mentality wants; the others are free to join in.
      const n = clamp(Math.min(outlets.length, B.outlets) + Math.round(ment.risk < 1 ? 1 + (1 - ment.risk) * 5 : 1 - (ment.risk - 1) / 0.3), 2, 6);
      // Who stays: the deepest in the shape, and a full back on the far side before the one the ball is on.
      const home = (b: Body) => {
        const wide = Math.abs(fy(t, b.ty) - H / 2) > 14;
        const near = wide && Math.sign(fy(t, b.ty) - H / 2) === Math.sign(fy(t, ref.y) - H / 2);
        return fx(t, b.tx) + (wide ? B.fullBack[near ? 1 : 0] * this.dm(b).overlap : 0);
      };
      const deep = [...mates].sort((a, b) => home(a) - home(b)).slice(0, n);
      for (const b of deep) rest.add(b);
      // Somebody has to hold the width. With no winger in the shape, the wide man on that side goes, and a midfielder stays home for him.
      const W2 = B.wing;
      if (W2.out) for (const side of [-1, 1]) {
        const out = (b: Body) => (fy(t, b.ty) - H / 2) * side;
        if (mates.some((b) => out(b) > 17 && fx(t, b.tx) > rx - 5 && !rest.has(b))) continue;
        const m = mates.filter((b) => out(b) > 12 && b.st.slot!.role !== 'CB').sort((a, b) => out(b) - out(a))[0];
        if (!m) continue;
        if (rest.has(m)) {
          const stay = mates.filter((b) => !rest.has(b) && b.st.slot!.line === 'MID' && Math.abs(out(b)) < 16).sort((a, b) => fx(t, a.tx) - fx(t, b.tx))[0];
          if (!stay) continue;
          rest.delete(m);
          rest.add(stay);
          deep.splice(deep.indexOf(m), 1, stay);
        }
        m.tx = fx(t, clamp(rx + W2.ahead, fx(t, m.tx), Math.max(fx(t, m.tx), off - 1)));
        m.ty = fy(t, H / 2 + side * W2.out);
        wings.add(m);
      }
      // A full back who isn't needed at home plays from midfield, not from the back line: from there he can get up in time.
      for (const b of mates) if (!rest.has(b) && !wings.has(b) && b.st.slot!.line === 'DEF') b.tx = fx(t, Math.min(fx(t, b.tx) + B.stepUp, Math.max(fx(t, b.tx), rx + 4)));
      const free = new Set(deep);
      for (const o of outlets) {
        const m = this.nearest([...free], o.x, o.y);
        if (!m) break;
        free.delete(m);
        const ox = fx(t, o.x);
        const oy = fy(t, o.y);
        const x = Math.min(ox - 3.5, rx - 6);
        m.tx = fx(t, clamp(x, 3, W - 3));
        m.ty = fy(t, clamp(oy + (H / 2 - oy) * 0.15, 2, H - 2));
        m.job = 'rest';
      }
      for (const m of free) {
        m.tx = fx(t, Math.min(fx(t, m.tx), rx - 8));
        m.job = 'rest';
      }
    }
    // 2. Runs in behind: worth making when the man on the ball could find it and it would get somewhere.
    const space = W - off;
    for (const b of mates) {
      if (b.run) {
        if (!c || this.t > b.run.until) {
          b.run = null;
          b.runCooldown = this.t + 2.5 + this.rng.next() * 2;
        } else if (b.run.phase === 'hold' && this.t >= b.run.switchAt) {
          b.run.phase = 'go';
          this.decideAt = Math.min(this.decideAt, this.t + this.rng.next() * 0.3);
        }
      }
      // Just won it back: the front players look to break straight away, not at their next look.
      const breaking = this.t < this.breakUntil[t] && b.st.slot!.line !== 'DEF';
      if (b.run || !c || rest.has(b) || b.runCooldown > this.t || (this.t < b.think && !breaking)) continue;
      b.think = this.nextThink(b);
      const bx = fx(t, b.x);
      const by = fy(t, b.y);
      if (space < 7 || bx < off - 28) continue;
      const role = b.st.slot!.role;
      const overlap = (role === 'LB' || role === 'RB') && rx > 50 && Math.sign(by - H / 2) === Math.sign(fy(t, c.y) - H / 2) && Math.abs(fy(t, c.y) - H / 2) > 14;
      const appetite = ment.runs * (this.t < this.breakUntil[t] ? ment.counter : 1) * (this.e(b, 'offTheBall') / 14) * (overlap ? this.dm(b).overlap * 0.6 : this.dm(b).runs);
      const pass = clamp(this.e(c, 'vision') / 20, 0.3, 1) * (1 - 0.6 * this.pressure01(c));
      const sp = hyp(b.vx, b.vy);
      // Where would a run take him? A few spots past their line, straight on, inside or outside.
      const targets: [number, number][] = overlap
        ? [[Math.min(W - 6, rx + 12), by]]
        : [6, 11, 16].flatMap((k) => [by, by + (H / 2 - by) * 0.4, by - (H / 2 - by) * 0.25].map((y) => [Math.min(W - 6, off + Math.min(k, space - 3)), clamp(y, 4, H - 4)] as [number, number]));
      let best: { x: number; y: number; g: number } | null = null;
      for (const [tx, ty] of targets) {
        const ax = fx(t, tx);
        const ay = fy(t, ty);
        const dist = hyp(ax - b.x, ay - b.y);
        // Who gets there first: him, already moving or setting off, or their nearest man, who has to turn and go.
        const along = sp > 1 ? ((ax - b.x) * b.vx + (ay - b.y) * b.vy) / (dist * sp || 1) : 0;
        const me = dist / this.topSpeed(b) + 0.45 - 0.25 * Math.max(0, along);
        let them = Infinity;
        for (const o of this.teamBodies(d)) {
          if (this.isGk(o)) continue;
          // A ball in behind him: he has to turn first, unless he is already running back.
          const back = -(fx(d, o.x + o.vx) - fx(d, o.x));
          const behind = fx(d, ax) < fx(d, o.x) - 1 && back < 1.5 ? 0.3 + 0.35 * (1 - this.e(o, 'anticipation') / 20) : 0;
          them = Math.min(them, hyp(ax - o.x, ay - o.y) / this.topSpeed(o) + 0.3 + behind);
        }
        const pWin = sig((them - me) * 2.5);
        const far = Math.exp(-Math.max(0, hyp(ax - c.x, ay - c.y) - 30) / 25);
        // Past their last man he can run on with it: worth what he could carry it to.
        const vx = this.breakAhead(t, tx, ty, (them - me) * this.topSpeed(b));
        const g = pWin * pass * far * this.laneOpen(c.x, c.y, ax, ay, d) * (value(vx, ty) - value(bx, by)) * appetite;
        if (!best || g > best.g) best = { x: tx, y: ty, g };
      }
      if (best && best.g > B.runCost * (1.5 - b.st.energy / 200)) {
        b.run = { phase: overlap ? 'go' : 'hold', y: clamp(best.y, 3, H - 3), switchAt: this.t + (overlap ? 0 : 0.2 + this.rng.next() * 0.6), until: this.t + 3.2, overlap };
      }
    }
    for (const b of mates) {
      if (!b.run) continue;
      const bx = fx(t, b.x);
      if (b.run.overlap) {
        b.tx = fx(t, clamp(rx + 12, bx, W - 6));
        b.ty = fy(t, b.run.y);
        b.urgent = true;
      } else if (b.run.phase === 'hold') {
        b.tx = fx(t, Math.min(off - 1.5, Math.max(bx, off - 5)));
        b.ty = fy(t, b.run.y);
      } else {
        b.tx = fx(t, clamp(off + 14, bx + 4, W - 5));
        b.ty = fy(t, clamp(b.run.y + (H / 2 - b.run.y) * 0.25, 4, H - 4));
        b.urgent = true;
      }
    }
    // While a pass is on its way they play off the man it is going to, where he will get it, rather than drop back into the shape.
    const on = c ?? (this.kick?.team === t && this.kick.to ? this.kick.to : (this.chase[t]?.b ?? null));
    if (!on) return;
    const at = c ?? { x: ref.x, y: ref.y };
    const cx = fx(t, at.x);
    const cy = fy(t, at.y);
    // 3. Into the box for a cross: the best fits for each spot, as many as the mentality sends.
    if (cx > 72 && Math.abs(cy - H / 2) > 12) {
      const near = cy < H / 2 ? -1 : 1;
      const spots = [
        { x: W - 6, y: H / 2 + near * 4, air: 0.6 },
        { x: W - 11, y: H / 2, air: 0.5 },
        { x: W - 7, y: H / 2 - near * 6, air: 0.8 },
        { x: W - 19, y: H / 2 - near * 2, air: 0 },
      ];
      const n = clamp(Math.round(3 + (ment.risk - 1) / 0.3), 1, 4);
      const pool = mates.filter((b) => b !== on && !b.run && !rest.has(b));
      const cands: { b: Body; i: number; u: number }[] = [];
      for (const b of pool) {
        const fit = (k: number) => (k ? 0.5 * this.e(b, 'heading') + 0.5 * this.e(b, 'strength') : this.e(b, 'finishing')) / 14;
        for (let i = 0; i < spots.length; i++) {
          const s = spots[i];
          const u = xgAt(s.x, s.y) * ((1 - s.air) * fit(0) + s.air * fit(1)) * this.dm(b).box - 0.002 * hyp(fx(t, b.x) - s.x, fy(t, b.y) - s.y) + (b.job === 'box' + i ? 0.01 : 0);
          cands.push({ b, i, u });
        }
      }
      cands.sort((p, q) => q.u - p.u);
      const used = new Set<number>();
      const sent = new Set<Body>();
      for (const { b, i } of cands) {
        if (sent.size >= n) break;
        if (sent.has(b) || used.has(i)) continue;
        sent.add(b);
        used.add(i);
        const s = spots[i];
        b.tx = fx(t, Math.min(s.x, off + (cx > W - 18 ? 30 : 0)));
        b.ty = fy(t, s.y);
        b.urgent = true;
        b.job = 'box' + i;
      }
    }
    // 4. Showing for it: the nearest few offer him a pass where they are free.
    const supporters = mates
      .filter((b) => b !== on && !b.run && !b.job?.startsWith('box') && (!rest.has(b) || hyp(b.x - at.x, b.y - at.y) < 18))
      .sort((a, b) => hyp(a.x - at.x, a.y - at.y) - hyp(b.x - at.x, b.y - at.y))
      .slice(0, 3);
    for (const b of supporters) {
      if (!b.support || this.t >= b.supportUntil) {
        b.support = this.supportSpot(b, at, d, off, on);
        b.supportUntil = this.t + 1 + this.rng.next() * 0.6;
      }
      b.tx = b.support.x;
      b.ty = b.support.y;
    }
    // 5. Everyone else finds space further on: between the lines, or on the last man's shoulder.
    for (const b of mates) {
      if (b === on || supporters.includes(b) || b.run || rest.has(b) || b.job?.startsWith('box')) {
        if (!supporters.includes(b)) b.support = null;
        continue;
      }
      if (!b.support || this.t >= b.supportUntil) {
        b.support = this.spaceSpot(b, at, d, off, on);
        b.supportUntil = this.t + 1.2 + this.rng.next() * 0.8;
      }
      b.tx = b.support.x;
      b.ty = b.support.y;
    }
    // With them caught upfield it is a race: whoever is joining in sprints, as their men do getting back.
    const back = this.teamBodies(d).filter((o) => !this.isGk(o) && fx(t, o.x) > cx - 1).length;
    if (back <= B.breakAt) for (const b of mates) if (!rest.has(b) && b !== on && fx(t, b.tx) > fx(t, b.x) + 4) b.urgent = true;
    void tac;
  }

  /** A spot near his place in the shape where he could be found: free of opponents, ahead of the ball, with a lane to it. */
  private spaceSpot(b: Body, c: { x: number; y: number }, d: 0 | 1, off: number, on: Body): { x: number; y: number } {
    const B = SPATIAL.brain;
    const t = b.team;
    const ax0 = fx(t, b.tx);
    const ay0 = fy(t, b.ty);
    const cx = fx(t, c.x);
    // Forwards, and anyone already pushed up near their line, can go and stand on the last man's shoulder.
    const fwd = b.st.slot!.line === 'ATT' || ax0 > off - 18;
    const cands: [number, number][] = [[0, 0], [7, 0], [-6, 0], [0, 7], [0, -7], [8, 6], [8, -6]];
    if (fwd) cands.push([off - 1.5 - ax0, 0], [off - 1.5 - ax0, (H / 2 - ay0) * 0.3]);
    // Joining in: from deeper he can come up level with the ball, or go beyond it.
    if (cx > 45) for (const k of B.join) if (cx + k > ax0 + 3) cands.push([cx + k - ax0, 0], [cx + k - ax0, (H / 2 - ay0) * 0.35]);
    // What it costs to be caught up there if the ball is lost; the bolder the side, the less it minds.
    const expose = b.st.slot!.line === 'ATT' ? 0 : B.expose / this.ment(t).risk ** 2;
    let best = { x: ax0, y: ay0 };
    let bestS = -Infinity;
    const bx0 = fx(t, b.x);
    for (const [ox, oy] of cands) {
      const px = clamp(Math.min(ax0 + ox, off - 1), 2, W - 2);
      const py = clamp(ay0 + oy, 2.5, H - 2.5);
      const X = fx(t, px);
      const Y = fy(t, py);
      const free = Math.min(8, this.minDist(d, X, Y));
      let crowd = 0;
      for (const m of this.teamBodies(t)) if (m !== b && m !== on) crowd += Math.max(0, 7 - hyp(m.x - X, m.y - Y));
      const lane = this.laneOpen(c.x, c.y, X, Y, d);
      const sc = free * (0.5 + lane) + 0.15 * Math.max(-10, px - cx) - (ox > 8 ? B.stray * Math.abs(oy) + B.runUp * Math.max(0, px - bx0) : B.stray * hyp(ox, oy)) - expose * Math.max(0, px - (cx - 6)) - 0.4 * crowd + 0.5 * this.rng.next();
      if (sc > bestS) {
        bestS = sc;
        best = { x: px, y: py };
      }
    }
    return { x: fx(t, best.x), y: fy(t, best.y) };
  }

  private restartTargets(r: Restart, ref: { x: number; y: number }) {
    const t = r.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    for (const b of this.bodies.values()) {
      b.urgent = false;
      b.task = null;
      let p: { x: number; y: number };
      if (r.kind === 'kickoff') p = this.kickoffPos(b, b.team === t);
      else p = this.shapePos(b, b.team === t, ref);
      b.tx = p.x;
      b.ty = p.y;
    }
    const v2 = this.opts.setPieces === 1 ? false : this.layoutSetPiece(r);
    if (!v2 && (r.kind === 'corner' || (r.kind === 'freekick' && fx(t, r.x) > 72 && !r.direct))) {
      const att = this.teamBodies(t).filter((b) => b !== r.taker && !this.isGk(b));
      const headers = [...att].sort((a, b) => raw(b.player, 'heading') + raw(b.player, 'strength') - raw(a.player, 'heading') - raw(a.player, 'strength'));
      const spots = [
        { x: W - 5, y: H / 2 - 3 },
        { x: W - 8, y: H / 2 + 2 },
        { x: W - 11, y: H / 2 - 1 },
        { x: W - 6, y: H / 2 + 6 },
        { x: W - 18, y: H / 2 },
      ];
      // From 0.19 the runs suit where the ball is going: near post, far post, or a mate coming short.
      const plan = r.kind === 'corner' ? r.plan : undefined;
      if (plan) {
        const near = fy(t, r.y) < H / 2 ? -1 : 1;
        const at = plan === 'near' ? [[4.5, 4.5], [7, 1.5], [10.5, 3], [6, -4], [18, 0]]
          : plan === 'far' ? [[6, -5.5], [8, -2], [10.5, -5], [5, 3], [18, 0]]
          : [[5, 3], [8, -2], [11, 1], [6, -6], [18, 0]];
        at.forEach(([x, y], i) => (spots[i] = { x: W - x, y: H / 2 + near * y }));
      }
      const inBoxAtt: Body[] = [];
      headers.slice(0, spots.length).forEach((b, i) => {
        b.tx = fx(t, spots[i].x);
        b.ty = fy(t, spots[i].y + (this.rng.next() - 0.5) * 0.2);
        if (i < 4) inBoxAtt.push(b);
      });
      const defs = this.teamBodies(d).filter((b) => !this.isGk(b));
      const markers = [...defs].sort((a, b) => raw(b.player, 'marking') - raw(a.player, 'marking'));
      inBoxAtt.forEach((a, i) => {
        const m = markers[i];
        if (!m) return;
        m.tx = a.tx + (d === 0 ? -1.2 : 1.2);
        m.ty = a.ty;
      });
      const zonal = markers.slice(inBoxAtt.length, inBoxAtt.length + 3);
      const zs = [
        { x: 1.5, y: H / 2 - 3 },
        { x: 5, y: H / 2 },
        { x: 9, y: H / 2 + 2 },
      ];
      zonal.forEach((b, i) => {
        b.tx = fx(d, zs[i].x);
        b.ty = fy(d, zs[i].y);
      });
      if (plan === 'short') {
        // One comes to the ball, and the nearest spare defender goes out to him.
        const c = fy(t, r.y) < H / 2 ? 1 : -1;
        const mate = headers.slice(spots.length).sort((a, b) => raw(b.player, 'crossing') + raw(b.player, 'passing') - raw(a.player, 'crossing') - raw(a.player, 'passing'))[0];
        const out = markers.slice(inBoxAtt.length + 3)[0];
        if (mate) { mate.tx = fx(t, W - 7); mate.ty = fy(t, fy(t, r.y) + c * 7); }
        if (out) { out.tx = fx(t, W - 9); out.ty = fy(t, fy(t, r.y) + c * 14); }
      }
      const gk = this.gkOf(d);
      if (gk) {
        gk.tx = fx(d, 1);
        gk.ty = H / 2;
      }
    }
    if (!v2 && r.kind === 'freekick' && r.direct) {
      const defs = this.teamBodies(d).filter((b) => !this.isGk(b));
      const gx = fx(t, W);
      const dx = gx - r.x;
      const dy = H / 2 - r.y;
      const L = hyp(dx, dy) || 1;
      const wx = r.x + (dx / L) * 9.15;
      const wy = r.y + (dy / L) * 9.15;
      const wall = this.nearestN(defs, wx, wy, 4);
      wall.forEach((b, i) => {
        b.tx = wx + (-dy / L) * (i - 1.5) * 0.7;
        b.ty = wy + (dx / L) * (i - 1.5) * 0.7;
      });
    }
    if (!v2 && r.kind === 'penalty') {
      let i = 0;
      for (const b of this.bodies.values()) {
        if (b === r.taker || this.isGk(b)) continue;
        // Spread along the edge of the box and the D.
        const k = i / 17;
        b.tx = fx(t, W - 19.5 - (i % 2) * 3);
        b.ty = 9 + k * 50 + (i % 2) * 1.5;
        i++;
      }
      const gk = this.gkOf(d);
      if (gk) {
        gk.tx = fx(t, W - 0.3);
        gk.ty = H / 2;
      }
    }
    if (r.taker && !(v2 && this.t < r.at - 1.2)) {
      const k = r.kind === 'corner' || r.kind === 'throw' ? 0 : 0.8;
      r.taker.tx = r.x - (t === 0 ? k : -k);
      r.taker.ty = r.y;
      r.taker.urgent = this.t > r.at - 3;
    }
  }

  /**
   * Real set-piece shapes (spatial-0.12): penalties with everyone outside the box
   * and the D, free kicks with a wall, a defensive line and runners, and the taker
   * standing off the ball for his run-up. Corners keep the older layout plus the
   * run-up. Returns false when the kind has no layout here.
   */
  private layoutSetPiece(r: Restart): boolean {
    const t = r.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const bx = fx(t, r.x);
    const by = fy(t, r.y);
    // Positions below are in the attacking frame of team t (goal at x = W, y = H / 2).
    const put = (b: Body, x: number, y: number) => {
      b.tx = fx(t, clamp(x, 0.5, W - 0.3));
      b.ty = fy(t, clamp(y, 0.8, H - 0.8));
    };
    const lineRank = (b: Body) => ({ GK: 0, DEF: 1, MID: 2, ATT: 3 } as Record<string, number>)[b.st.slot?.line ?? 'MID'] ?? 2;
    const aerial = (b: Body) => raw(b.player, 'heading') + raw(b.player, 'strength');
    const att = this.teamBodies(t).filter((b) => b !== r.taker && !this.isGk(b));
    const def = this.teamBodies(d).filter((b) => !this.isGk(b));
    const gk = this.gkOf(d);
    // Run-up: the taker waits a few steps back on the line from the goal until just before the kick.
    const runUp = (back: number, side: number) => {
      if (!r.taker) return;
      const dx = W - bx, dy = H / 2 - by, L = hyp(dx, dy) || 1;
      put(r.taker, bx - (dx / L) * back - (dy / L) * side, by - (dy / L) * back + (dx / L) * side);
    };

    if (r.kind === 'penalty') {
      // Two defenders stay back for the attackers, the deepest striker stays up for the defenders.
      const keepBack = [...att].sort((a, b) => lineRank(a) - lineRank(b)).slice(0, Math.min(2, Math.max(0, att.length - 5)));
      const keepUp = [...def].sort((a, b) => lineRank(b) - lineRank(a)).slice(0, def.length > 7 ? 1 : 0);
      keepBack.forEach((b, i) => put(b, W / 2 + 4, H / 2 + (i ? 7 : -7)));
      keepUp.forEach((b) => put(b, W / 2 + 1.5, H / 2 + 2));
      const a = att.filter((b) => !keepBack.includes(b)).sort((p, q) => aerial(q) - aerial(p));
      const df = def.filter((b) => !keepUp.includes(b)).sort((p, q) => raw(q.player, 'marking') - raw(p.player, 'marking'));
      // Slots along the edge of the box, nearest the D first, then two at the arc.
      // Pairs side by side (defender nearer the D), alternating left and right of the D.
      const slots: { x: number; y: number }[] = [{ x: W - 20.6, y: H / 2 - 1.2 }, { x: W - 20.6, y: H / 2 + 1.2 }];
      for (let k = 0; k < 8; k++) {
        const sgn = k % 2 ? 1 : -1, off = 7.6 + Math.floor(k / 2) * 4.2;
        slots.push({ x: W - 17.3, y: H / 2 + sgn * off }, { x: W - 17.6, y: H / 2 + sgn * (off + 1.9) });
      }
      const order: Body[] = [];
      for (let i = 0; i < Math.max(a.length, df.length); i++) {
        if (df[i]) order.push(df[i]);
        if (a[i]) order.push(a[i]);
      }
      order.forEach((b, i) => {
        const s = slots[i] ?? { x: W - 22, y: H / 2 + (i % 2 ? 1 : -1) * (4 + i) };
        put(b, s.x, s.y);
      });
      if (gk) put(gk, W - 0.3, H / 2);
      runUp(2.6, 0.9);
      return true;
    }

    if (r.kind === 'freekick' && r.direct) {
      const dist = hyp(W - bx, H / 2 - by);
      const side = by < H / 2 ? -1 : 1; // the near-post side
      // The wall covers the near post: it stands 9.15 m out on the line to a point inside that post.
      const aimY = H / 2 + side * GOAL_HALF * 0.55;
      const dx = W - bx, dy = aimY - by, L = hyp(dx, dy) || 1;
      const wx = bx + (dx / L) * 9.15, wy = by + (dy / L) * 9.15;
      const n = dist < 21 ? 5 : dist < 26 ? 4 : 3;
      const wall = this.nearestN(def, fx(t, wx), fy(t, wy), Math.min(n, Math.max(0, def.length - 4)));
      wall.forEach((b, i) => put(b, wx + (-dy / L) * (i - (wall.length - 1) / 2) * 0.62, wy + (dx / L) * (i - (wall.length - 1) / 2) * 0.62));
      // Runners on the edge of the six-yard box area, picked up goal side.
      const runners = att.filter((b) => lineRank(b) >= 2).sort((p, q) => aerial(q) - aerial(p)).slice(0, 4);
      const spots = [-6, -2, 2, 6];
      const lineX = clamp(bx + 11, W - 14, W - 11);
      runners.forEach((b, i) => put(b, lineX - 0.6, H / 2 + spots[i]));
      const markers = def.filter((b) => !wall.includes(b)).sort((p, q) => raw(q.player, 'marking') - raw(p.player, 'marking'));
      runners.forEach((b, i) => { if (markers[i]) put(markers[i], lineX + 0.7, H / 2 + spots[i] + 0.4); });
      // A second taker stands over the ball as a dummy.
      const dummy = att.filter((b) => !runners.includes(b) && lineRank(b) >= 2).sort((p, q) => raw(q.player, 'longShots') - raw(p.player, 'longShots'))[0];
      if (dummy) put(dummy, bx - (dx / L) * 0.8 + (dy / L) * 1.3 * side, by - (dy / L) * 0.8 - (dx / L) * 1.3 * side);
      // The keeper stands off-centre, towards the side the wall leaves open.
      if (gk) put(gk, W - 0.7, H / 2 - side * 1.1);
      runUp(2.8, 1.2);
      return true;
    }

    if (r.kind === 'freekick' && bx > 66) {
      // A crossing free kick: the defence holds a line, attackers stand level with it ready to run.
      const lineX = clamp(bx + 7, W - 18, W - 10);
      const wide = by < H / 2 ? -1 : 1;
      const runners = att.filter((b) => lineRank(b) >= 1).sort((p, q) => aerial(q) - aerial(p)).slice(0, 5);
      const spread = [-9, -4.5, 0, 4.5, 9].map((o) => H / 2 + o - wide * 2);
      runners.forEach((b, i) => put(b, lineX - 0.5, spread[i]));
      const markers = [...def].sort((p, q) => raw(q.player, 'marking') - raw(p.player, 'marking'));
      const lineD = markers.slice(0, runners.length);
      lineD.forEach((b, i) => put(b, lineX + 0.5, spread[i] + wide * 0.6));
      // Two more defenders: one guarding the six-yard box, one for the short ball near the kick.
      const rest = markers.slice(runners.length);
      if (rest[0]) put(rest[0], W - 6, H / 2 + wide * 2);
      if (hyp(W - bx, H / 2 - by) < 40 && rest[1]) {
        const dx = W - bx, dy = H / 2 - by, L = hyp(dx, dy) || 1;
        put(rest[1], bx + (dx / L) * 9.15, by + (dy / L) * 9.15);
      }
      if (gk) put(gk, W - 2.5, H / 2 + wide * 0.8);
      runUp(2.4, 0.8 * wide);
      return true;
    }

    return false;
  }

  private nearestN(list: Body[], x: number, y: number, n: number) {
    return [...list].sort((a, b) => hyp(a.x - x, a.y - y) - hyp(b.x - x, b.y - y)).slice(0, n);
  }

  private moveBodies() {
    for (const b of this.bodies.values()) {
      const top = this.topSpeed(b) * (b === this.owner && this.bs === 'owned' ? 0.84 : 1);
      const dx = b.tx - b.x;
      const dy = b.ty - b.y;
      const d = hyp(dx, dy);
      let want = 0;
      if (d > 0.25) {
        want = b.urgent ? top : Math.min(top * 0.75, d * 1.1 + 0.4);
        if (b === this.owner && this.carry) want = Math.min(top, this.carry.pace ?? top);
        // Timing the run onto a ball in the air: arrive as it does, at pace,
        // rather than get there early and stand waiting for it.
        const fl = this.flight;
        if (this.v2 && fl && b.task && (fl.res as { by?: Body }).by === b && (fl.kind === 'long' || fl.kind === 'through')) {
          const left = fl.t0 + fl.dur - this.t;
          if (left > 0.1) want = Math.min(top, Math.max(d / left, 2.5));
        }
        // Physical ball: a man with time to spare times his run to meet it on the move.
        if (this.bs === 'free') {
          const c = this.chase[b.team];
          if (c && c.b === b && c.slack > 0.4 && c.t > 0.2) want = Math.min(top, Math.max(d / c.t, 3));
        }
        if (this.bs === 'dead') want = Math.min(want, b.urgent ? top : top * 0.5);
      }
      if (b.stumble > this.t) want = Math.min(want, 1.2);
      if (b.turn > this.t) want = Math.min(want, 1.5);
      if (b === this.owner && this.bs === 'owned' && d > 0.25) {
        // A defender standing in the way blocks the carrier's path.
        for (const o of this.bodies.values()) {
          if (o.team === b.team) continue;
          const ox = o.x - b.x;
          const oy = o.y - b.y;
          const od = hyp(ox, oy);
          if (od < 1.6 && (ox * dx + oy * dy) / (od * d) > 0.5) want = Math.min(want, 1.6);
        }
      }
      // Physical ball: a man going to a spot brakes in time to stop on it,
      // rather than running through it at full pace.
      if (this.bs === 'free' && this.chase[b.team]?.b === b && d > 0) want = Math.min(want, Math.sqrt(2 * (3.2 + 0.12 * raw(b.player, 'acceleration')) * d));
      const wvx = d > 0 ? (dx / d) * want : 0;
      const wvy = d > 0 ? (dy / d) * want : 0;
      const acc = (3.2 + 0.12 * raw(b.player, 'acceleration')) * DT;
      let ax = wvx - b.vx;
      let ay = wvy - b.vy;
      const am = hyp(ax, ay);
      if (am > acc) {
        ax = (ax / am) * acc;
        ay = (ay / am) * acc;
      }
      b.vx += ax;
      b.vy += ay;
      // Don't overshoot the target.
      const sp = hyp(b.vx, b.vy);
      if (sp * DT > d && d < 1) {
        b.vx = dx / DT;
        b.vy = dy / DT;
      }
      b.x = clamp(b.x + b.vx * DT, -3, W + 3);
      b.y = clamp(b.y + b.vy * DT, -3, H + 3);
    }
    // Keep players from standing on top of each other.
    const list = [...this.bodies.values()];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = hyp(dx, dy);
        if (d < 1.1 && d > 0.001) {
          const push = (1.1 - d) / 2;
          if (a !== this.owner) {
            a.x -= (dx / d) * push;
            a.y -= (dy / d) * push;
          }
          if (b !== this.owner) {
            b.x += (dx / d) * push;
            b.y += (dy / d) * push;
          }
        }
      }
    }
  }

  // ======================= misc =======================

  /** A side nobody is there to manage reacts to the score (0.19): it goes for it when behind, sees it out when ahead, and goes back to its plan when level. */
  private react() {
    const R = SPATIAL.tune.react;
    if (this.minute < R.chase) return;
    for (const t of [0, 1] as const) {
      if (this.teams[t].managed && !this.assistant[t]) continue;
      const plan = (this.plans[t] ??= { ...this.tactics[t] });
      const diff = this.score[t] - this.score[t === 0 ? 1 : 0];
      const now = { ...plan };
      if (diff < 0) {
        now.mentality = 'attacking';
        if (this.minute >= R.allIn || diff < -1) now.tempo = 'fast';
        if (this.minute >= R.allIn) now.pressing = 'high';
      } else if (diff === 1 && this.minute >= R.protect) {
        now.mentality = 'defensive';
        if (this.minute >= R.dropOff) now.line = 'deep';
      }
      this.tactics[t] = now;
    }
  }

  /** Every substitution of this side is its manager's to make (0.22), there or not. */
  private byHand(t: 0 | 1): boolean {
    return !!this.teams[t].managed && this.opts.injuries !== 1;
  }

  private autoSubs() {
    if (this.minute < 58) return;
    for (const t of [0, 1] as const) {
      // A person's club is theirs to change; only bots are managed by the engine.
      if (this.byHand(t) || (this.teams[t].managed && !this.assistant[t])) continue;
      if (this.subsUsed[t] >= SPATIAL.maxSubs - 1) continue;
      if (this.minute - this.lastAutoSub[t] < 5) continue;
      // Chasing the game, he goes to his bench sooner, for the men up front first.
      const chasing = this.b6 && this.score[t] < this.score[t === 0 ? 1 : 0] && this.minute >= SPATIAL.tune.react.chase;
      const legs = (b: Body) => b.st.energy - (chasing && b.st.slot?.line === 'ATT' ? 8 : 0);
      const tired = this.teamBodies(t)
        .filter((b) => !this.isGk(b) && legs(b) < (chasing ? SPATIAL.tune.react.legs : 72))
        .sort((a, b) => legs(a) - legs(b))[0];
      if (!tired) continue;
      const sub = this.bestBenchFor(t, tired.st.slot!.role);
      if (sub && this.substitute(t, tired.id, sub)) this.lastAutoSub[t] = this.minute;
    }
  }

  private bestBenchFor(t: 0 | 1, role: string): string | undefined {
    const options = [...this.states.values()].filter((s) => s.team === t && !s.slot && !s.appeared && !s.sentOff && !s.injured);
    let best: string | undefined;
    let bestScore = -1;
    for (const s of options) {
      const p = this.byId.get(s.id)!;
      if ((role === 'GK') !== (p.roles[0] === 'GK')) continue;
      const score = slotScore(p, role as Role);
      if (score > bestScore) {
        bestScore = score;
        best = s.id;
      }
    }
    return best;
  }

  private filler() {
    const [a, b] = this.recentPoss;
    const t: 0 | 1 = a >= b ? 0 : 1;
    const mids = this.teamBodies(t).filter((x) => x.st.slot?.line === 'MID');
    const o = mids.length ? [...mids].sort((x, y) => this.counters.get(y.id)!.passes - this.counters.get(x.id)!.passes)[0] : null;
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'possession', players: o ? [o.id] : [], importance: 0, t: this.t });
    this.recentPoss = [0, 0];
  }

  private clockMinute(): number {
    if (this.half === 1) return Math.min(45, Math.floor(this.minute) + 1);
    return Math.min(90, Math.floor(this.minute) + 1);
  }

  /** Minutes added to a half: what was shown, or more when a set piece was played out. */
  private addedTime(half: 0 | 1): number {
    const shown = this.stoppage[half];
    return this.opts.whistle === 1 ? shown : Math.max(shown, Math.floor(this.minute) - (half === 0 ? 45 : 90));
  }

  private clockExtra(): number | undefined {
    const cap = this.half === 1 ? 45 : 90;
    const over = Math.floor(this.minute) + 1 - cap;
    return over > 0 ? over : undefined;
  }

  /** Event positions use the old 0..100 convention (team 0 attacks toward x = 100). */
  private evPos(x: number, y: number) {
    return { x: (x / W) * 100, y: (y / H) * 100 };
  }

  private push(e: MatchEvent) {
    if (e.t === undefined) e.t = this.t;
    if (!e.pos && e.players[0]) {
      const b = this.bodies.get(e.players[0]);
      if (b) e.pos = this.evPos(b.x, b.y);
    }
    this.events.push(e);
    this.feelEvent(e);
  }

  // ======================= physical ball (spatial-0.14) =======================
  //
  // From 0.14 nothing is decided when the ball is struck. The kicker picks a
  // target and how to hit it; his own error is added; then the ball flies,
  // bounces and rolls (ball.ts). Every quarter second each side sends the
  // player who can get to it soonest; whoever's reach it passes through gets
  // a touch, and how clean that touch is depends on how fast and high it is
  // coming, whether he was expecting it, and who is on him. Interceptions,
  // blocks, saves, knock-downs and second balls all come out of that.

  /** Under 0.14 the ball is free: struck, deflected or loose, and nobody has it. */
  private kick: Kick | null = null;
  private bst: BallState = { x: W / 2, y: H / 2, z: 0, vx: 0, vy: 0, vz: 0, g: BALL.g };
  private lastTouch: Body | null = null;
  /** The last player of each side to touch it (own goals go to the other side's last). */
  private lastOf: [Body | null, Body | null] = [null, null];
  private chase: [Chase | null, Chase | null] = [null, null];
  private gkPlan: { gk: Body; at: number; x: number; y: number; z: number; p: number; kick: Kick; stretch: number } | null = null;
  private path: PathPoint[] = [];

  private pressure01(b: Body): number {
    const d = this.minDist(b.team === 0 ? 1 : 0, b.x, b.y);
    return clamp((3 - d) / 3, 0, 1);
  }

  /** Highest a player can play the ball: a jumping header, or a keeper's hands in his area. */
  private reachZ(b: Body, hands: boolean): number {
    if (hands) return 2.75;
    return 2.2 + 0.025 * (this.e(b, 'heading') - 12);
  }

  /** May this keeper use his hands here (his own area, not from a team-mate's pass)? */
  private handsOk(b: Body, x: number, y: number, k: Kick | null): boolean {
    if (!this.isGk(b)) return false;
    if (fx(b.team, x) > 16.5 || Math.abs(y - H / 2) > 20.16) return false;
    return !(k && k.pass && k.team === b.team);
  }

  /** Put the ball in play from the current spot with this velocity. */
  private strikeBall(k: Kick, vx: number, vy: number, vz: number, g = BALL.g, w = 0) {
    this.bs = 'free';
    this.owner = null;
    this.carry = null;
    this.flight = null;
    this.pending = null;
    this.duelPending = null;
    this.gkHold = false;
    this.bst = { x: this.ball.x, y: this.ball.y, z: this.ball.z, vx, vy, vz, g };
    if (w) this.bst.w = w;
    this.kick = k;
    this.lastTouch = k.from;
    this.lastOf[k.from.team] = k.from;
    k.from.nt = this.t + 0.3;
    this.gkPlan = null;
    this.planKeeper();
  }

  private logFlight(kind: FlightKind, x1: number, y1: number, dur: number, peak: number): BallFlight {
    const f: BallFlight = { kind, t0: this.t, dur: Math.max(0.15, dur), x0: this.ball.x, y0: this.ball.y, x1, y1, peak };
    this.flights.push(f);
    return f;
  }

  /** How far a pass strays, by the passer's skill (0.65 for a good first-division player). */
  private sloppy(skill: number): number {
    if (!this.b4) return 1.35 - skill / 20;
    const T = SPATIAL.brain.tech;
    return (1.35 - T.at / 20) * clamp(Math.exp((T.at - skill) * T.strike), 0.4, 2);
  }

  /** How many attribute points a side is better than the other at keeping the ball and winning it back, looked at once a minute. */
  private edgeAt = -1;
  private edgeNow = 0;
  private edge(t: 0 | 1): number {
    const min = Math.floor(this.t / 60);
    if (min !== this.edgeAt) {
      this.edgeAt = min;
      const level = (side: 0 | 1) => {
        const out = this.teamBodies(side).filter((b) => !this.isGk(b));
        let sum = 0;
        for (const b of out) for (const a of BALL_SKILL) sum += this.squash(raw(b.player, a));
        return sum / (Math.max(1, out.length) * BALL_SKILL.length);
      };
      this.edgeNow = level(0) - level(1);
    }
    return t === 0 ? this.edgeNow : -this.edgeNow;
  }

  /** How much being closed down bothers him: 1 for a good first-division player, less for a calmer one. */
  private calm(b: Body): number {
    if (!this.b4) return 1;
    const T = SPATIAL.brain.tech;
    return clamp(Math.exp((T.at - this.e(b, 'composure')) * T.calm), 0.4, 2);
  }

  /** What his first touch is worth, on the scale the ball's difficulty is measured on. */
  private touchSkill(b: Body): number {
    const f = this.e(b, 'firstTouch');
    return (f / 20) * 2.2 + (this.b4 ? (f - SPATIAL.brain.tech.at) * SPATIAL.brain.tech.touch : 0);
  }

  /** Angle error (radians) and speed error (share) of a strike by this player. */
  private strikeError(c: Body, skill: number, lofted: boolean, extra = 1): { yaw: number; pace: number } {
    const p = this.pressure01(c) * this.calm(c);
    const s = this.sloppy(skill) * (1 + 0.6 * p) * extra;
    return { yaw: this.rng.normal() * SPATIAL.ball.passYaw * s * (lofted ? 1.5 : 1), pace: this.rng.normal() * SPATIAL.ball.passPace * s * (lofted ? 1.3 : 1) };
  }

  private passPhys(c: Body, m: Body, kind: FlightKind, plan: { x: number; y: number; p: number; dur: number; speed: number; peak: number }, overTop = false) {
    const t = c.team;
    this.counters.get(c.id)!.passes++;
    const offLine = this.offsideLine(t);
    const offside: Body[] = [];
    for (const b of this.teamBodies(t)) {
      if (b === c || this.isGk(b)) continue;
      const bx = fx(t, b.x + b.vx * 0.1);
      if (bx > offLine + 0.4 && bx > fx(t, c.x)) offside.push(b);
    }
    const lofted = kind === 'long' || kind === 'cross' || overTop;
    const skill = this.passSkill(c, kind);
    const L = this.launchFor(c.x, c.y, kind, overTop, plan.x, plan.y, skill);
    let extra = kind === 'through' ? 1.2 : 1;
    let bend = 0;
    if (this.b6) {
      if (kind === 'cross') {
        const foot = this.crossFoot(c);
        extra *= foot.stray;
        bend = foot.w;
      }
      if (this.has(c, kind === 'cross' ? 'whips_crosses' : kind === 'through' ? 'killer_pass' : 'long_passes') && (lofted || kind === 'through')) extra *= SPATIAL.tune.trait.strike;
    }
    const err = this.strikeError(c, skill, lofted, extra);
    // struck to one side of the man, to bend in to him
    const yaw = L.yaw + err.yaw - (bend * L.dur) / 2;
    const vh = L.vh * (1 + err.pace);
    const vz = L.vz * (1 + err.pace * 0.5);
    const dur = L.dur;
    const peak = (vz * vz) / (2 * BALL.g);
    this.lastPass = { from: c, to: m, kind, t: this.t, fromX: fx(t, c.x), fromY: fy(t, c.y), toX: fx(t, plan.x) };
    if (this.v2 && (kind === 'through' || kind === 'long') && m.run?.phase === 'go') this.caughtTurning(t, plan.x, plan.y);
    const log = this.logFlight(kind, plan.x, plan.y, dur, peak);
    this.strikeBall({ kind, from: c, team: t, t0: this.t, to: m, pass: true, offside, shot: null, log, corner: false, oppTouched: false }, Math.cos(yaw) * vh, Math.sin(yaw) * vh, vz, BALL.g, bend);
  }

  private passSkill(c: Body, kind: FlightKind): number {
    return this.e(c, kind === 'through' ? 'vision' : kind === 'cross' ? 'crossing' : 'passing');
  }

  /** How a pass from (x0, y0) to (x1, y1) is struck, before the passer's error. */
  private launchFor(x0: number, y0: number, kind: FlightKind, overTop: boolean, x1: number, y1: number, skill: number): { vh: number; vz: number; yaw: number; dur: number } {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.max(1, hyp(dx, dy));
    const yaw = Math.atan2(dy, dx);
    if (kind === 'long' || kind === 'cross' || overTop) {
      // A cross is aimed at head height; a long ball to drop at his feet.
      const h = kind === 'cross' ? 1.7 : 0.4;
      const td = dist / (kind === 'cross' ? 22 : 19) + 0.45;
      const l = loftFor(dist, td, h);
      return { vh: l.vh, vz: l.vz, yaw, dur: td };
    }
    // Firm to feet; a ball into space is weighted for the runner to meet.
    const arrive = kind === 'through' ? 6 + 0.15 * dist : clamp(SPATIAL.ball.arrive + 0.4 * dist + 0.15 * (skill - 12), 8, 16);
    const vh = Math.min(SPATIAL.ball.maxPass, groundSpeedFor(dist, arrive));
    let dur = groundTime(vh, dist);
    if (!Number.isFinite(dur)) dur = dist / Math.max(1, vh);
    return { vh, vz: 0, yaw, dur };
  }

  /**
   * The passer's read of a pass with a real ball: where it would go if struck
   * true, who gets there first, and how likely the man it is for is to bring
   * it down. Used to pick passes; the strike itself then has its error.
   */
  private passOdds(c: Body, m: Body, kind: FlightKind, overTop: boolean, x: number, y: number): { p: number; dur: number } {
    const t = c.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const skill = this.passSkill(c, kind);
    const L = this.launchFor(c.x, c.y, kind, overTop, x, y, skill);
    const path = predict({ x: c.x, y: c.y, z: 0.05, vx: Math.cos(L.yaw) * L.vh, vy: Math.sin(L.yaw) * L.vh, vz: L.vz, g: BALL.g }, 4, 0.1);
    const k = { kind, from: c, team: t, t0: this.t, to: m, pass: true, offside: [], shot: null, log: null, corner: false, oppTouched: false } as Kick;
    const r = this.interceptOf(m, path, k);
    // Each defender who can get there before him, or at the same moment, may cut it out.
    const cut = this.b5 ? SPATIAL.brain.settle : SPATIAL.ball;
    let p = 1;
    for (const o of this.teamBodies(d)) {
      const oc = this.interceptOf(o, path, k, r.t + 1.2 + 1e-9);
      if (oc.t > r.t + 1.2) continue;
      p *= 1 - cut.cutMax * sig((r.t - oc.t) * SPATIAL.ball.cutSharp + cut.cutBias);
    }
    // The ball when he meets it: how fast and high, and who is on him.
    const pt = path.find((q) => q.t >= r.t - 1e-6) ?? path[path.length - 1];
    if (pt) {
      const dr = this.minDist(d, r.x, r.y);
      const press = clamp((3 - dr) / 3, 0, 1);
      const D = (pt.z > 0.6 ? (0.8 * pt.v) / 12 + 0.5 : (0.85 * pt.v) / 16) + press * 0.4 * this.calm(m);
      if (!(this.br && SPATIAL.brain.crossFirst && kind === 'cross')) p *= sig(3 * (this.touchSkill(m) - D) + SPATIAL.ball.control);
      // Out of play before he gets there.
      if (r.x <= 0.5 || r.x >= W - 0.5 || r.y <= 0.5 || r.y >= H - 0.5) p *= 0.3;
    }
    // A man right on him, in the way of it: the pass may hit him before anyone has to read anything.
    if (this.br) {
      const L0 = hyp(x - c.x, y - c.y) || 1;
      const ux = (x - c.x) / L0, uy = (y - c.y) / L0;
      for (const o of this.teamBodies(d)) {
        const ox = o.x + o.vx * 0.15 - c.x, oy = o.y + o.vy * 0.15 - c.y;
        const along = ox * ux + oy * uy;
        if (along < 0 || along > 5) continue;
        const side = Math.abs(ox * uy - oy * ux);
        if (side < 1.1) p *= 1 - SPATIAL.ball.passBlock * (1 - side / 1.1);
      }
    }
    // How true he can strike it over that distance.
    const dist = hyp(x - c.x, y - c.y);
    p *= 1 - dist * SPATIAL.passErrPerM * this.sloppy(skill) * (kind === 'through' ? 1.4 : 1) * (kind === 'long' || kind === 'cross' || overTop ? 1.5 : 1);
    return { p: clamp(p, 0.01, 0.995), dur: r.t };
  }

  private clearPhys(by: Body, x: number, y: number, header: false | 'header' | 'cross' = false) {
    const t = by.team;
    const Z = this.b6 ? SPATIAL.tune.behind : SPATIAL.brain.behind;
    if (this.br && fx(t, x) < Z.line && !this.isGk(by)) {
      const back = -(fx(t, by.x + by.vx) - fx(t, by.x));
      if (back > Z.back || this.minDist(t === 0 ? 1 : 0, by.x, by.y) < Z.man && back > 0) {
        // Behind for a corner, on the side of the goal he is on.
        const s = this.ball.y > H / 2 ? 1 : -1;
        const gy = H / 2 + s * Math.max(GOAL_HALF + 3, Math.abs(this.ball.y - H / 2));
        const dx = fx(t, -1) - this.ball.x, dy = gy - this.ball.y;
        const a = Math.atan2(dy, dx) + this.strikeError(by, this.e(by, header ? 'heading' : 'passing'), true, 1.3).yaw;
        this.poss = t;
        this.strikeBall({ kind: 'clear', from: by, team: t, t0: this.t, to: null, pass: false, offside: [], shot: null, log: this.logFlight('clear', fx(t, -1), gy, hyp(dx, dy) / 12, 1), corner: false, oppTouched: false }, Math.cos(a) * 12, Math.sin(a) * 12, 3);
        return;
      }
    }
    const tx = fx(t, clamp(fx(t, x) + 35 + this.rng.next() * 30 * (0.6 + this.e(by, 'strength') / 50), 38, 85));
    const ty = clamp(y + (this.rng.next() - 0.5) * 40, 2, H - 2);
    const dist = hyp(tx - this.ball.x, ty - this.ball.y);
    const err = this.strikeError(by, this.e(by, header ? 'heading' : 'passing'), true, header ? 1.6 : 1.3);
    const yaw = Math.atan2(ty - this.ball.y, tx - this.ball.x) + err.yaw;
    const td = dist / 20 + 0.9;
    const l = loftFor(dist, td, 0);
    const log = this.logFlight('clear', tx, ty, td, (l.vz * l.vz) / (2 * BALL.g));
    this.poss = t;
    this.strikeBall({ kind: 'clear', from: by, team: t, t0: this.t, to: null, pass: false, offside: [], shot: null, log, corner: false, oppTouched: false }, Math.cos(yaw) * l.vh * (1 + err.pace), Math.sin(yaw) * l.vh * (1 + err.pace), l.vz);
  }

  private cornerPhys(tk: Body, r: Restart) {
    const t = r.team;
    const targets = this.teamBodies(t).filter((b) => b !== tk && inBox(fx(t, b.x), fy(t, b.y)));
    const near = fy(t, r.y) < H / 2 ? -1 : 1;
    const C = SPATIAL.tune.corners;
    const suits = (b: Body) => {
      if (!r.plan) return 1;
      const at = (fy(t, b.y) - H / 2) * near;
      return (this.has(b, 'attacks_headers') ? 1.6 : 1) * (r.plan === 'near' && at > 0.5 ? C.pull : r.plan === 'far' && at < -0.5 ? C.pull : 1);
    };
    const m = targets.length ? this.rng.weighted(targets, (b) => (0.6 * this.e(b, 'heading') + 0.4 * this.e(b, 'strength')) ** 2 * suits(b)) : null;
    // A right-footer from the left (or the other way round) swings it in towards goal; from his own side it swings out.
    const foot = this.b6 ? tk.player.foot : undefined;
    const inswing = !!foot && this.wrongSide(tk, fy(t, r.y));
    const bend = foot ? SPATIAL.tune.bend.corner * (foot === 'R' ? -1 : 1) * (this.has(tk, 'whips_crosses') ? 1.3 : 1) : 0;
    const lx = m ? m.x + (foot ? (inswing === (t === 0) ? 0.8 : -0.8) : 0) : fx(t, W - 8);
    const ly = m ? m.y : H / 2;
    this.lastPass = m ? { from: tk, to: m, kind: 'cross', t: this.t, fromX: fx(t, r.x), fromY: fy(t, r.y), toX: fx(t, lx) } : null;
    this.counters.get(tk.id)!.passes++;
    const dist = hyp(lx - this.ball.x, ly - this.ball.y);
    const err = this.strikeError(tk, this.e(tk, 'crossing'), true, 1.1 * (this.has(tk, 'dead_ball') ? SPATIAL.tune.trait.dead : 1));
    const td = dist / 21 + 0.5;
    const yaw = Math.atan2(ly - this.ball.y, lx - this.ball.x) + err.yaw - (bend * td) / 2;
    const l = loftFor(dist, td, 1.8);
    const log = this.logFlight('cross', lx, ly, td, (l.vz * l.vz) / (2 * BALL.g));
    this.strikeBall({ kind: 'cross', from: tk, team: t, t0: this.t, to: m, pass: true, offside: [], shot: null, log, corner: true, oppTouched: false }, Math.cos(yaw) * l.vh * (1 + err.pace), Math.sin(yaw) * l.vh * (1 + err.pace), l.vz * (1 + err.pace * 0.5), BALL.g, bend);
  }

  /** The ball comes loose (a tackle, a scramble): it squirts off at a few m/s. */
  private spill(by: Body | null, x: number, y: number, speed = 3 + this.rng.next() * 4) {
    this.ball.x = clamp(x, 0.5, W - 0.5);
    this.ball.y = clamp(y, 0.5, H - 0.5);
    this.ball.z = 0;
    const a = this.rng.next() * Math.PI * 2;
    const from = by ?? this.nearest([...this.bodies.values()], x, y)!;
    this.strikeBall({ kind: 'pass', from, team: from.team, t0: this.t, to: null, pass: false, offside: [], shot: null, log: null, corner: false, oppTouched: false }, Math.cos(a) * speed, Math.sin(a) * speed, this.rng.next() * 1.5);
    from.nt = this.t + 0.5;
  }

  private shootPhys(s: Body, opts: { header?: boolean; corner?: boolean; freekick?: boolean; penalty?: boolean }) {
    const t = s.team;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const chance = this.chanceType(s, opts);
    // A free kick goes over the wall, so the bodies in it don't hide the goal.
    let xg = opts.penalty ? 0.78 : this.br && opts.freekick ? xgAt(fx(t, s.x), fy(t, s.y)) : this.shotXg(s, !!opts.header) * (opts.freekick ? 0.95 : 1);
    xg = Math.round(clamp(xg, 0.01, 0.85) * 100) / 100;
    const gk = this.gkOf(d);
    const far = hyp(fx(t, s.x) - W, fy(t, s.y) - H / 2) > 18;
    const skillAttr = opts.header ? 'heading' : far && !opts.penalty ? 'longShots' : 'finishing';
    const skill = 0.75 * this.e(s, skillAttr) + 0.25 * this.e(s, 'composure');
    this.counters.get(s.id)!.shots++;
    const lp = this.lastPass;
    const creator = lp && lp.to === s && lp.from !== s && this.t - lp.t < 7 && lp.from.team === t ? lp.from : undefined;
    if (creator) this.counters.get(creator.id)!.keyPasses++;
    const p = this.pressure01(s);
    const st = SPATIAL.brain.strike;
    const base = this.br ? st.err * (opts.penalty ? 1 : opts.freekick ? st.wall : st.open) : SPATIAL.ball.shotErr * (opts.penalty ? 0.55 : 1);
    const T = SPATIAL.tune.trait;
    const placed = opts.freekick || opts.penalty;
    const weak = !opts.header && !placed && this.shootsWith(s) === 'weak';
    // A free kick or a shot from range off the good foot can be bent round the wall or the keeper.
    const curls = this.b6 && !!s.player.foot && !opts.header && !opts.penalty && !weak && (opts.freekick || (this.has(s, 'curls_shots') && hyp(fx(t, s.x) - W, fy(t, s.y) - H / 2) > 12));
    const foot = (weak ? this.weakFoot(s) : 1) * (curls && !placed ? T.curl : 1) * (placed && this.has(s, 'dead_ball') ? T.dead : 1);
    const F = SPATIAL.brain.finish;
    const finisher = this.b7 && !placed && !opts.header ? Math.exp(-F.edge * Math.tanh((skill - F.at) / F.span)) : 1;
    const sd0 = base * (1.35 - skill / 20) * (1 + 0.5 * p) * (opts.header ? 1.5 : 1) * foot * finisher;
    // Where he aims: inside a post, usually the side the keeper has left open.
    const gx = fx(t, W + 0.6);
    const gkY = gk ? gk.y : H / 2;
    const open = gkY > H / 2 ? -1 : 1;
    const side = opts.penalty ? (this.rng.chance(0.5) ? 1 : -1) : this.rng.chance(0.68) ? open : -open;
    // He knows how wild he can be, and leaves himself that much margin.
    const margin = this.br ? Math.min(1.5, sd0 * hyp(gx - this.ball.x, H / 2 - this.ball.y)) : 0;
    const inset = SPATIAL.ball.aimInset + this.rng.next() * SPATIAL.ball.aimSpread + margin * 0.5;
    const aimY = H / 2 + side * (GOAL_HALF - inset);
    const aimZ = opts.header ? 0.2 + this.rng.next() * 1.6 : this.rng.chance(0.45) ? 0.15 + this.rng.next() * 0.5 : 0.6 + this.rng.next() * (1.6 - margin * 0.6);
    const z0 = opts.header ? Math.max(1.5, this.ball.z) : 0.1;
    this.ball.z = z0;
    const dist = hyp(gx - this.ball.x, aimY - this.ball.y);
    const power = opts.header ? 10 + 0.3 * this.e(s, 'heading') : opts.penalty ? 23 : 20 + 0.4 * this.e(s, far ? 'longShots' : 'finishing') + (far && this.has(s, 'long_shots') ? T.power : 0);
    const sd = sd0 * (1 + Math.max(0, dist - 12) * 0.01);
    const target = Math.atan2(aimY - this.ball.y, gx - this.ball.x);
    let stray = this.rng.normal() * sd;
    if (this.b7) stray = this.tameYaw(target, stray, gx);
    const aim = target + stray;
    const vh = Math.min(BALL.maxKick, power * (1 + this.rng.normal() * 0.05));
    let vz: number;
    let g = BALL.g;
    const tg = airTime(vh, dist);
    const bend = curls ? SPATIAL.tune.bend[opts.freekick ? 'freekick' : 'shot'] * (s.player.foot === 'R' ? -1 : 1) : 0;
    const yaw = aim - (bend * tg) / 2;
    if (opts.freekick && dist > 14) {
      // Up and over the wall at 9.15 m, then dipping under the bar.
      const dip = dipFor(vh, 9.15, 2.35 + this.rng.normal() * 0.25 * (1.35 - skill / 20), dist, aimZ);
      vz = dip.vz;
      g = dip.g;
    } else vz = (aimZ - z0 + 0.5 * g * tg * tg) / tg;
    vz += this.rng.normal() * sd * vh * (this.br ? 1 : 0.35);
    if (this.b7) {
      // How high it would cross the line; well over the bar is over the bar.
      const top = 2.44 + SPATIAL.brain.wild.free;
      const over = z0 + vz * tg - 0.5 * g * tg * tg - top;
      if (over > 0) vz -= (over * (1 - SPATIAL.brain.wild.keep)) / tg;
    }
    const log = this.logFlight('shot', gx, aimY, tg, Math.max(0.8, (vz * vz) / (2 * g)));
    this.lastPass = null;
    const k: Kick = {
      kind: 'shot', from: s, team: t, t0: this.t, to: null, pass: false, offside: [], log, corner: !!opts.corner, oppTouched: false,
      shot: { s, xg, chance, creator, minute: this.clockMinute(), extra: this.clockExtra(), t0: this.t, pos: this.evPos(s.x, s.y), keeper: null, penalty: !!opts.penalty },
    };
    this.strikeBall(k, Math.cos(yaw) * vh, Math.sin(yaw) * vh, vz, g, bend);
  }

  /** A shot's sideways error: untouched until it is well wide of a post, then most of what is left is taken off. */
  private tameYaw(target: number, stray: number, gx: number): number {
    const { free, keep } = SPATIAL.brain.wild;
    const dx = Math.abs(gx - this.ball.x);
    const dir = gx > this.ball.x ? 1 : -1;
    // the line runs up the y axis, so turning one way raises y for one side and lowers it for the other
    const up = stray * dir > 0;
    const edge = Math.atan2(H / 2 + (up ? 1 : -1) * (GOAL_HALF + free) - this.ball.y, dx);
    const aimed = Math.atan2(Math.sin(target), Math.cos(target) * dir);
    const room = Math.abs(edge - aimed);
    const off = Math.abs(stray);
    return off <= room ? stray : Math.sign(stray) * (room + (off - room) * keep);
  }

  /** A shot is over: write it to the ledger. */
  private resolveShot(outcome: ShotOutcome, by?: Body) {
    const k = this.kick;
    const sh = k?.shot;
    if (!k || !sh) return;
    k.shot = null;
    if (outcome !== 'goal' && sh.keeper) outcome = 'saved';
    else if (outcome !== 'goal' && sh.blocker) {
      outcome = 'blocked';
      by = sh.blocker;
    }
    const s = sh.s;
    const t = s.team;
    const onTarget = outcome === 'goal' || outcome === 'saved';
    const sc = this.counters.get(s.id);
    if (sc && onTarget) sc.onTarget++;
    const gk = sh.keeper ?? (outcome === 'saved' ? by : undefined);
    if (outcome === 'saved' && gk) this.counters.get(gk.id)!.saves++;
    if (outcome === 'blocked' && by) this.counters.get(by.id)!.tackles++;
    const players = [s.id];
    if (sh.creator) players.push(sh.creator.id);
    if (outcome === 'saved' && gk) players.push(gk.id);
    if (outcome === 'blocked' && by) players.push(by.id);
    const importance = outcome === 'goal' ? 3 : sh.xg >= 0.2 || sh.chance === 'penalty' ? 3 : onTarget ? 2 : 1;
    const assist = outcome === 'goal' && sh.creator ? sh.creator.id : undefined;
    this.push({ minute: sh.minute, extra: sh.extra, team: t, kind: outcome === 'goal' ? 'goal' : 'shot', players, importance, pos: sh.pos, shot: { xg: sh.xg, outcome, chance: sh.chance, assist, onTarget }, t: sh.t0, tEnd: this.t });
    if (k.log) {
      k.log.outcome = outcome;
      k.log.dur = Math.max(0.15, this.t - k.log.t0);
      k.log.x1 = this.bst.x;
      k.log.y1 = this.bst.y;
    }
  }

  /**
   * Work out the keeper's save for the ball's new path, if it is heading in:
   * where it passes him, how long he has once he has read it, and how far he
   * can dive in that time.
   */
  private planKeeper() {
    this.gkPlan = null;
    const k = this.kick;
    if (!k) return;
    const path = predict(this.bst, 2.6, 0.05);
    let prev = { t: 0, x: this.bst.x, y: this.bst.y, z: this.bst.z, v: 0 };
    let cross: PathPoint | null = null;
    let def: 0 | 1 = 0;
    for (const p of path) {
      if (p.x > W || p.x < 0) {
        def = p.x > W ? 1 : 0;
        const u = (def === 1 ? W - prev.x : prev.x) / Math.max(1e-6, Math.abs(p.x - prev.x));
        const y = prev.y + (p.y - prev.y) * u;
        const z = prev.z + (p.z - prev.z) * u;
        if (Math.abs(y - H / 2) < GOAL_HALF + 0.11 && z < 2.44) cross = { t: prev.t + (p.t - prev.t) * u, x: def === 1 ? W : 0, y, z, v: p.v };
        break;
      }
      if (p.y < 0 || p.y > H) break;
      prev = p;
    }
    if (!cross) return;
    const gk = this.gkOf(def);
    if (!gk || gk.st.sentOff) return;
    if (k.team === def && k.kind !== 'shot' && !k.shot) {
      // Our own ball rolling back toward goal: the keeper just goes and gets it.
    }
    // Where the ball passes level with him (or the line, if he is behind it).
    const gkD = Math.max(0.2, fx(def, gk.x));
    let P: PathPoint = cross;
    for (const p of path) {
      if (fx(def, p.x) <= gkD) {
        P = p;
        break;
      }
    }
    const g = this.e(gk, 'goalkeeping');
    // Bodies in the way of his view make him slower to pick it up.
    let screened = false;
    for (const o of this.bodies.values()) {
      if (o === gk || o === k.from) continue;
      if (this.segDist(this.bst.x, this.bst.y, P.x, P.y, o) < 1.2) screened = true;
    }
    let react = SPATIAL.ball.gkReact - 0.008 * (g - 12) + (screened ? 0.1 : 0);
    let gy = gk.y;
    let wrong = false;
    let side = 0;
    if (k.shot?.penalty) {
      // He picks a side and goes early.
      const r = this.rng.next();
      const guess = r < 0.44 ? -1 : r < 0.88 ? 1 : 0;
      gy = H / 2 + guess * 2.2;
      react = 0.05;
      if (this.br) {
        // One dive from the middle of the goal, started just before the kick. Gone the wrong way, he only has a trailing leg.
        gy = H / 2;
        react = guess === 0 ? react : -SPATIAL.brain.penaltyEarly;
        wrong = guess !== 0 && (P.y - gy) * guess < 0;
        side = guess * 2.2;
      }
    }
    let L = Math.abs(P.y - gy);
    if (P.z > 2.0) L += (P.z - 2.0) * 1.2;
    if (P.z < 0.45 && L > 1.2) L += 0.25;
    const ta = P.t - react;
    const dive = (this.br ? SPATIAL.brain.gkDive : SPATIAL.ball.gkDive) + 0.1 * (g - 12);
    const covered = 1.05 + (ta > 0 ? Math.min(2.1, dive * ta) : 0) + Math.max(0, ta - (this.br ? 2.1 / dive : 0.55)) * 3.5;
    const margin = covered - L;
    const pTouch = wrong ? (Math.abs(P.y - gy) < 0.5 ? 0.5 : 0) : sig(margin * 4 + 0.5);
    this.gkPlan = { gk, at: this.t + P.t, x: P.x, y: P.y, z: P.z, p: pTouch, kick: k, stretch: L };
    // On a penalty he goes where he guessed, right or wrong.
    if (this.br && k.shot?.penalty) this.gkPlan.y = side ? H / 2 + side : P.y;
    gk.task = { x: P.x, y: this.gkPlan.y };
  }

  private updateFree() {
    const n = Math.round(DT / BALL.sub);
    for (let i = 0; i < n; i++) {
      const s = (i + 1) * BALL.sub;
      const now = this.t - DT + s;
      stepBall(this.bst, BALL.sub);
      this.ball.x = this.bst.x;
      this.ball.y = this.bst.y;
      this.ball.z = this.bst.z;
      if (this.ballOut()) return;
      const gp = this.gkPlan;
      if (gp && gp.kick === this.kick && now >= gp.at - 1e-6) {
        this.gkPlan = null;
        if (this.bodies.has(gp.gk.id) && this.rng.chance(gp.p)) {
          gp.gk.x = this.bst.x - (gp.gk.team === 0 ? -0.3 : 0.3);
          gp.gk.y = this.bst.y;
          return this.keeperHands(gp.gk, now, gp.stretch);
        }
        // Beaten: it is past him, so his body gets no second go at it.
        if (this.br && gp.kick.shot) gp.gk.nt = now + 0.5;
      }
      if (this.touches(now, s)) return;
    }
  }

  /** The ball has gone out of play, or in: true if so. */
  private ballOut(): boolean {
    const b = this.bst;
    const last = this.lastTouch;
    const lt = last ? last.team : this.poss;
    if (b.x > W + 0.11 || b.x < -0.11) {
      const def: 0 | 1 = b.x > W ? 1 : 0;
      const att: 0 | 1 = def === 0 ? 1 : 0;
      if (Math.abs(b.y - H / 2) < GOAL_HALF && b.z < 2.44) {
        this.goalIn(att);
        return true;
      }
      this.resolveShot('off_target');
      if (lt === def) this.cornerFor(att, b.y);
      else this.setRestart('goalkick', def, fx(def, 5.5), H / 2 + (this.rng.chance(0.5) ? -9 : 9));
      return true;
    }
    if (b.y < -0.11 || b.y > H + 0.11) {
      this.resolveShot('off_target');
      const tm: 0 | 1 = lt === 0 ? 1 : 0;
      this.poss = tm;
      this.setRestart('throw', tm, clamp(b.x, 1, W - 1), b.y < 0 ? 0 : H);
      return true;
    }
    return false;
  }

  private goalIn(att: 0 | 1) {
    const def: 0 | 1 = att === 0 ? 1 : 0;
    const k = this.kick;
    if (k?.shot && k.shot.s.team === att) {
      this.resolveShot('goal');
    } else {
      // In off someone, or a cross that drifts in: the goal goes to the scoring side's last man on it.
      if (k?.shot) this.resolveShot('blocked', this.lastOf[def] ?? undefined);
      const s = this.lastOf[att] ?? this.nearest(this.teamBodies(att), this.bst.x, this.bst.y);
      if (!s) return this.setRestart('kickoff', def, W / 2, H / 2, SPATIAL.restartDelay.goal as number);
      this.counters.get(s.id)!.shots++;
      this.counters.get(s.id)!.onTarget++;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: att, kind: 'goal', players: [s.id], importance: 3, pos: this.evPos(this.bst.x, this.bst.y), shot: { xg: 0.05, outcome: 'goal', chance: 'open_play', onTarget: true }, t: this.t, tEnd: this.t });
      this.flights.push({ kind: 'shot', t0: this.t - 0.2, dur: 0.2, x0: this.bst.x, y0: this.bst.y, x1: this.bst.x, y1: this.bst.y, peak: 0.5, outcome: 'goal' });
    }
    this.score[att]++;
    this.setRestart('kickoff', def, W / 2, H / 2, SPATIAL.restartDelay.goal as number);
  }

  /** The keeper gets his hands to it: held, or pushed away. */
  private keeperHands(gk: Body, now: number, stretch = 0) {
    const v = speedOf(this.bst);
    const k = this.kick;
    if (k?.shot && k.shot.s.team !== gk.team) k.shot.keeper = gk;
    let crowd = 0;
    for (const o of this.teamBodies(gk.team === 0 ? 1 : 0)) if (hyp(o.x - gk.x, o.y - gk.y) < 2) crowd++;
    const g = this.e(gk, 'goalkeeping');
    const pHold = clamp(0.95 - 0.025 * Math.max(0, v - 9) + 0.02 * (g - 12) - 0.1 * crowd, 0.12, 0.96);
    this.lastTouch = gk;
    this.lastOf[gk.team] = gk;
    if (this.rng.chance(pHold)) {
      this.resolveShot('saved', gk);
      this.ball.z = 0;
      return this.gain(gk, { held: true });
    }
    const T = SPATIAL.brain.tip;
    if (this.br && stretch > T.from) {
      // Fingertips: it carries on, turned past the near post, or over the bar if it was high.
      const line = fx(gk.team, 0);
      const over = this.bst.z > 1.7;
      const s = this.bst.y > H / 2 ? 1 : -1;
      const y = over ? this.bst.y : H / 2 + s * (GOAL_HALF + 0.6 + this.rng.next() * 4);
      const sp = v * (T.keep[0] + this.rng.next() * (T.keep[1] - T.keep[0]));
      const dx = line - this.bst.x + (gk.team === 0 ? -0.5 : 0.5);
      const dy = y - this.bst.y;
      const l = hyp(dx, dy) || 1;
      this.bst.vx = (dx / l) * sp;
      this.bst.vy = (dy / l) * sp;
      const time = l / Math.max(1, sp);
      this.bst.vz = over ? (3.2 - this.bst.z) / time + 0.5 * BALL.g * time : this.rng.next() * 2;
      this.bst.g = BALL.g;
      if (this.bst.w) this.bst.w = 0;
      gk.nt = now + 0.6;
      gk.stumble = this.t + 0.8;
      if (k) k.oppTouched = true;
      return this.planKeeperAfterTouch();
    }
    // Parried: away from goal, wide if he can.
    // Pushed round the post or out to the side, rarely back into the middle.
    const out = gk.team === 0 ? 0 : Math.PI;
    const toSide = this.bst.y > H / 2 ? 1 : -1;
    const a = out + (gk.team === 0 ? 1 : -1) * toSide * (0.5 + this.rng.next() * 1.3) * (this.rng.chance(0.8) ? 1 : -1);
    const sp = v * (0.25 + this.rng.next() * 0.25);
    this.bst.vx = Math.cos(a) * sp;
    this.bst.vy = Math.sin(a) * sp;
    this.bst.vz = 1 + this.rng.next() * 3;
    this.bst.g = BALL.g;
    if (this.bst.w) this.bst.w = 0;
    gk.nt = now + 0.6;
    gk.stumble = this.t + 0.8;
    if (k) k.oppTouched = true;
    this.planKeeperAfterTouch();
  }

  private planKeeperAfterTouch() {
    this.gkPlan = null;
    this.planKeeper();
  }

  /** Who is near enough to the ball to play it this sub-step, and what they do with it. True if the ball is no longer free. */
  private touches(now: number, s: number): boolean {
    const b = this.bst;
    const k = this.kick;
    const v = speedOf(b);
    const slow = v < 4.5;
    let best: [{ o: Body; d: number; prep: boolean } | null, { o: Body; d: number; prep: boolean } | null] = [null, null];
    // Closest the ball came to each player during this sub-step, so a ball and
    // a man running at each other can't pass through one another between checks.
    const sub = BALL.sub;
    for (const o of this.bodies.values()) {
      if (o.nt > now) continue;
      const ox = o.x + o.vx * s;
      const oy = o.y + o.vy * s;
      const rx = b.x - ox;
      const ry = b.y - oy;
      const dvx = (b.vx - o.vx) * sub;
      const dvy = (b.vy - o.vy) * sub;
      const dd = dvx * dvx + dvy * dvy;
      const u = dd > 1e-9 ? clamp((rx * dvx + ry * dvy) / dd, 0, 1) : 0;
      const d = hyp(rx - dvx * u, ry - dvy * u);
      if (d > 2.4) continue;
      const hands = this.handsOk(o, b.x, b.y, k);
      if (b.z > this.reachZ(o, hands)) continue;
      const chaser = this.chase[o.team]?.b === o;
      const prep = chaser || (k?.to === o);
      let r = hands ? 1.25 : b.z < 0.6 ? 0.9 : b.z < 1.8 ? 0.7 : 0.6;
      // Ready for it, he adjusts his feet and stretches.
      if (prep) r += SPATIAL.ball.prepReach;
      // A ball he wasn't ready for: only what comes right at him.
      else if (!slow) r *= SPATIAL.ball.reflexReach;
      // Defenders throw themselves at a shot if they have a moment to see it.
      if (k?.shot && o.team !== k.team && !hands) r += Math.min(SPATIAL.ball.lunge, 3 * Math.max(0, now - k.t0 - 0.05));
      if (d > r) continue;
      if (k && !slow && o.team === k.team) {
        // Team-mates leave a pass meant for someone else, and never stop a shot.
        if (k.shot) continue;
        if (k.pass && !prep) continue;
        // With nobody on him he lets a high ball drop rather than head it
        // (in the box, a cross is there to be headed).
        if (b.z > 1.7 && !hands && !(k.kind === 'cross' && inBox(fx(o.team, b.x), fy(o.team, b.y))) && this.minDist(o.team === 0 ? 1 : 0, b.x, b.y) > 3) continue;
      }
      // The save is worked out in planKeeper: the dive decides it, not where he happens to be standing.
      if (this.br && k?.shot && this.gkPlan?.gk === o && this.gkPlan.kick === k) continue;
      if (!prep && o.team !== k?.team && !slow) {
        // Sticking a leg out at a ball he wasn't ready for. A shot that hits
        // him hits him; one he has to stretch for, he gets to some of the time.
        const rel = hyp(b.vx - o.vx, b.vy - o.vy);
        const pReflex = k?.shot ? (d < 0.5 ? 1 : SPATIAL.ball.blockReach) : clamp(SPATIAL.ball.reflex - rel * 0.03, 0.2, 0.9) * (0.75 + this.e(o, 'anticipation') / 80);
        if (!this.rng.chance(pReflex)) {
          o.nt = now + 0.5;
          continue;
        }
      }
      const cur = best[o.team];
      if (!cur || d < cur.d) best[o.team] = { o, d, prep };
    }
    let [a0, a1] = best;
    if (!a0 && !a1) return false;
    // A man right on him contests it even if he isn't the one who'd get there
    // first: a marker goes up with the attacker, a defender gets a foot in.
    if (!a0 || !a1) {
      const only = (a0 ?? a1)!;
      const ot: 0 | 1 = only.o.team === 0 ? 1 : 0;
      const close = b.z > 1.2 ? SPATIAL.ball.contestAir : SPATIAL.ball.contestGround;
      let c: Body | null = null;
      let cd = close;
      for (const o of this.teamBodies(ot)) {
        if (o.nt > now || o.stumble > this.t) continue;
        if (b.z > this.reachZ(o, this.handsOk(o, b.x, b.y, k)) + 0.2) continue;
        const d = hyp(o.x + o.vx * s - b.x, o.y + o.vy * s - b.y);
        if (d < cd) {
          cd = d;
          c = o;
        }
      }
      if (c && !(k?.shot && c.team === k.team)) {
        const e = { o: c, d: cd, prep: true };
        if (ot === 0) a0 = e;
        else a1 = e;
      }
    }
    let w = (a0 ?? a1)!;
    if (a0 && a1) {
      // Both sides get there together: a duel for it.
      const air = b.z > 1.2;
      const score = (c: { o: Body; d: number }) => {
        const o = c.o;
        if (this.handsOk(o, b.x, b.y, k)) return 6 + this.e(o, 'goalkeeping') + (this.has(o, 'claims_crosses') ? SPATIAL.tune.trait.claim : 0);
        // In the air the defender facing the ball has the edge; on the ground the nearer man does.
        if (air) return 0.6 * this.e(o, 'heading') + 0.4 * this.e(o, 'strength') - c.d * 1 + (o.team !== this.kick?.team ? SPATIAL.ball.defAir : 0) + (this.has(o, 'attacks_headers') ? SPATIAL.tune.trait.air : 0);
        const base = air ? 0.6 * this.e(o, 'heading') + 0.4 * this.e(o, 'strength') : 0.35 * this.e(o, 'acceleration') + 0.35 * this.e(o, 'strength') + 0.3 * this.e(o, o.team === this.poss ? 'firstTouch' : 'tackling');
        return base - c.d * 3 + (this.has(o, 'plays_rough') ? SPATIAL.tune.trait.rough : 0);
      };
      const pA = sig((score(a0) - score(a1)) * 0.25);
      w = this.rng.chance(pA) ? a0 : a1;
      const l = w === a0 ? a1 : a0;
      l.o.nt = now + 0.5;
      this.counters.get(w.o.id)!.tackles += 0; // a won 50-50 is not a tackle
    }
    return this.touchBall(w.o, w.prep, now);
  }

  private touchBall(o: Body, prep: boolean, now: number): boolean {
    const b = this.bst;
    const k = this.kick;
    // Offside: he was beyond the line when it was played, and he is first to it.
    if (k && k.offside.includes(o) && !k.oppTouched) {
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: o.team, kind: 'offside', players: [o.id], importance: 0, pos: this.evPos(o.x, o.y), t: this.t });
      this.setRestart('freekick', o.team === 0 ? 1 : 0, o.x, o.y);
      return true;
    }
    const opp = !!k && o.team !== k.team;
    if (opp && k) k.oppTouched = true;
    const hands = this.handsOk(o, b.x, b.y, k);
    if (hands) {
      this.keeperHands(o, now);
      return this.bs !== 'free';
    }
    if (k?.shot) {
      // A defender gets something on it: blocked if it stops there or goes
      // elsewhere, still a goal if it goes in off him.
      if (o.team !== k.team) {
        k.shot.blocker = o;
      } else this.resolveShot('off_target');
    }
    this.lastTouch = o;
    this.lastOf[o.team] = o;
    if (b.z > 1.7 && k?.shot) this.resolveShot('blocked', o);
    if (b.z > 1.7) return this.header(o, now);
    // Bringing it under control.
    const v = speedOf(b);
    const rel = Math.hypot(b.vx - o.vx, b.vy - o.vy, b.vz);
    const D = (b.z > 0.6 ? (0.8 * v) / 12 + 0.5 : (0.7 * v + 0.3 * rel) / 16) + this.pressure01(o) * 0.4 * this.calm(o) + (prep ? 0 : 0.8) + (opp && k?.shot ? 0.8 : 0);
    const pc = sig(3 * (this.touchSkill(o) - D) + SPATIAL.ball.control);
    if (this.rng.chance(pc)) {
      if (k?.shot) this.resolveShot('blocked', o);
      if (k?.pass) {
        if (o.team === k.team && !k.oppTouched) {
          this.counters.get(k.from.id)!.passesDone++;
          if (this.lastPass && this.lastPass.from === k.from) this.lastPass.to = o;
        } else if (o.team !== k.team) {
          this.counters.get(o.id)!.interceptions++;
          const ax = fx(k.team, o.x);
          const imp = ax > 70 ? 1 : this.rng.chance(0.06) ? 1 : 0;
          this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: o.team, kind: 'interception', players: ax > 60 ? [o.id, k.from.id] : [o.id], importance: imp, pos: this.evPos(o.x, o.y), t: this.t });
        }
      }
      o.x = clamp(b.x - (o.team === 0 ? 0.3 : -0.3), -1, W + 1);
      o.y = b.y;
      this.gain(o);
      return true;
    }
    // It comes off him: slowed, and in a new direction.
    const keep = 0.25 + this.rng.next() * 0.35;
    const a = Math.atan2(b.vy, b.vx) + (this.rng.next() - 0.5) * 2.4;
    const sp = hyp(b.vx, b.vy) * keep + 1 + this.rng.next() * 2;
    b.vx = Math.cos(a) * sp;
    b.vy = Math.sin(a) * sp;
    b.vz = this.rng.next() * 2.5;
    b.g = BALL.g;
    if (b.w) b.w = 0;
    o.nt = now + 0.5;
    this.kick = { kind: 'pass', from: o, team: k?.shot ? k.team : o.team, t0: this.t, to: null, pass: false, offside: [], shot: k?.shot ?? null, log: k?.shot ? k.log : null, corner: false, oppTouched: false };
    this.planKeeperAfterTouch();
    return false;
  }

  /** A header: at goal in the box, away in his own half, or on to a team-mate. */
  private header(o: Body, now: number): boolean {
    const t = o.team;
    const k = this.kick;
    const ax = fx(t, this.bst.x);
    const ay = fy(t, this.bst.y);
    this.ball.x = this.bst.x;
    this.ball.y = this.bst.y;
    this.ball.z = this.bst.z;
    if (inBox(ax, ay) && ax > W - 14 && k && k.team === t) {
      this.owner = o;
      this.poss = t;
      this.shootPhys(o, { header: true, corner: k.corner });
      return false;
    }
    if (ax < 45) {
      this.clearPhys(o, this.bst.x, this.bst.y, 'header');
      return false;
    }
    // Knocked down or flicked on toward a team-mate ahead.
    const mates = this.teamBodies(t).filter((m) => m !== o && !this.isGk(m) && hyp(m.x - o.x, m.y - o.y) < 18 && fx(t, m.x) > ax - 6);
    const m = mates.length ? this.rng.weighted(mates, (m) => 1 / (1 + hyp(m.x - o.x, m.y - o.y))) : null;
    const tx = m ? m.x : fx(t, ax + 12);
    const ty = m ? m.y : this.bst.y;
    const dist = Math.max(3, hyp(tx - this.bst.x, ty - this.bst.y));
    const err = this.strikeError(o, this.e(o, 'heading'), true, 1.8);
    const yaw = Math.atan2(ty - this.bst.y, tx - this.bst.x) + err.yaw;
    const td = dist / 12 + 0.3;
    const l = loftFor(dist, td, 0.3);
    this.poss = t;
    this.strikeBall({ kind: 'pass', from: o, team: t, t0: this.t, to: m, pass: !!m, offside: [], shot: null, log: null, corner: false, oppTouched: false }, Math.cos(yaw) * l.vh, Math.sin(yaw) * l.vh, l.vz - (this.bst.z - 0.3) / td);
    void now;
    return false;
  }

  /** Where and when this player can first get to the ball on its path. */
  /** Stops looking past `limit` (a time nobody cares about any more); the answer is then at least `limit`. */
  private readonly icache = new WeakMap<Body, { t: number; poss: number | null; top: number; acc: number; read: number; zFeet: number }>();

  private interceptOf(b: Body, path: PathPoint[], k: Kick | null, limit = Infinity): Chase {
    // What he brings to the chase changes only between moments: work it out once a moment.
    let ic = this.icache.get(b);
    if (!ic || ic.t !== this.t || ic.poss !== this.poss) {
      ic = { t: this.t, poss: this.poss, top: this.topSpeed(b), acc: 3.2 + 0.12 * raw(b.player, 'acceleration'), read: SPATIAL.ball.read - 0.012 * (this.e(b, 'anticipation') - 10) - (this.has(b, 'reads_passes') ? SPATIAL.tune.trait.read : 0), zFeet: this.reachZ(b, false) };
      this.icache.set(b, ic);
    }
    const { top, acc, zFeet } = ic;
    // The man it is meant for knows it is coming; anyone else has to read it first.
    let react = k?.to === b ? 0.1 : ic.read;
    // Defenders in their own box are waiting for the cross: they read it early.
    if (k && k.team !== b.team && fx(b.team, b.x) < 22) react *= SPATIAL.ball.boxRead;
    // Reading it takes that long from when it was struck, not again every moment.
    if (k) react = Math.max(0.05, react - (this.t - k.t0));
    if (b.turn > this.t) react += b.turn - this.t;
    if (b.stumble > this.t) react += b.stumble - this.t;
    if (b.nt > this.t) react = Math.max(react, b.nt - this.t);
    // Too far from anywhere the ball goes to matter before `limit`: skip the walk along it.
    if (limit !== Infinity && path.length) {
      const bb = boxOf(path);
      const gx = Math.max(0, bb[0] - b.x, b.x - bb[2]);
      const gy = Math.max(0, bb[1] - b.y, b.y - bb[3]);
      if (react + Math.max(0, hyp(gx, gy) - 0.8) / top >= limit) return { b, t: limit, x: b.x, y: b.y, slack: 0 };
    }
    const sp = hyp(b.vx, b.vy);
    // A team-mate it was played to wants it at his feet or chest, not his head:
    // look for that first, and go up for it only if he can't get under it.
    const own = !!k && k.team === b.team && k.pass && k.kind !== 'cross';
    const gk = this.isGk(b) && !(k && k.pass && k.team === b.team);
    // Whoever goes for it stretches for it, as touches() lets him.
    const reach = this.br && k && (k.to === b || k.team !== b.team) ? 0.8 + SPATIAL.ball.prepReach : 0.8;
    for (const pass of own ? [1.6, 0] : [0]) {
    for (const p of path) {
      if (p.t >= limit) { if (pass) break; return { b, t: limit, x: p.x, y: p.y, slack: 0 }; }
      if (p.x < 0 || p.x > W || p.y < 0 || p.y > H) break;
      if (pass && p.z > pass) continue;
      if (p.z > zFeet && !(gk && p.z <= 2.75 && fx(b.team, p.x) <= 16.5 && Math.abs(p.y - H / 2) <= 20.16)) continue;
      // While he reads it he carries on the way he was going, and a ball that runs into him needs no reading at all.
      const drift = this.br ? Math.min(react, p.t) : 0;
      const dx = p.x - (b.x + b.vx * drift);
      const dy = p.y - (b.y + b.vy * drift);
      // Clearly out of his reach by then: most points on the way are.
      const far = Math.max(0.8, reach + (p.t - react) * top) + 0.01;
      if (dx * dx + dy * dy > far * far) continue;
      const d = hyp(dx, dy);
      if (this.br && d <= 0.8 && p.z <= zFeet) return { b, t: p.t, x: p.x, y: p.y, slack: 0 };
      const tr0 = react + Math.max(0, d - reach) / top;
      if (tr0 > p.t) continue;
      // Turning costs a moment when he is running another way.
      const cos = sp > 0.5 && d > 0.1 ? (dx * b.vx + dy * b.vy) / (d * sp) : 1;
      // Getting up to speed from what he is doing now costs time too.
      const along = Math.max(0, sp * cos);
      const tr = tr0 + ((top - Math.min(top, along)) ** 2) / (2 * acc * top) * Math.min(1, d / 6) + 0.25 * (sp / top) * (1 - cos);
      if (tr <= p.t) return { b, t: p.t, x: p.x, y: p.y, slack: p.t - tr };
    }
    }
    const last = path.length ? path[path.length - 1] : { t: 0, x: this.bst.x, y: this.bst.y };
    const lx = clamp(last.x, 0.5, W - 0.5);
    const ly = clamp(last.y, 0.5, H - 0.5);
    const d = hyp(lx - b.x, ly - b.y);
    return { b, t: Math.max(last.t, react + Math.max(0, d - 0.8) / top), x: lx, y: ly, slack: 0 };
  }

  /** Each side sends the man who gets there first (the one it was meant for, if he is close). */
  private assignChasers() {
    const k = this.kick;
    this.path = predict(this.bst, 4, 0.1);
    for (const t of [0, 1] as const) {
      let best: Chase | null = null;
      let meant: Chase | null = null;
      let gk: Body | null = null;
      for (const b of this.teamBodies(t)) {
        if (k && k.team === t && k.offside.includes(b) && k.to !== b) continue;
        if (this.b5 && this.isGk(b) && k?.to !== b) {
          gk = b;
          continue;
        }
        const c = this.interceptOf(b, this.path, k, best ? best.t + (k?.to === b ? 0.6 : 0) : Infinity);
        if (!best || c.t < best.t) best = c;
        if (k?.to === b) meant = c;
      }
      if (gk && this.keeperGoes(gk, k, best)) best = this.interceptOf(gk, this.path, k);
      if (meant && best && meant.t < best.t + 0.6) best = meant;
      this.chase[t] = best;
    }
    if (this.br && k?.pass && k.to && k.kind !== 'cross' && this.chase[k.team]?.b === k.to) this.letItCome(k.team, this.path);
  }

  /** Whether a loose ball is the keeper's: first to it in front of his goal, or alone to it with nobody of theirs near, or it would be theirs. */
  private keeperGoes(gk: Body, k: Kick | null, mate: Chase | null): boolean {
    const K = SPATIAL.brain.keeper;
    const me = this.interceptOf(gk, this.path, k, mate ? mate.t + 0.01 : Infinity);
    if (mate && me.t >= mate.t) return false;
    const x = fx(gk.team, me.x);
    if (x <= K.area[0] && Math.abs(me.y - H / 2) <= K.area[1]) return true;
    const sweeper = this.has(gk, 'sweeps');
    if (x > K.sweep + (sweeper ? SPATIAL.tune.trait.sweep : 0) || (mate && mate.t < me.t + K.mate)) return false;
    let them = Infinity;
    for (const o of this.teamBodies(gk.team === 0 ? 1 : 0)) them = Math.min(them, this.interceptOf(o, this.path, k, Math.min(them, me.t + K.ahead + 0.01)).t);
    return them > me.t + (sweeper ? SPATIAL.tune.trait.sweepAhead : K.ahead);
  }

  /** With nobody near enough to nick it, the man it is for doesn't run back to meet it: he lets it come and takes it as far forward as is safe. */
  private letItCome(t: 0 | 1, path: PathPoint[]) {
    const c = this.chase[t]!;
    const them = this.chase[t === 0 ? 1 : 0];
    const safe = Math.min((them?.t ?? Infinity) - SPATIAL.brain.letRun.margin, c.t + SPATIAL.brain.letRun.wait);
    const b = c.b;
    const top = this.topSpeed(b);
    const score = (x: number, y: number) => fx(t, x) - 0.5 * hyp(x - b.x, y - b.y);
    let bestS = score(c.x, c.y) + 0.5;
    for (const p of path) {
      if (p.t <= c.t) continue;
      if (p.t > safe || p.x < 1 || p.x > W - 1 || p.y < 1 || p.y > H - 1) break;
      if (p.z > 1.2 || p.t < 0.2 + hyp(p.x - b.x, p.y - b.y) / (top * 0.8)) continue;
      const s = score(p.x, p.y);
      if (s > bestS) {
        bestS = s;
        this.chase[t] = { b, t: p.t, x: p.x, y: p.y, slack: p.t - hyp(p.x - b.x, p.y - b.y) / top };
      }
    }
  }
}
