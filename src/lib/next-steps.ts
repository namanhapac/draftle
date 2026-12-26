// What waits for you across all your unfinished games: the banner on every screen and the lists on home.
import { asLook, shortName, type Look } from './kit.ts';
import { snake, stageLabel, type Fixture } from '../app/games/[id]/types.ts';

/** One row per thing, as active_games() returns them. */
export interface ActiveGame { id: string; name: string; mode: 'league' | 'tournament' | 'quick'; status: 'lobby' | 'drafting' | 'in_season'; host_id: string; lobby_code: string; max_players: number; squad_size: number; pick_no: number; pick_deadline: string | null; cancel_at: string | null; created_at: string; started_at: string | null }
export interface ActiveClub { id: string; game_id: string; name: string; owner_id: string | null; is_bot: boolean; manager: string | null; look: unknown; draft_position: number | null; primary_color: string; secondary_color: string; club_look: unknown; created_at: string; elsewhere: boolean }
export interface ActiveFixture { id: string; game_id: string; matchday: number; stage: Fixture['stage']; group_label: string | null; home_club_id: string; away_club_id: string; status: string }
export interface ActiveLive { fixture_id: string; phase: string; home_ready: boolean; away_ready: boolean; starts_at: string | null; held_left: number | null }
export interface ActiveGames { games: ActiveGame[]; clubs: ActiveClub[]; fixtures: ActiveFixture[]; lives: ActiveLive[] }

export type StepIcon = 'play' | 'list' | 'ball' | 'share' | 'arrow' | 'chart';
export interface Step {
  /** Most urgent first. */
  rank: number; gameId: string; tone: 'red' | 'gold' | 'ink';
  title: string; sub: string; href: string; cta: string; icon: StepIcon;
  /** Shown on the left: who it is about, or your crest. */
  look?: Look | null; crest: ActiveClub;
  /** Counts down to this time. */
  until?: string | null;
  /** A live match: its score goes in the line under the title, its minute where the clock is. */
  match?: { id: string; home: string; away: string };
}
/** Where a game stands: the list it is in on home, and its one button. */
export interface GameState {
  game: ActiveGame; me: ActiveClub; managers: { name: string; look: Look | null }[];
  group: 'turn' | 'live' | 'wait';
  home: string; away?: string; text: string; live?: string;
  href: string; cta: string; icon: StepIcon; strong: boolean;
}

const inPlay = (l?: ActiveLive) => !!l && (l.phase === 'first_half' || l.phase === 'halftime' || l.phase === 'second_half');
export const managerName = (c: ActiveClub) => shortName(c.manager ?? (c.is_bot ? 'Bot' : 'Manager'));

