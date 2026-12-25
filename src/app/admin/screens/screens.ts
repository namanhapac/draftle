// The screens the staff screen viewer can show, and the states each one has.

export type Mode = 'league' | 'tournament' | 'quick';
export type You = 'host' | 'guest' | 'watch';

export interface ScreenDef {
  key: string; group: string; label: string;
  states: [string, string][];
  /** The real page, shown as it is (with your own data), instead of sample data. */
  real?: (state: string) => string;
  /** Which switches apply. */
  formats?: boolean; you?: boolean; managers?: boolean;
}

export const SCREENS: ScreenDef[] = [
  { key: 'home', group: 'Play', label: 'Home', states: [['live', 'Your games']], real: () => '/games' },
  { key: 'play', group: 'Play', label: 'Join / New game', states: [['join', 'Join game'], ['new', 'New game']], real: (s) => (s === 'new' ? '/games/new?tab=new' : '/games/new') },
  { key: 'manager', group: 'Play', label: 'Edit manager', states: [['edit', 'Editor']], real: () => '/manager' },

  { key: 'lobby', group: 'Lobby', label: 'Lobby', states: [['open', 'Open seats'], ['full', 'Full'], ['fill', 'Fill with bots']], formats: true, you: true, managers: true },
  { key: 'club', group: 'Lobby', label: 'Your club drawer', states: [['edit', 'Editor']], formats: true },

  { key: 'draft-board', group: 'Draft', label: 'Draft room, Board', states: [['mine', 'Your pick'], ['waiting', 'Waiting'], ['last', 'Last seconds'], ['bot', 'Bot picking']], formats: true, you: true, managers: true },
  { key: 'draft-players', group: 'Draft', label: 'Draft room, Players', states: [['mine', 'Your pick'], ['waiting', 'Waiting'], ['nearly', 'Budget nearly gone']], formats: true, you: true, managers: true },

  { key: 'kickoff', group: 'Season room', label: 'Kick-off', states: [['nolineup', 'Lineup not set'], ['notready', 'Not ready'], ['ready', "You're ready"], ['countdown', 'Countdown'], ['live', 'Live'], ['others', 'Others live'], ['waiting', 'Waiting on others'], ['clock', 'Starts without them'], ['absent', 'Others not started'], ['warned', 'Warning'], ['cancelled', '1v1 cancelled'], ['fulltime', 'Full time']], formats: true, you: true, managers: true },
  { key: 'table', group: 'Season room', label: 'Table / Tournament', states: [['early', 'Start of season'], ['mid', 'Mid-season'], ['knockouts', 'Knockouts'], ['end', 'Season over']], formats: true, you: true, managers: true },
  { key: 'squad', group: 'Season room', label: 'Your squad', states: [['mine', 'Your lineup'], ['other', 'Another club']], formats: true, you: true, managers: true },
  { key: 'board', group: 'Season room', label: 'Draft board', states: [['all', 'Every pick']], formats: true, managers: true },

  { key: 'match', group: 'Match', label: 'Match', states: [['pregame', 'Pre-game'], ['kickoff', 'Press play'], ['countdown', 'Countdown'], ['first', 'First half'], ['paused', 'Paused'], ['injury', 'Injury'], ['halftime', 'Half-time'], ['second', 'Second half'], ['fulltime', 'Full time'], ['replay', 'Replay']], you: true },

  { key: 'result', group: 'Match', label: 'Full-time result', states: [['matchday', 'After a matchday'], ['end', 'Last match']], formats: true, you: true, managers: true },

  { key: 'champions', group: 'Finished', label: 'Champions', states: [['won', 'Season over']], formats: true, you: true, managers: true },
];

export const screenOf = (key: string | null) => SCREENS.find((s) => s.key === key) ?? SCREENS.find((s) => s.key === 'kickoff')!;

export interface Opts { screen: string; state: string; mode: Mode; you: You; n: number; bots: number }

export function readOpts(q: URLSearchParams): Opts {
  const def = screenOf(q.get('s'));
  const mode = (['league', 'tournament', 'quick'].includes(q.get('mode') ?? '') ? q.get('mode') : 'league') as Mode;
  const n = mode === 'quick' ? 2 : Math.min(8, Math.max(4, Number(q.get('n')) || 4));
  const bots = Math.min(n - 1, Math.max(0, q.get('bots') == null ? n - 1 : Number(q.get('bots')) || 0));
  const state = def.states.some(([k]) => k === q.get('state')) ? q.get('state')! : def.states[0][0];
  const you = (['host', 'guest', 'watch'].includes(q.get('you') ?? '') ? q.get('you') : 'host') as You;
  return { screen: def.key, state, mode, you, n, bots };
}

export function optsQuery(o: Opts) {
  return new URLSearchParams({ s: o.screen, state: o.state, mode: o.mode, you: o.you, n: String(o.n), bots: String(o.bots) }).toString();
}
