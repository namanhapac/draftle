// Core data types for the DRAFTLE match engine prototype.
import type { Trait } from './traits.ts';

export type Line = 'GK' | 'DEF' | 'MID' | 'ATT';
export type Lane = 'L' | 'C' | 'R';
export type Role = 'GK' | 'LB' | 'CB' | 'RB' | 'DM' | 'CM' | 'AM' | 'LW' | 'RW' | 'ST';
export type Competition = 'league' | 'europe' | 'international';
export type Mentality = 'defensive' | 'balanced' | 'attacking';

/** The six attribute groups, each on a 1 to 20 scale. */
export interface Attributes {
  attacking: number; // finishing, shot quality, movement in the box
  creativity: number; // passing, chance creation, vision
  defending: number; // tackling, positioning, interceptions
  physical: number; // pace, strength, stamina
  mental: number; // composure, decisions, work rate
  goalkeeping: number; // shot stopping, handling (only meaningful for GKs)
}

/** A spell at a club or national team, used to build chemistry links. */
export interface Spell {
  team: string; // club or national team name
  from: number; // first season year, e.g. 2019
  to: number; // last season year (inclusive)
}

/**
 * How a player rates in each competition type, as a difference from his
 * overall level (e.g. +0.4 means a bit better than usual), plus how many
 * matches that is based on. Small samples are shrunk toward zero.
 */
export interface CompetitionSplit {
  delta: number;
  matches: number;
}

export interface Player {
  id: string;
  number?: number; // kit number
  name: string;
  shortName: string; // used in commentary, e.g. "Pedri"
  nation: string;
  roles: Role[]; // first one is his natural role
  attrs: Attributes;
  form: number; // -3..+3 from recent real matches
  /** His good foot, and how good the other one is (1 = for standing on, 5 = as good). Missing in sheets from before spatial-0.19. */
  foot?: 'L' | 'R';
  weakFoot?: number;
  traits?: Trait[];
  splits?: Partial<Record<Competition, CompetitionSplit>>;
  spells: Spell[];
  /** Optional hand-set pair bonuses/penalties, e.g. a famous partnership. */
  manualLinks?: Record<string, number>;
}

export type Level3<A extends string, B extends string, C extends string> = A | B | C;

/** Team instructions. All default to the middle option. */
export interface Tactics {
  mentality: Mentality;
  pressing: Level3<'low', 'mid', 'high'>;
  tempo: Level3<'slow', 'normal', 'fast'>;
  width: Level3<'narrow', 'normal', 'wide'>;
  line: Level3<'deep', 'normal', 'high'>;
}

/** One touch of the ball, for the pitch viewer. x, y are absolute pitch coords 0..100 (team 0 attacks towards x = 100). */
export interface Touch {
  id: string | null; // null = the ball on its own (e.g. into the net or out of play)
  x: number;
  y: number;
  action: 'pass' | 'carry' | 'cross' | 'through' | 'shot' | 'tackle' | 'intercept' | 'foul' | 'corner' | 'save' | 'block' | 'goal' | 'wide' | 'offside' | 'header' | 'kickoff';
}

/** One possession: what happened on the ball, and which ledger events it produced. */
export interface Possession {
  team: 0 | 1;
  dt: number; // match minutes it took
  touches: Touch[];
  firstEvent: number; // index into events
  lastEvent: number; // exclusive
  highlight: boolean;
}

export interface Slot {
  role: Role;
  line: Line;
  lane: Lane;
  depth?: number; // metres ahead of the back line; overrides the role default
}

/** Set-piece takers by player id. Left and right corners are as the attacking side sees them. */
export interface SetPieceTakers {
  penalties?: string;
  freeKicks?: string; // the final third; deeper ones are taken by the nearest man
  cornersLeft?: string;
  cornersRight?: string;
  /** Where corners go (spatial-0.19). Missing: mixed up, to suit the players in the box. */
  cornerPlan?: CornerPlan;
}
/** The set pieces a man can be named for. */
export type TakerKind = Exclude<keyof SetPieceTakers, 'cornerPlan'>;
export type CornerPlan = 'near' | 'far' | 'short';

export interface TeamSheet {
  name: string;
  short: string; // 3-letter code
  players: Player[]; // whole squad
  formation: string; // e.g. "4-3-3"
  startingXI: string[]; // player ids, same order as formation slots
  xiRoles?: string[]; // player role keys (see duties.ts), same order as startingXI
  bench: string[]; // player ids
  mentality: Mentality;
  tactics?: Partial<Tactics>;
  /** Who the manager put on set pieces; anyone missing, or off the pitch, is picked by the engine. */
  takers?: SetPieceTakers;
  setPieceTaker?: string; // player id
  penaltyTaker?: string; // player id
  philosophy?: Philosophy; // the manager's attitude; absent = neutral
  /** A person manages this club: the engine never makes a substitution for them. */
  managed?: boolean;
  /** Energy at kick-off for players who haven't recovered from earlier matches (see season.ts); absent = fresh. */
  condition?: Record<string, number>;
  /** How well the team knows each formation (see season.ts); absent = every shape is known. */
  familiarity?: { base: number; shapes: Record<string, number> };
}

