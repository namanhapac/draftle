// DRAFTLE match engine prototype.
//
// A match is a chain of possessions. Each possession goes through up to three
// contested steps (build-up, progression, chance creation) and may end in a
// shot. Every step is a weighted random draw based on the players involved.
// Everything that happens is written to an event ledger; stats and
// commentary are derived from that ledger only.

import type {
  ChanceType,
  Competition,
  Line,
  MatchEvent,
  MatchOptions,
  Mentality,
  Player,
  PlayerMatchState,
  Possession,
  ShotOutcome,
  Slot,
  Tactics,
  TeamSheet,
  Touch,
} from './types.ts';
import { Rng } from './rng.ts';
import { FORMATIONS, roleFit, slotXY } from './formations.ts';
import { chemistryMultiplier, teamLinks, type LinkInfo } from './chemistry.ts';

/** All tunable numbers live here so calibration can adjust them in one place. */
export const TUNING = {
  minutesPerPossession: [0.55, 1.25] as [number, number], // ~100 possessions per match
  homeBoost: 1.03,
  // Step success: base + slope * (attacker unit - defender unit), clamped.
  build: { base: 0.8, slope: 0.045, min: 0.55, max: 0.95 },
  progress: { base: 0.54, slope: 0.05, min: 0.25, max: 0.8 },
  create: { base: 0.5, slope: 0.03, min: 0.18, max: 0.65 },
  mentality: {
    defensive: { attack: 0.92, defend: 1.05, press: 0.94, fatigue: 0.95 },
    balanced: { attack: 1.0, defend: 1.0, press: 1.0, fatigue: 1.0 },
    attacking: { attack: 1.07, defend: 0.95, press: 1.05, fatigue: 1.08 },
  },
  tactics: {
    pressing: { low: { press: 0.94, fatigue: 0.93 }, mid: { press: 1, fatigue: 1 }, high: { press: 1.06, fatigue: 1.1 } },
    tempo: { slow: { time: 1.15, step: 0.02 }, normal: { time: 1, step: 0 }, fast: { time: 0.87, step: -0.02 } },
    width: {
      narrow: { through_ball: 1.3, cutback: 1, cross: 0.6, dribble: 1.2, long_shot: 1.1 },
      normal: { through_ball: 1, cutback: 1, cross: 1, dribble: 1, long_shot: 1 },
      wide: { through_ball: 0.85, cutback: 1.25, cross: 1.5, dribble: 0.9, long_shot: 0.9 },
    } as Record<string, Record<string, number>>,
    // How the DEFENDING team's line height changes what the attackers get.
    line: {
      deep: { through_ball: 0.7, long_shot: 1.4, press: 0.95, throughXg: 0.95 },
      normal: { through_ball: 1, long_shot: 1, press: 1, throughXg: 1 },
      high: { through_ball: 1.45, long_shot: 0.85, press: 1.04, throughXg: 1.1 },
    } as Record<string, Record<string, number>>,
  },
  foulPerPossession: 0.2,
  yellowPerFoul: 0.16,
  straightRedPerFoul: 0.0015,
  penaltyPerDangerousChance: 0.03,
  directFreeKickShare: 0.18, // of fouls in the final third
  cornerOnFailedChance: 0.26,
  offsideOnFailedChance: 0.13,
  cornerShotChance: 0.3,
  cornerAfterSave: 0.32,
  cornerAfterBlock: 0.4,
  chanceMix: { through_ball: 0.18, cutback: 0.17, cross: 0.3, dribble: 0.17, long_shot: 0.18 } as Record<string, number>,
  baseXg: { through_ball: 0.22, cutback: 0.17, cross: 0.078, dribble: 0.11, long_shot: 0.032, corner: 0.065, free_kick: 0.06, penalty: 0.78 } as Record<ChanceType, number>,
  blockShare: { through_ball: 0.18, cutback: 0.28, cross: 0.12, dribble: 0.25, long_shot: 0.38, corner: 0.2, free_kick: 0.3, penalty: 0 } as Record<ChanceType, number>,
  // Of unblocked non-goal shots, the share that the keeper saves (rest go wide or over).
  saveShare: { through_ball: 0.44, cutback: 0.36, cross: 0.3, dribble: 0.38, long_shot: 0.32, corner: 0.3, free_kick: 0.36, penalty: 0.75 } as Record<ChanceType, number>,
  finishSlope: 0.045, // per attribute point above 12
  keeperSlope: 0.035,
  injuryPerPossession: 0.0024,
  maxSubs: 5,
  redCardPenalty: 0.07, // team strength loss per missing player
  chemistryInfluence: 1, // 0 disables chemistry
  formPerPoint: 0.012,
  splitShrinkMatches: 15,
  splitPerRatingPoint: 0.1,
};

type Unit = 'build' | 'press' | 'midControl' | 'midDefend' | 'create' | 'defence';

interface OnPitch {
  player: Player;
  slot: Slot;
  st: PlayerMatchState;
}

export interface Counters {
  keyPasses: number;
  tackles: number;
  interceptions: number;
  fouls: number;
  shots: number;
  onTarget: number;
  saves: number;
  errors: number;
}