export function nextSteps(userId: string, d: ActiveGames): { steps: Step[]; states: GameState[] } {
  const steps: Step[] = [], states: GameState[] = [];
  const live = new Map(d.lives.map((l) => [l.fixture_id, l]));
  for (const g of d.games) {
    const clubs = d.clubs.filter((c) => c.game_id === g.id).sort((a, b) => (a.draft_position ?? 99) - (b.draft_position ?? 99) || a.created_at.localeCompare(b.created_at));
    const me = clubs.find((c) => c.owner_id === userId);
    if (!me) continue;
    const room = `/games/${g.id}`;
    const managers = clubs.map((c) => ({ name: managerName(c), look: asLook(c.look) }));
    const state = (s: Omit<GameState, 'game' | 'me' | 'managers' | 'strong' | 'icon'> & { icon?: StepIcon; strong?: boolean }) => states.push({ game: g, me, managers, icon: 'arrow', strong: false, ...s });

    if (g.status === 'lobby') {
      const full = clubs.length >= g.max_players;
      if (full && g.host_id === userId) {
        const other = clubs.find((c) => c.id !== me.id);
        state({ group: 'turn', home: me.name, text: 'Everyone is in', href: room, cta: 'Start draft', icon: 'play', strong: true });
        steps.push({ rank: 3, gameId: g.id, tone: 'ink', title: `${clubs.length === 2 ? 'Both' : `All ${clubs.length}`} managers are in`, sub: `${g.name} · Lobby`, href: room, cta: 'Start draft', icon: 'play', look: other && asLook(other.look), crest: me });
      } else if (full) state({ group: 'wait', home: me.name, text: 'Waiting for the host', href: room, cta: 'View' });
      else state({ group: 'wait', home: me.name, text: `${clubs.length} / ${g.max_players} managers`, href: room, cta: 'Invite', icon: 'share' });
      continue;
    }

    if (g.status === 'drafting') {
      const round = Math.floor(g.pick_no / Math.max(1, clubs.length)) + 1;
      const on = clubs.find((c) => c.draft_position === snake(g.pick_no, clubs.length || 1));
      if (on?.id === me.id) {
        state({ group: 'turn', home: me.name, text: 'Your pick', href: room, cta: 'Pick now', icon: 'list', strong: true });
        steps.push({ rank: 1, gameId: g.id, tone: 'red', title: 'Your pick', sub: `${g.name} · Round ${round}`, href: room, cta: 'Back to the draft', icon: 'list', crest: me, until: g.pick_deadline });
      } else state({ group: 'live', home: me.name, text: `Draft · Round ${round}`, href: room, cta: 'Open draft', icon: 'list' });
      continue;
    }

    const fx = d.fixtures.filter((f) => f.game_id === g.id).sort((a, b) => a.matchday - b.matchday);
    const name = (id: string) => clubs.find((c) => c.id === id)?.name ?? '';
    const where = (f: ActiveFixture) => (g.mode === 'quick' ? `${g.name} · Quick game` : `${g.name} · ${stageLabel(f as unknown as Fixture)}`);
    const next = fx.find((f) => f.home_club_id === me.id || f.away_club_id === me.id);
    const day = fx[0]?.matchday;
    const lv = next && live.get(next.id);
    if (next && inPlay(lv)) {
      const href = `${room}/match/${next.id}`;
      state({ group: 'live', home: name(next.home_club_id), away: name(next.away_club_id), live: next.id, text: 'Your match', href, cta: 'Back to it', icon: 'play', strong: true });
      steps.push({ rank: 0, gameId: g.id, tone: 'red', title: 'Your match is on', sub: g.name, href, cta: 'Back to the match', icon: 'play', crest: me, match: { id: next.id, home: name(next.home_club_id), away: name(next.away_club_id) } });
      continue;
    }
    if (next && next.matchday === day) {
      const home = next.home_club_id === me.id;
      const them = clubs.find((c) => c.id === (home ? next.away_club_id : next.home_club_id));
      const who = them ? managerName(them) : 'your opponent';
      const head = { home: name(next.home_club_id), away: name(next.away_club_id), href: room };
      if (lv && (home ? lv.home_ready : lv.away_ready)) { state({ ...head, group: 'wait', text: them?.elsewhere ? `${who} is in another match` : `Waiting for ${who}`, cta: 'View' }); continue; }
      if (them?.elsewhere) { state({ ...head, group: 'wait', text: `${who} is in another match`, cta: 'View' }); continue; }
      const ready = !!lv && !them?.is_bot && (home ? lv.away_ready : lv.home_ready);
      state({ ...head, group: 'turn', text: ready ? `${who} is ready` : `Play ${who}`, cta: 'Go to kick-off', icon: 'ball', strong: true });
      steps.push({
        rank: ready ? 2 : 4, gameId: g.id, tone: ready ? 'gold' : 'ink', title: ready ? `${who} is ready` : `Play ${who}`, sub: where(next),
        href: room, cta: 'Go to kick-off', icon: 'ball', look: them && asLook(them.look), crest: me, until: lv?.starts_at ?? (ready ? null : g.cancel_at),
      });
      continue;
    }
    // nothing for you to play now: the others
    const on = fx.find((f) => inPlay(live.get(f.id)));
    if (on) {
      const href = `${room}/match/${on.id}`, final = on.stage === 'final';
      state({ group: 'live', home: name(on.home_club_id), away: name(on.away_club_id), live: on.id, text: stageLabel(on as unknown as Fixture), href, cta: 'Watch live', icon: 'play' });
      if (final) {
        const [a, b] = [on.home_club_id, on.away_club_id].map((id) => clubs.find((c) => c.id === id)!);
        steps.push({ rank: 5, gameId: g.id, tone: 'ink', title: 'The final is on', sub: `${g.name} · ${managerName(a)} v ${managerName(b)}`, href, cta: 'Watch the final', icon: 'play', look: asLook(a.look), crest: me });
      }
    } else {
      const f = next ?? fx[0];
      state({ group: 'wait', home: f ? name(f.home_club_id) : me.name, away: f ? name(f.away_club_id) : undefined, text: fx[0]?.stage === 'final' ? 'Waiting for the final' : 'Waiting on other matches', href: room, cta: 'View' });
    }
  }
  // a clock that has run out has nothing more to say
  for (const s of steps) if (s.until && Date.parse(s.until) < Date.now()) s.until = null;
  const soon = (s: Step) => (s.until ? Date.parse(s.until) : Infinity);
  steps.sort((a, b) => a.rank - b.rank || (soon(a) < soon(b) ? -1 : soon(a) > soon(b) ? 1 : 0));
  return { steps, states };
}