/** Manager philosophy: attitude and energy, small nudges to how a team plays. */
export type Philosophy = 'fiery' | 'cool' | 'motivator' | 'showman' | 'oldschool' | 'gambler';

export interface MatchOptions {
  seed: number;
  competition?: Competition; // which split applies
  bigGame?: boolean; // a final or knockout: splits apply even in league mode
  homeAdvantage?: boolean; // home team = first team
  autoSubs?: boolean; // Quick mode
  pauseAt?: number[]; // minutes where the engine stops (e.g. [45])
  /** How players line up for penalties and free kicks: 1 = before spatial-0.12 (old replays), 2 = real setups (default). */
  setPieces?: 1 | 2;
  /** Tactic trade-offs (spatial-0.13): 1 = before, for replaying older matches; 2 = default. */
  tactics?: 1 | 2;
  /** The ball (spatial-0.14): 1 = outcomes drawn at the kick, for older matches; 2 = physical ball (default). */
  ball?: 1 | 2;
  /** Off the ball (spatial-0.15): 1 = shape formulas, for older matches; 2 = every player decides (needs ball 2); 3 = and tactics decide how much a side wants the ball (spatial-0.16); 4 = and so does its players' skill on the ball (spatial-0.17); 5 = and players settle on the ball, a deep side guards its box and keepers stay home (spatial-0.18); 6 = and players have a good foot and traits, the referee plays advantage and bots react to the score (spatial-0.19); 7 = and good finishers stand out more, and misses are less wild (spatial-0.23, default). */
  brain?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** Ending a half (spatial-0.20): 1 = on the minute unless a penalty, corner or shot is on, for older matches; 2 = an attacking free kick is taken first too, and the attack from any set piece is played out (default). */
  whistle?: 1 | 2;
  /** Taking a free kick, throw-in or goal kick (spatial-0.21): 1 = the taker could set off with the ball, for older matches; 2 = he has to pass, cross, shoot or clear it (default). */
  restarts?: 1 | 2;
  /** A hurt player in a person's club (spatial-0.22): 1 = swapped by the engine, for older matches; 2 = his place stays empty until the manager fills it, and nobody comes off for them on any other ground (default). */
  injuries?: 1 | 2;
}

export type EventKind =
  | 'kickoff'
  | 'halftime'
  | 'fulltime'
  | 'possession' // a quiet spell, for the text feed
  | 'interception'
  | 'tackle'
  | 'foul'
  | 'yellow'
  | 'red'
  | 'offside'
  | 'corner'
  | 'shot'
  | 'goal'
  | 'penalty'
  | 'injury'
  | 'sub'
  | 'dribble';

export type ShotOutcome = 'goal' | 'saved' | 'off_target' | 'blocked';
export type ChanceType = 'open_play' | 'through_ball' | 'cutback' | 'cross' | 'dribble' | 'long_shot' | 'corner' | 'free_kick' | 'penalty';

export interface MatchEvent {
  minute: number; // 1..90 (+ stoppage shown as 45/90 + extra)
  extra?: number; // stoppage-time minutes, e.g. 90+3
  team: 0 | 1;
  kind: EventKind;
  players: string[]; // ids, main actor first
  /** 0 = filler, 1 = minor, 2 = notable, 3 = highlight (viewer slows down). */
  importance: 0 | 1 | 2 | 3;
  /** Rough pitch position 0..100 (x = towards opponent goal, y = left to right) for the viewer. */
  pos?: { x: number; y: number };
  shot?: { xg: number; outcome: ShotOutcome; chance: ChanceType; assist?: string; onTarget: boolean };
  injuryGames?: number;
  /** An injury the manager can bring someone on for: the match is held while they choose. */
  choice?: boolean;
  /** A foul the referee let go because the attack was still on: no free kick. */
  advantage?: boolean;
  subOut?: string;
  text?: string; // commentary filled in later
  t?: number; // spatial engine: elapsed seconds when it happened
  tEnd?: number; // spatial engine: when the outcome is visible (e.g. shot reaches goal)
}

export interface PlayerMatchState {
  id: string;
  team: 0 | 1;
  slot: Slot | null; // null when not on the pitch
  duty?: string; // player role key (duties.ts); absent = standard role
  energy: number; // 100 at kick-off
  yellow: number;
  sentOff: boolean;
  injured: boolean;
  minutesOn: number; // minute he came on (0 for starters)
  minutesOff: number | null; // minute he went off
  appeared: boolean;
  talk?: number; // confidence from the half-time team talk (fades like the team's)
}