export class Match {
  readonly teams: [TeamSheet, TeamSheet];
  readonly opts: MatchOptions;
  readonly events: MatchEvent[] = [];
  readonly score: [number, number] = [0, 0];
  readonly states = new Map<string, PlayerMatchState>();
  readonly counters = new Map<string, Counters>();
  readonly byId = new Map<string, Player>();
  readonly possessions: Possession[] = [];
  private cur: Possession | null = null;
  private tactics: [Tactics, Tactics];
  links: [LinkInfo[], LinkInfo[]] = [[], []];
  private chem: [number, number] = [1, 1];
  private rng: Rng;
  private formation: [string, string];
  private minute = 0;
  private half: 1 | 2 = 1;
  private stoppage: [number, number];
  private ball: 0 | 1 = 0;
  private subsUsed: [number, number] = [0, 0];
  private injuriesThisMatch: [number, number] = [0, 0];
  private mentality: [Mentality, Mentality];
  private finished = false;
  private nextFiller = 6;
  private possessionTicks: [number, number] = [0, 0];

  constructor(home: TeamSheet, away: TeamSheet, opts: MatchOptions) {
    this.teams = [home, away];
    this.opts = { homeAdvantage: true, autoSubs: true, ...opts };
    this.rng = new Rng(opts.seed);
    this.stoppage = [this.rng.int(1, 4), this.rng.int(2, 6)];
    this.mentality = [home.mentality, away.mentality];
    const tac = (t: TeamSheet): Tactics => ({ pressing: 'mid', tempo: 'normal', width: 'normal', line: 'normal', ...t.tactics, mentality: t.mentality });
    this.tactics = [tac(home), tac(away)];
    for (const t of [0, 1] as const) {
      const sheet = this.teams[t];
      const slots = FORMATIONS[sheet.formation];
      if (!slots) throw new Error(`Unknown formation ${sheet.formation}`);
      if (sheet.startingXI.length !== 11) throw new Error(`${sheet.name}: starting XI must have 11 players`);
      for (const p of sheet.players) {
        if (this.byId.has(p.id)) throw new Error(`Player id ${p.id} is in both squads (each player can only belong to one team)`);
        this.byId.set(p.id, p);
      }
      sheet.startingXI.forEach((id, i) => this.addState(id, t, slots[i], 0));
      for (const id of sheet.bench) this.addState(id, t, null, 0);
    }
    this.formation = [home.formation, away.formation];
    this.refreshChemistry();
    this.push({ minute: 0, team: 0, kind: 'kickoff', players: [], importance: 2 });
  }

  // ---------- public API ----------

  /** Simulate until the given match minute (or the end). Returns true when the match is over. */
  runUntil(untilMinute = Infinity): boolean {
    while (!this.finished && this.minute < untilMinute) this.step();
    return this.finished;
  }

  run(): this {
    this.runUntil();
    return this;
  }

  mentalityOf(team: 0 | 1): Mentality {
    return this.mentality[team];
  }

  setMentality(team: 0 | 1, m: Mentality) {
    this.mentality[team] = m;
    this.tactics[team].mentality = m;
  }

  tacticsOf(team: 0 | 1): Tactics {
    return { ...this.tactics[team] };
  }

  setTactics(team: 0 | 1, t: Partial<Tactics>) {
    this.tactics[team] = { ...this.tactics[team], ...t };
    if (t.mentality) this.mentality[team] = t.mentality;
  }

  formationOf(team: 0 | 1): string {
    return this.formation[team];
  }

  /**
   * Change formation and/or who plays where (free, not a substitution).
   * ids = players currently on the pitch, in the new formation's slot order.
   */
  setShape(team: 0 | 1, formation: string, ids: string[]): boolean {
    const slots = FORMATIONS[formation];
    if (!slots) return false;
    const on = new Set(this.onPitch(team).map((o) => o.player.id));
    if (ids.some((id) => !on.has(id)) || new Set(ids).size !== ids.length || ids.length !== on.size) return false;
    // With fewer than 11 (red card), drop slots from the front line backwards.
    const use = slots.slice(0, ids.length === 11 ? 11 : ids.length);
    ids.forEach((id, i) => (this.states.get(id)!.slot = use[i]));
    this.formation[team] = formation;
    this.refreshChemistry();
    return true;
  }

  /** The most recent possession (for the viewer). */
  get lastPossession(): Possession | null {
    return this.possessions[this.possessions.length - 1] ?? null;
  }

  /** Simulate exactly one possession. Returns it (null when the match is over). */
  stepOne(): Possession | null {
    if (this.finished) return null;
    this.step();
    return this.lastPossession;
  }

  /** Manual substitution. Returns false if it is not allowed. */
  substitute(team: 0 | 1, outId: string, inId: string): boolean {
    const out = this.states.get(outId);
    const inn = this.states.get(inId);
    if (!out || !inn || out.team !== team || inn.team !== team) return false;
    if (!out.slot || inn.slot || inn.appeared || inn.sentOff || this.subsUsed[team] >= TUNING.maxSubs) return false;
    inn.slot = out.slot;
    inn.appeared = true;
    inn.minutesOn = Math.floor(this.minute);
    out.slot = null;
    out.minutesOff = Math.floor(this.minute);
    this.subsUsed[team]++;
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team, kind: 'sub', players: [inId], subOut: outId, importance: 1 });
    this.refreshChemistry();
    return true;
  }

  /** Score after a given event (for commentary). */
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
  /** Players a team has on the pitch right after an event (11 minus red cards so far). */
  onPitchAt(e: MatchEvent): number {
    let reds = 0;
    for (const x of this.events) {
      if (x.kind === 'red' && x.team === e.team) reds++;
      if (x === e) break;
    }
    return 11 - reds;
  }

  get isFinished() {
    return this.finished;
  }

  get currentMinute() {
    return this.minute;
  }

  // ---------- setup helpers ----------

  private addState(id: string, team: 0 | 1, slot: Slot | null, minuteOn: number) {
    if (!this.byId.has(id)) throw new Error(`Unknown player id ${id}`);
    this.states.set(id, {
      id,
      team,
      slot,
      energy: 100,
      yellow: 0,
      sentOff: false,
      injured: false,
      minutesOn: minuteOn,
      minutesOff: null,
      appeared: slot !== null,
    });
    this.counters.set(id, { keyPasses: 0, tackles: 0, interceptions: 0, fouls: 0, shots: 0, onTarget: 0, saves: 0, errors: 0 });
  }

  private refreshChemistry() {
    for (const t of [0, 1] as const) {
      const on = this.onPitch(t).map((o) => ({ player: o.player, slot: o.slot }));
      this.links[t] = teamLinks(on);
      const m = chemistryMultiplier(this.links[t]);
      this.chem[t] = 1 + (m - 1) * TUNING.chemistryInfluence;
    }
  }

  onPitch(team: 0 | 1): OnPitch[] {
    const out: OnPitch[] = [];
    for (const st of this.states.values()) {
      if (st.team === team && st.slot) out.push({ player: this.byId.get(st.id)!, slot: st.slot, st });
    }
    return out;
  }

  // ---------- strength model ----------

  private splitMod(p: Player): number {
    const comp: Competition = this.opts.competition ?? 'league';
    if (comp === 'league' && !this.opts.bigGame) return 1;
    const key: Competition = comp === 'league' ? 'europe' : comp; // big league games use the Europe split
    const s = p.splits?.[key];
    if (!s) return 1;
    const shrunk = (s.delta * s.matches) / (s.matches + TUNING.splitShrinkMatches);
    return 1 + TUNING.splitPerRatingPoint * shrunk;
  }

  /** Effective attribute value for a player in his current slot. */
  eff(o: OnPitch, attr: keyof Player['attrs']): number {
    const p = o.player;
    const fit = roleFit(p.roles, o.slot.role);
    const form = 1 + TUNING.formPerPoint * p.form;
    const energy = 0.88 + 0.12 * (o.st.energy / 100);
    return p.attrs[attr] * fit * form * energy * this.splitMod(p);
  }

  private teamFactor(t: 0 | 1): number {
    const missing = 11 - this.onPitch(t).length;
    const home = t === 0 && this.opts.homeAdvantage ? TUNING.homeBoost : 1;
    return this.chem[t] * home * (1 - TUNING.redCardPenalty * missing);
  }

  private unit(t: 0 | 1, u: Unit): number {
    const on = this.onPitch(t);
    const pick = (lines: Line[]) => on.filter((o) => lines.includes(o.slot.line));
    const avg = (list: OnPitch[], f: (o: OnPitch) => number) => (list.length ? list.reduce((s, o) => s + f(o), 0) / list.length : 6);
    const m = TUNING.mentality[this.mentality[t]];
    let v: number;
    switch (u) {
      case 'build':
        v = avg(pick(['GK', 'DEF', 'MID']), (o) => 0.6 * this.eff(o, 'creativity') + 0.4 * this.eff(o, 'mental'));
        break;
      case 'press':
        v = avg(pick(['MID', 'ATT']), (o) => 0.45 * this.eff(o, 'physical') + 0.3 * this.eff(o, 'defending') + 0.25 * this.eff(o, 'mental')) * m.press * TUNING.tactics.pressing[this.tactics[t].pressing].press * TUNING.tactics.line[this.tactics[t].line].press;
        break;
      case 'midControl':
        v = avg(pick(['MID']), (o) => 0.5 * this.eff(o, 'creativity') + 0.3 * this.eff(o, 'mental') + 0.2 * this.eff(o, 'physical'));
        break;
      case 'midDefend':
        v = avg(pick(['MID']), (o) => 0.55 * this.eff(o, 'defending') + 0.25 * this.eff(o, 'physical') + 0.2 * this.eff(o, 'mental')) * m.defend;
        break;
      case 'create':
        v = avg(pick(['MID', 'ATT']), (o) => 0.55 * this.eff(o, 'creativity') + 0.45 * this.eff(o, 'attacking')) * m.attack;
        break;
      case 'defence':
        v = avg(pick(['DEF']).concat(pick(['MID']).filter((o) => o.slot.role === 'DM')), (o) => 0.6 * this.eff(o, 'defending') + 0.2 * this.eff(o, 'physical') + 0.2 * this.eff(o, 'mental')) * m.defend;
        break;
    }
    return v * this.teamFactor(t);
  }

  private stepChance(cfg: { base: number; slope: number; min: number; max: number }, att: number, def: number): number {
    return Math.max(cfg.min, Math.min(cfg.max, cfg.base + cfg.slope * (att - def)));
  }

  // ---------- the main loop ----------

  private step() {
    const t = this.ball;
    const d: 0 | 1 = t === 0 ? 1 : 0;
    this.possessionTicks[t]++;
    const tempo = TUNING.tactics.tempo[this.tactics[t].tempo];

    // Fatigue and the clock.
    const [lo, hi] = TUNING.minutesPerPossession;
    const dt = (lo + this.rng.next() * (hi - lo)) * tempo.time;
    const firstEvent = this.events.length;
    this.advanceClock(dt);
    this.cur = { team: t, dt, touches: [], firstEvent, lastEvent: firstEvent, highlight: false };
    if (!this.finished) this.possessionBody(t, d, tempo.step);
    this.cur.lastEvent = this.events.length;
    this.cur.highlight = this.events.slice(firstEvent).some((e) => e.importance >= 3);
    this.possessions.push(this.cur);
    this.cur = null;
  }

  private possessionBody(t: 0 | 1, d: 0 | 1, tempoStep: number) {
    // Random injury (only simulated injuries count).
    this.maybeInjury();

    // A foul can interrupt any possession (about 10 per team per match).
    if (this.rng.chance(TUNING.foulPerPossession)) {
      const area = this.rng.weighted(['own_half', 'middle', 'final_third'] as const, (a) => ({ own_half: 0.35, middle: 0.45, final_third: 0.2 })[a]);
      const x = area === 'final_third' ? 72 : area === 'middle' ? 50 : 30;
      this.buildTouches(t, ['DEF', 'MID'], 15, x - 6, 1, 2);
      return this.foul(d, t, area);
    }

    // Build-up in our own half.
    this.buildTouches(t, ['GK', 'DEF', 'MID'], 8, 38, 1, 3);
    const stage1 = this.stepChance(TUNING.build, this.unit(t, 'build'), this.unit(d, 'press')) + tempoStep;
    if (!this.rng.chance(stage1)) return this.turnover(d, 'MID', 38);

    // Progression through midfield.
    this.buildTouches(t, ['MID', 'DEF', 'ATT'], 40, 64, 1, 3);
    const stage2 = this.stepChance(TUNING.progress, this.unit(t, 'midControl'), this.unit(d, 'midDefend')) + tempoStep;
    if (!this.rng.chance(stage2)) return this.turnover(d, this.rng.chance(0.6) ? 'MID' : 'DEF', 62);

    // Chance creation in the final third.
    const stage3 = this.stepChance(TUNING.create, this.unit(t, 'create'), this.unit(d, 'defence'));
    if (!this.rng.chance(stage3)) {
      const attacker = this.pickPlayer(t, ['ATT', 'MID'], (o) => this.eff(o, 'creativity') + this.eff(o, 'attacking'));
      if (attacker) this.touch(attacker, t, 72 + this.rng.next() * 12, this.laneY(attacker), 'carry');
      if (this.rng.chance(TUNING.cornerOnFailedChance)) return this.corner(t);
      if (this.rng.chance(TUNING.offsideOnFailedChance)) return this.offside(t);
      return this.turnover(d, 'DEF', 80, attacker ?? undefined);
    }

    const chance = this.pickChanceType(t, d);
    if ((chance === 'dribble' || chance === 'through_ball' || chance === 'cutback') && this.rng.chance(TUNING.penaltyPerDangerousChance)) {
      // Fouled in the box.
      const fouler = this.pickPlayer(d, ['DEF', 'MID'], (o) => 1 + (20 - o.player.attrs.defending) / 10);
      const victim = this.pickPlayer(t, ['ATT', 'MID'], (o) => o.player.attrs.attacking);
      if (fouler && victim) {
        this.touch(victim, t, 88, 50 + (this.rng.next() - 0.5) * 20, 'carry');
        this.touch(fouler, t, 89, 50, 'foul');
        this.counters.get(fouler.player.id)!.fouls++;
        this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: d, kind: 'penalty', players: [fouler.player.id, victim.player.id], importance: 3, pos: this.posFor(t, 88, 50) });
        this.cardCheck(fouler, 0.35);
        const taker = this.penaltyTaker(t);
        return this.shot(t, 'penalty', taker, undefined);
      }
    }
    const creator = this.pickCreator(t, chance);
    const shooter = this.pickShooter(t, chance, creator?.player.id);
    if (!shooter) return this.turnover(d, 'DEF', 80);
    if (creator) this.counters.get(creator.player.id)!.keyPasses++;
    this.shot(t, chance, shooter, creator);
  }

  // ---------- touches (for the viewer; they never change the result) ----------

  private laneY(o: OnPitch): number {
    return { L: 18, C: 50, R: 82 }[o.slot.lane] + (this.rng.next() - 0.5) * 18;
  }

  /** Record a touch by a player. x is in the touching team's attacking frame (0 = own goal, 100 = opponent goal). */
  private touch(o: OnPitch | null | undefined, team: 0 | 1, x: number, y: number, action: Touch['action']) {
    if (!this.cur) return;
    const p = this.posFor(team, Math.max(0, Math.min(100, x)), Math.max(2, Math.min(98, y)));
    this.cur.touches.push({ id: o ? o.player.id : null, x: p.x, y: p.y, action });
  }

  private buildTouches(t: 0 | 1, lines: Line[], x0: number, x1: number, min: number, max: number) {
    const n = this.rng.int(min, max);
    let last = '';
    for (let i = 0; i < n; i++) {
      const o = this.pickPlayer(t, lines, (q) => (q.player.id === last ? 0.01 : 1 + this.eff(q, 'creativity') / 10));
      if (!o) return;
      last = o.player.id;
      const x = o.slot.role === 'GK' ? 6 : x0 + ((x1 - x0) * (i + 1)) / n + (this.rng.next() - 0.5) * 6;
      this.touch(o, t, x, o.slot.role === 'GK' ? 50 : this.laneY(o), this.rng.chance(0.25) ? 'carry' : 'pass');
    }
  }

  private pickChanceType(t: 0 | 1, d: 0 | 1): ChanceType {
    const width = TUNING.tactics.width[this.tactics[t].width];
    const line = TUNING.tactics.line[this.tactics[d].line];
    return this.rng.weighted(Object.keys(TUNING.chanceMix), (k) => TUNING.chanceMix[k] * (width[k] ?? 1) * (line[k] ?? 1)) as ChanceType;
  }

  private advanceClock(dt: number) {
    for (const st of this.states.values()) {
      if (!st.slot) continue;
      const p = this.byId.get(st.id)!;
      const m = TUNING.mentality[this.mentality[st.team]];
      const rate = 0.45 * (1.3 - p.attrs.physical / 20) * m.fatigue * TUNING.tactics.pressing[this.tactics[st.team].pressing].fatigue;
      st.energy = Math.max(30, st.energy - rate * dt);
    }
    this.minute += dt;
    if (this.half === 1 && this.minute >= 45 + this.stoppage[0]) {
      this.push({ minute: 45, extra: this.stoppage[0], team: 0, kind: 'halftime', players: [], importance: 2 });
      this.minute = 45;
      this.half = 2;
      // Half-time: a bit of energy back.
      for (const st of this.states.values()) if (st.slot) st.energy = Math.min(100, st.energy + 6);
      this.ball = 1;
    }
    if (this.half === 2 && this.minute >= 90 + this.stoppage[1]) {
      this.push({ minute: 90, extra: this.stoppage[1], team: 0, kind: 'fulltime', players: [], importance: 2 });
      this.finished = true;
      return;
    }
    if (this.opts.autoSubs) this.autoSubs();
    if (this.minute >= this.nextFiller) {
      this.filler();
      this.nextFiller += 7 + this.rng.int(0, 6);
    }
  }

  // ---------- outcomes ----------

  /** The other team wins the ball. xAtt = where, in the attacking team's frame. */
  private turnover(winner: 0 | 1, line: Line, xAtt: number, attacker?: OnPitch) {
    const o = this.pickPlayer(winner, [line, 'MID'], (x) => x.player.attrs.defending + 2);
    const loser: 0 | 1 = winner === 0 ? 1 : 0;
    if (o) {
      const tackle = this.rng.chance(0.45);
      const c = this.counters.get(o.player.id)!;
      if (tackle) c.tackles++;
      else c.interceptions++;
      this.touch(o, loser, xAtt + 2, this.cur?.touches.at(-1)?.y !== undefined ? (loser === 0 ? this.cur!.touches.at(-1)!.y : 100 - this.cur!.touches.at(-1)!.y) : 50, tackle ? 'tackle' : 'intercept');
      // A stopped attack in the final third is a moment worth a line; others only sometimes.
      const importance = attacker ? 1 : this.rng.chance(0.08) ? 1 : 0;
      const players = attacker ? [o.player.id, attacker.player.id] : [o.player.id];
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: winner, kind: tackle ? 'tackle' : 'interception', players, importance, pos: this.posFor(loser, xAtt, 50) });
    }
    this.ball = winner;
  }

  private foul(foulingTeam: 0 | 1, victimTeam: 0 | 1, area: 'own_half' | 'middle' | 'final_third') {
    const lines: Line[] = area === 'final_third' ? ['DEF', 'MID'] : area === 'middle' ? ['MID', 'DEF', 'ATT'] : ['ATT', 'MID'];
    const fouler = this.pickPlayer(foulingTeam, lines, (o) => 1 + o.player.attrs.physical / 10 + (20 - o.player.attrs.mental) / 15);
    const victim = this.pickPlayer(victimTeam, area === 'final_third' ? ['ATT', 'MID'] : ['MID', 'ATT', 'DEF'], (o) => 1 + o.player.attrs.creativity / 10);
    if (!fouler || !victim) {
      this.ball = victimTeam;
      return;
    }
    this.counters.get(fouler.player.id)!.fouls++;
    const x = area === 'final_third' ? 75 : area === 'middle' ? 50 : 30;
    this.touch(victim, victimTeam, x, this.laneY(victim), 'carry');
    this.touch(fouler, victimTeam, x + 1, this.laneY(victim), 'foul');
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: foulingTeam, kind: 'foul', players: [fouler.player.id, victim.player.id], importance: area === 'final_third' ? 1 : 0, pos: this.posFor(victimTeam, x, 50) });
    // Stopping a promising attack is more likely to be booked.
    this.cardCheck(fouler, area === 'middle' ? TUNING.yellowPerFoul * 1.2 : TUNING.yellowPerFoul);
    this.ball = victimTeam;
    if (area === 'final_third' && this.rng.chance(TUNING.directFreeKickShare)) {
      const taker = this.setPieceTaker(victimTeam);
      if (taker) this.shot(victimTeam, 'free_kick', taker, undefined);
    }
  }

  private cardCheck(o: OnPitch, pYellow: number) {
    if (o.st.sentOff) return;
    const t = o.st.team;
    if (this.rng.chance(TUNING.straightRedPerFoul)) return this.sendOff(o, 'straight');
    // Booked players are more careful.
    if (this.rng.chance(o.st.yellow > 0 ? pYellow * 0.45 : pYellow)) {
      o.st.yellow++;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'yellow', players: [o.player.id], importance: o.st.yellow >= 2 ? 3 : 2 });
      if (o.st.yellow >= 2) this.sendOff(o, 'second_yellow');
    }
  }

  private sendOff(o: OnPitch, _why: 'straight' | 'second_yellow') {
    o.st.sentOff = true;
    o.st.slot = null;
    o.st.minutesOff = Math.floor(this.minute);
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: o.st.team, kind: 'red', players: [o.player.id], importance: 3 });
    this.refreshChemistry();
  }

  private corner(t: 0 | 1): void {
    const taker = this.setPieceTaker(t);
    const side = this.rng.chance(0.5) ? 1 : 99;
    this.touch(null, t, 100, side, 'wide');
    this.touch(taker, t, 99.5, side, 'corner');
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'corner', players: taker ? [taker.player.id] : [], importance: 1, pos: this.posFor(t, 99, this.rng.chance(0.5) ? 1 : 99) });
    if (this.rng.chance(TUNING.cornerShotChance)) {
      const shooter = this.pickShooter(t, 'corner', taker?.player.id);
      if (shooter) return this.shot(t, 'corner', shooter, taker);
    }
    const clearer = this.pickPlayer(t === 0 ? 1 : 0, ['DEF'], (o) => o.player.attrs.physical);
    this.touch(clearer, t, 92, 50 + (this.rng.next() - 0.5) * 20, 'header');
    this.ball = t === 0 ? 1 : 0;
  }

  private offside(t: 0 | 1) {
    const o = this.pickPlayer(t, ['ATT'], (x) => x.player.attrs.attacking);
    this.touch(o, t, 86, o ? this.laneY(o) : 50, 'offside');
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'offside', players: o ? [o.player.id] : [], importance: 0, pos: this.posFor(t, 80, 50) });
    this.ball = t === 0 ? 1 : 0;
  }

  private shot(t: 0 | 1, chance: ChanceType, shooter: OnPitch, creator: OnPitch | undefined): void {
    const d: 0 | 1 = t === 0 ? 1 : 0;
    const gk = this.onPitch(d).find((o) => o.slot.role === 'GK');
    let xg = TUNING.baseXg[chance];
    if (chance !== 'penalty') {
      xg *= Math.exp(0.45 * this.rng.normal() - 0.1);
      if (creator) xg *= 1 + 0.03 * (this.eff(creator, 'creativity') - 12);
      if (chance === 'through_ball') xg *= TUNING.tactics.line[this.tactics[d].line].throughXg;
      xg = Math.max(0.01, Math.min(0.75, xg));
    }
    xg = Math.round(xg * 100) / 100;
    const finish = this.eff(shooter, 'attacking');
    const keeper = gk ? this.eff(gk, 'goalkeeping') : 4;
    const slope = chance === 'penalty' ? 0.5 : 1;
    let pGoal = xg * (1 + TUNING.finishSlope * slope * (finish - 12)) * (1 - TUNING.keeperSlope * slope * (keeper - 12));
    pGoal = Math.max(0.005, Math.min(0.95, pGoal));

    let outcome: ShotOutcome;
    if (this.rng.chance(pGoal)) outcome = 'goal';
    else if (this.rng.chance(TUNING.blockShare[chance])) outcome = 'blocked';
    else if (this.rng.chance(TUNING.saveShare[chance] * (1 + 0.02 * (keeper - 12)))) outcome = 'saved';
    else outcome = 'off_target';

    const onTarget = outcome === 'goal' || outcome === 'saved';
    const sc = this.counters.get(shooter.player.id)!;
    sc.shots++;
    if (onTarget) sc.onTarget++;
    if (outcome === 'saved' && gk) this.counters.get(gk.player.id)!.saves++;
    let blocker: OnPitch | null = null;
    if (outcome === 'blocked') {
      blocker = this.pickPlayer(d, ['DEF', 'MID'], (o) => o.player.attrs.defending);
      if (blocker) this.counters.get(blocker.player.id)!.tackles++;
    }
    let outcomeBlocker = blocker;

    // Touches for the viewer: the final pass, the shot, and where the ball ends up.
    const sx = chance === 'long_shot' || chance === 'free_kick' ? 72 + this.rng.next() * 6 : chance === 'penalty' ? 89 : 82 + this.rng.next() * 10;
    const sy = chance === 'penalty' ? 50 : 50 + (this.rng.next() - 0.5) * (chance === 'cross' || chance === 'corner' ? 18 : 30);
    if (creator && creator.player.id !== shooter.player.id) {
      const wide = chance === 'cross' || chance === 'cutback';
      const cy = wide ? (this.rng.chance(0.5) ? 10 : 90) : 50 + (this.rng.next() - 0.5) * 30;
      if (chance !== 'corner') this.touch(creator, t, wide ? 84 + this.rng.next() * 10 : 68 + this.rng.next() * 8, cy, chance === 'cross' ? 'cross' : chance === 'through_ball' ? 'through' : 'pass');
    } else if (chance === 'dribble') {
      this.touch(shooter, t, sx - 12, sy + (this.rng.next() - 0.5) * 20, 'carry');
    }
    this.touch(shooter, t, sx, sy, chance === 'cross' || chance === 'corner' ? 'header' : 'shot');
    if (outcome === 'goal') this.touch(null, t, 100, 46 + this.rng.next() * 8, 'goal');
    else if (outcome === 'blocked' && outcomeBlocker) this.touch(outcomeBlocker, t, sx + 3, sy, 'block');
    else if (outcome === 'saved' && gk) this.touch(gk, t, 98, 44 + this.rng.next() * 12, 'save');
    else if (outcome === 'off_target') this.touch(null, t, 100, this.rng.chance(0.5) ? 38 + this.rng.next() * 4 : 58 + this.rng.next() * 4, 'wide');

    const assist = outcome === 'goal' && creator && creator.player.id !== shooter.player.id ? creator.player.id : undefined;
    const players = [shooter.player.id];
    if (creator && creator.player.id !== shooter.player.id) players.push(creator.player.id);
    if (outcome === 'saved' && gk) players.push(gk.player.id);
    if (outcome === 'blocked' && blocker) players.push(blocker.player.id);

    const importance = outcome === 'goal' ? 3 : xg >= 0.2 || chance === 'penalty' ? 3 : onTarget ? 2 : 1;
    const x = chance === 'long_shot' || chance === 'free_kick' ? 75 : chance === 'penalty' ? 89 : 86;
    this.push({
      minute: this.clockMinute(),
      extra: this.clockExtra(),
      team: t,
      kind: outcome === 'goal' ? 'goal' : 'shot',
      players,
      importance,
      pos: this.posFor(t, x, 50 + (this.rng.next() - 0.5) * 30),
      shot: { xg, outcome, chance, assist, onTarget },
    });

    if (outcome === 'goal') {
      this.score[t]++;
      this.ball = d; // kick-off to the other side
      return;
    }
    if (outcome === 'saved' && this.rng.chance(TUNING.cornerAfterSave)) return this.corner(t);
    if (outcome === 'blocked' && this.rng.chance(TUNING.cornerAfterBlock)) return this.corner(t);
    this.ball = d;
  }

  private maybeInjury() {
    for (const t of [0, 1] as const) {
      if (this.injuriesThisMatch[t] >= 2) continue;
      // Second injury in one match is much rarer (playtest rule: ~3%).
      const p = this.injuriesThisMatch[t] === 0 ? TUNING.injuryPerPossession : TUNING.injuryPerPossession * 0.15;
      if (!this.rng.chance(p)) continue;
      const o = this.pickPlayer(t, ['DEF', 'MID', 'ATT'], (x) => 1 + (100 - x.st.energy) / 20);
      if (!o) continue;
      const games = this.rng.weighted([1, 2, 3, 4, 5, 6], (g) => ({ 1: 45, 2: 25, 3: 15, 4: 8, 5: 4, 6: 3 })[g]!);
      o.st.injured = true;
      this.injuriesThisMatch[t]++;
      this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'injury', players: [o.player.id], importance: 2, injuryGames: games });
      const sub = this.bestBenchFor(t, o.slot.role);
      if (!sub || !this.substitute(t, o.player.id, sub)) {
        // No subs left: play on with ten.
        o.st.slot = null;
        o.st.minutesOff = Math.floor(this.minute);
        this.refreshChemistry();
      }
    }
  }

  private autoSubs() {
    if (this.minute < 58) return;
    for (const t of [0, 1] as const) {
      if (this.subsUsed[t] >= TUNING.maxSubs - 1) continue; // keep one for injuries
      const tired = this.onPitch(t)
        .filter((o) => o.slot.role !== 'GK' && o.st.energy < 74)
        .sort((a, b) => a.st.energy - b.st.energy)[0];
      if (!tired) continue;
      // At most one change per ~5 minutes per team.
      const lastSub = [...this.events].reverse().find((e) => e.kind === 'sub' && e.team === t);
      if (lastSub && this.minute - lastSub.minute < 5) continue;
      const sub = this.bestBenchFor(t, tired.slot.role);
      if (sub) this.substitute(t, tired.player.id, sub);
    }
  }

  private bestBenchFor(t: 0 | 1, role: string): string | undefined {
    const options = [...this.states.values()].filter((s) => s.team === t && !s.slot && !s.appeared && !s.sentOff && !s.injured);
    let best: string | undefined;
    let bestScore = -1;
    for (const s of options) {
      const p = this.byId.get(s.id)!;
      if ((role === 'GK') !== (p.roles[0] === 'GK')) continue;
      const a = p.attrs;
      const score = roleFit(p.roles, role) * (a.attacking + a.creativity + a.defending + a.physical + a.mental) / 5;
      if (score > bestScore) {
        bestScore = score;
        best = s.id;
      }
    }
    return best;
  }

  private filler() {
    // A "quiet spell" line: which side has had more of the ball recently.
    const [a, b] = this.possessionTicks;
    const t: 0 | 1 = a >= b ? 0 : 1;
    const o = this.pickPlayer(t, ['MID'], (x) => x.player.attrs.creativity);
    this.push({ minute: this.clockMinute(), extra: this.clockExtra(), team: t, kind: 'possession', players: o ? [o.player.id] : [], importance: 0 });
    this.possessionTicks = [0, 0];
  }

  // ---------- picking players ----------

  private pickPlayer(t: 0 | 1, lines: Line[], weight: (o: OnPitch) => number): OnPitch | null {
    let list = this.onPitch(t).filter((o) => lines.includes(o.slot.line));
    if (list.length === 0) list = this.onPitch(t).filter((o) => o.slot.line !== 'GK');
    if (list.length === 0) return null;
    return this.rng.weighted(list, (o) => Math.max(0.01, weight(o)));
  }

  private pickCreator(t: 0 | 1, chance: ChanceType): OnPitch | undefined {
    const on = this.onPitch(t).filter((o) => o.slot.role !== 'GK');
    const roleW: Record<string, number> =
      chance === 'cross'
        ? { LB: 2, RB: 2, LW: 2.5, RW: 2.5, CM: 1, AM: 1, DM: 0.4, ST: 0.3, CB: 0.1 }
        : { AM: 3, CM: 2, LW: 2, RW: 2, ST: 1, DM: 1, LB: 0.7, RB: 0.7, CB: 0.2 };
    if (on.length === 0) return undefined;
    if (chance === 'dribble' || chance === 'long_shot') return undefined; // solo efforts
    return this.rng.weighted(on, (o) => (roleW[o.slot.role] ?? 0.5) * Math.pow(this.eff(o, 'creativity'), 2));
  }

  private pickShooter(t: 0 | 1, chance: ChanceType, excludeId?: string): OnPitch | undefined {
    const on = this.onPitch(t).filter((o) => o.slot.role !== 'GK' && o.player.id !== excludeId);
    if (on.length === 0) return undefined;
    const roleW: Record<string, number> =
      chance === 'corner'
        ? { CB: 2.2, ST: 2.5, DM: 0.8, CM: 0.7, AM: 0.5, LW: 0.5, RW: 0.5, LB: 0.4, RB: 0.4 }
        : chance === 'long_shot'
          ? { CM: 2, AM: 2.5, DM: 1, LW: 1.5, RW: 1.5, ST: 1, LB: 0.3, RB: 0.3, CB: 0.2 }
          : chance === 'cross'
            ? { ST: 4, LW: 1.2, RW: 1.2, AM: 1.2, CM: 0.6, CB: 0.4, DM: 0.2, LB: 0.2, RB: 0.2 }
            : { ST: 4, LW: 2, RW: 2, AM: 2, CM: 0.8, DM: 0.25, LB: 0.25, RB: 0.25, CB: 0.1 };
    const attr = chance === 'cross' || chance === 'corner' ? (o: OnPitch) => 0.5 * this.eff(o, 'attacking') + 0.5 * this.eff(o, 'physical') : (o: OnPitch) => this.eff(o, 'attacking');
    return this.rng.weighted(on, (o) => (roleW[o.slot.role] ?? 0.3) * Math.pow(attr(o), 2));
  }

  private setPieceTaker(t: 0 | 1): OnPitch | undefined {
    const on = this.onPitch(t);
    const named = on.find((o) => o.player.id === this.teams[t].setPieceTaker);
    if (named) return named;
    return [...on].filter((o) => o.slot.role !== 'GK').sort((a, b) => b.player.attrs.creativity - a.player.attrs.creativity)[0];
  }

  private penaltyTaker(t: 0 | 1): OnPitch {
    const on = this.onPitch(t);
    return on.find((o) => o.player.id === this.teams[t].penaltyTaker) ?? [...on].filter((o) => o.slot.role !== 'GK').sort((a, b) => b.player.attrs.attacking - a.player.attrs.attacking)[0];
  }

  // ---------- ledger ----------

  private clockMinute(): number {
    if (this.half === 1) return Math.min(45, Math.floor(this.minute) + 1);
    return Math.min(90, Math.floor(this.minute) + 1);
  }

  private clockExtra(): number | undefined {
    const cap = this.half === 1 ? 45 : 90;
    const over = Math.floor(this.minute) + 1 - cap;
    return over > 0 ? over : undefined;
  }

  private posFor(t: 0 | 1, x: number, y: number) {
    // Team 0 attacks left to right, team 1 right to left.
    return t === 0 ? { x, y } : { x: 100 - x, y: 100 - y };
  }

  private push(e: MatchEvent) {
    if (!e.pos && e.players[0]) {
      const st = this.states.get(e.players[0]);
      if (st?.slot) {
        const xy = slotXY(st.slot);
        e.pos = this.posFor(st.team, xy.x, xy.y);
      }
    }
    this.events.push(e);
  }
}
