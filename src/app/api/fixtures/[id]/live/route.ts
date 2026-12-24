import { after, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { finishFixture, loadSheets, playBotFixtures, type FixtureRef } from '@/lib/engine-server/play-fixture';
import { engineFor } from '@/lib/engine-server/engine-for';
import { newSeed, UNMARKED_LIVE_ENGINE } from '@/lib/engine-server/run';
import { shootout } from '@/lib/engine-server/penalties';
import { inputFromLive, storeReplay } from '@/lib/engine-server/replay-store';
import { prepareReplay, sideState, simulateReplay, takePrepared, type Simulated } from '@/lib/engine-server/replay';
import { allChanges, LIVE_SERVER_COLUMNS, type TimedChange } from '@/lib/live-shared';
import { SPATIAL } from '@/lib/engine/spatial';
import { botTalk, type TalkTone } from '@/lib/engine/talks';
import {
  applyChange, HALFTIME_LIMIT, KICKOFF_COUNTDOWN, RESUME_COUNTDOWN, resultOf, runMatch, runToHalftime,
  type HalftimeChange, type HalftimeChanges, type LiveRow,
} from '@/lib/engine-server/live';

// A match takes a few seconds to simulate, and bot matches due first are played before kick-off.
export const maxDuration = 300;

// Live match control. Managers ready up (kick-off needs both); the match then
// opens paused at 0' until either manager presses play. Either manager can
// pause, play, change the speed and make half-time changes; any member's screen reports half-time and
// full-time when its clock gets there. All writes go through here.
// Every match of a matchday can be live at the same time; the next matchday waits for all of them.
//
// Team management: 'manage' holds the match for everyone and returns the
// manager's team as it will be at the next stoppage; 'change' puts a change in
// there, re-simulates the rest of the match and plays on; 'cancel' closes it.
//
// 'ht_prepare' plays the second half out with the changes a manager has on screen, so it is
// ready when they press Ready. It saves nothing and tells the browser nothing.
//
// POST { action: 'ready' | 'unready' | 'play' | 'pause' | 'speed' | 'halftime' | 'ht_prepare' | 'ht_ready' | 'finish'
//        | 'manage' | 'change' | 'cancel', ... }

type Admin = ReturnType<typeof createAdminClient>;
const err = (error: string, status = 409) => NextResponse.json({ error }, { status });

export async function POST(req: Request, ctx: RouteContext<'/api/fixtures/[id]/live'>) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { action?: string; speed?: string; vt?: number; change?: HalftimeChange | null };

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const uid = auth?.claims?.sub as string | undefined;
  if (!uid) return err('Sign in first', 401);
  // RLS: members only
  const { data: fixture } = await supabase
    .from('fixtures')
    .select('id, game_id, matchday, home_club_id, away_club_id, status, stage')
    .eq('id', id)
    .maybeSingle();
  if (!fixture) return err('Fixture not found', 404);

  const admin = createAdminClient();
  const { data: clubs } = await admin.from('clubs').select('id, owner_id, is_bot, starting_xi').in('id', [fixture.home_club_id, fixture.away_club_id]);
  const home = clubs?.find((c) => c.id === fixture.home_club_id);
  const away = clubs?.find((c) => c.id === fixture.away_club_id);
  if (!home || !away) return err('Clubs not found', 404);
  const side: 'home' | 'away' | null = home.owner_id === uid ? 'home' : away.owner_id === uid ? 'away' : null;
  const human = (c: typeof home) => !c.is_bot && !!c.owner_id;

  const { data: liveData } = await admin.from('live_matches').select(LIVE_SERVER_COLUMNS).eq('fixture_id', id).maybeSingle();
  const live = liveData as LiveRow | null;
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const update = async (patch: Record<string, unknown>, guard?: Record<string, unknown>) => {
    let q = admin.from('live_matches').update({ ...patch, updated_at: iso(now) }).eq('fixture_id', id);
    for (const [k, v] of Object.entries(guard ?? {})) q = q.eq(k, v as string);
    const { data, error } = await q.select('fixture_id');
    if (error) throw error;
    return (data ?? []).length > 0;
  };

  try {
    switch (body.action) {
      case 'ready':
      case 'unready': {
        if (!side) return err('Only the two managers can kick off', 403);
        if (fixture.status === 'played') return err('This match has been played');
        if (live && live.phase !== 'pregame') return NextResponse.json({ ok: true });
        if (body.action === 'unready') {
          if (live) await update({ [`${side}_ready`]: false });
          return NextResponse.json({ ok: true });
        }
        const mine = side === 'home' ? home : away;
        if ((mine.starting_xi ?? []).length !== 11) return err('Set your lineup first');
        // earlier matchdays first (bot-only ones play themselves)
        await playBotFixtures(admin, fixture.game_id);
        const { count: earlier } = await admin.from('fixtures').select('id', { count: 'exact', head: true })
          .eq('game_id', fixture.game_id).lt('matchday', fixture.matchday).neq('status', 'played');
        if (earlier) return err('Earlier matches have to be played first');
        if (!live) {
          const { error } = await admin.from('live_matches').insert({ fixture_id: id, game_id: fixture.game_id, [`${side}_ready`]: true });
          if (error && error.code !== '23505') throw error;
          if (error) await update({ [`${side}_ready`]: true });
        } else await update({ [`${side}_ready`]: true });

        const { data: fresh } = await admin.from('live_matches').select('home_ready, away_ready, phase').eq('fixture_id', id).single();
        const homeOk = fresh!.home_ready || !human(home);
        const awayOk = fresh!.away_ready || !human(away);
        if (!homeOk || !awayOk) return NextResponse.json({ ok: true, waiting: true });

        const { data: claimed } = await admin.from('fixtures').update({ status: 'playing' }).eq('id', id).eq('status', 'scheduled').select('id').maybeSingle();
        if (!claimed) return NextResponse.json({ ok: true });
        try {
          // the engine is settled here and kept for the whole match
          const [sheets, engine] = await Promise.all([loadSheets(admin, fixture), engineFor(admin, fixture.game_id)]);
          const seed = newSeed();
          // the first half's replay is stored before any screen asks for it
          const input = inputFromLive({ seed, home_sheet: sheets[0], away_sheet: sheets[1], ht_changes: {}, phase: 'first_half', engine_version: engine }, 'first')!;
          await storeReplay(admin, fixture.game_id, id, input, simulateReplay(input, undefined, true));
          // from now, not from when Ready was pressed: with other matches kicking off, this can take a while
          const at = iso(Date.now());
          await update({
            phase: 'first_half', seed, engine_version: engine, home_sheet: sheets[0], away_sheet: sheets[1], ht_changes: {},
            ht_home_ready: false, ht_away_ready: false, speed: 'normal', anchor_vt: 0,
            anchor_at: at, phase_at: at, paused: true, paused_by: null,
          }, { phase: 'pregame' });
        } catch (e) {
          // let the managers press Ready again rather than hold up the matchday
          await admin.from('fixtures').update({ status: 'scheduled' }).eq('id', id).eq('status', 'playing');
          throw e;
        }
        return NextResponse.json({ ok: true, started: true });
      }

      case 'play': {
        if (!side) return err('Only the two managers can start the match', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('The match is not running');
        if (!live.paused) return NextResponse.json({ ok: true });
        const wait = live.phase === 'first_half' && live.anchor_vt === 0 ? KICKOFF_COUNTDOWN : RESUME_COUNTDOWN;
        await update({ paused: false, paused_by: null, managing: null, anchor_at: iso(now + wait * 1000) }, { paused: true });
        return NextResponse.json({ ok: true });
      }

      case 'pause': {
        if (!side) return err('Only the two managers can pause the match', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('The match is not running');
        if (live.paused) return NextResponse.json({ ok: true });
        const startAt = live.anchor_at ? Date.parse(live.anchor_at) : now;
        // the screen says where it is; never before the anchor, and a countdown simply stops
        const vt = now < startAt ? live.anchor_vt : Math.max(live.anchor_vt, Number(body.vt) || 0);
        await update({ paused: true, paused_by: side, anchor_vt: vt, anchor_at: iso(now) }, { paused: false });
        return NextResponse.json({ ok: true });
      }

      case 'speed': {
        if (!side) return err('Only the two managers can change the speed', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('The match is not running');
        const speed = body.speed;
        if (speed !== 'slow' && speed !== 'normal' && speed !== 'fast') return err('Unknown speed', 400);
        const vt = Math.max(live.anchor_vt, Number(body.vt) || 0);
        const startAt = live.anchor_at ? Date.parse(live.anchor_at) : now;
        // paused or counting down: keep the anchor; otherwise re-anchor here
        await update(live.paused || now < startAt ? { speed } : { speed, anchor_vt: vt, anchor_at: iso(now) });
        return NextResponse.json({ ok: true });
      }

      case 'halftime': {
        if (!live || live.phase !== 'first_half') return NextResponse.json({ ok: true });
        if (now - Date.parse(live.phase_at) < 30_000) return err('Too early for half-time');
        await update({ phase: 'halftime', phase_at: iso(now) }, { phase: 'first_half' });
        return NextResponse.json({ ok: true });
      }

      case 'ht_prepare': {
        if (!side || !live || live.phase !== 'halftime') return NextResponse.json({ ok: true });
        // Worth doing only for the last one still choosing: before that, the other manager's changes aren't in.
        const waiting = side === 'home' ? human(away) && !live.ht_away_ready : human(home) && !live.ht_home_ready;
        if (waiting) return NextResponse.json({ ok: true });
        const talksOn = await teamTalksOn(admin, fixture.game_id);
        if (body.change && !talksOn) delete body.change.talk;
        const changes: HalftimeChanges = { ...((live.ht_changes as HalftimeChanges | null) ?? {}), [side]: body.change ?? null };
        after(() => {
          if (talksOn) addBotTalks(live, changes, human(home), human(away));
          prepareReplay(inputFromLive({ ...live, ht_changes: changes, phase: 'second_half' }, 'final')!);
        });
        return NextResponse.json({ ok: true });
      }

      case 'ht_ready': {
        if (!live || live.phase !== 'halftime') return err('It is not half-time');
        const expired = now - Date.parse(live.phase_at) > HALFTIME_LIMIT * 1000;
        if (!side && !expired) return err('Only the managers can restart the match', 403);
        const talksOn = await teamTalksOn(admin, fixture.game_id);
        if (body.change && !talksOn) delete body.change.talk;
        if (side && body.change) {
          const check = runToHalftime(live.home_sheet!, live.away_sheet!, Number(live.seed), live.changes ?? [], live.engine_version ?? UNMARKED_LIVE_ENGINE, true);
          const problem = applyChange(check, side === 'home' ? 0 : 1, body.change);
          if (problem) return err(problem, 400);
        }
        // Both managers often ready up in the same second. Save on top of the newest row and
        // only if the other manager hasn't readied since it was read, or one would overwrite
        // the other's changes and both would think the other is still to come.
        const other = side === 'home' ? 'away' : 'home';
        let changes: HalftimeChanges = {}, homeOk = false, awayOk = false, saved = false;
        for (let i = 0; i < 5 && !saved; i++) {
          const { data: cur, error } = await admin.from('live_matches').select('phase, ht_changes, ht_home_ready, ht_away_ready').eq('fixture_id', id).single();
          if (error) throw error;
          if (cur.phase !== 'halftime') return NextResponse.json({ ok: true, resumed: true });
          changes = { ...((cur.ht_changes as HalftimeChanges | null) ?? {}) };
          if (side && body.change !== undefined) changes[side] = body.change;
          homeOk = side === 'home' || cur.ht_home_ready || !human(home);
          awayOk = side === 'away' || cur.ht_away_ready || !human(away);
          saved = !side || await update({ ht_changes: changes, [`ht_${side}_ready`]: true }, { phase: 'halftime', [`ht_${other}_ready`]: cur[`ht_${other}_ready`] });
        }
        if (!saved) return err('Could not save your changes. Try again.');
        if (!(homeOk && awayOk) && !expired) return NextResponse.json({ ok: true, waiting: true });
        if (talksOn) addBotTalks(live, changes, human(home), human(away));
        await startSecondHalf(admin, fixture as FixtureRef, live, changes, now);
        return NextResponse.json({ ok: true, resumed: true });
      }

      case 'manage':
      case 'change':
      case 'cancel': {
        if (!side) return err('Only the two managers can change their team', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('Team management is open while the match is being played. At half-time, use the team talk.');
        const startAt = live.anchor_at ? Date.parse(live.anchor_at) : now;
        // where the match stands: held at the anchor while paused or counting down, else where the screen is
        const vt = live.paused || now < startAt ? live.anchor_vt : Math.max(live.anchor_vt, Number(body.vt) || 0);
        const mine = side === 'home' ? 0 : 1;

        if (body.action === 'cancel') {
          if (live.managing !== side) return NextResponse.json({ ok: true });
          // the hold was for this manager's changes: play on
          const resume = live.paused && live.paused_by === side;
          await update(resume ? { managing: null, paused: false, paused_by: null, anchor_at: iso(now + RESUME_COUNTDOWN * 1000) } : { managing: null });
          return NextResponse.json({ ok: true });
        }

        if (body.action === 'manage') {
          if (!live.paused) await update({ paused: true, paused_by: side, anchor_vt: vt, anchor_at: iso(now), managing: side }, { paused: false });
          else await update({ managing: side });
          // the team as it will be when the change goes in (the next stoppage from here)
          const at = Math.max(vt, ...lastAts(live.changes, live.phase));
          const m = runMatch(live.home_sheet!, live.away_sheet!, Number(live.seed), allChanges(live.changes, live.ht_changes), live.engine_version ?? UNMARKED_LIVE_ENGINE, { stopAt: at, cache: true });
          if (m.isFinished) return err('The match is over');
          return NextResponse.json({ ok: true, at, minute: Math.ceil(m.currentMinute), team: sideState(m, mine, Number(live.seed), false) });
        }

        // 'change'
        const change = body.change;
        if (!change || !Array.isArray(change.xi)) return err('Nothing to change', 400);
        delete change.talk; // team talks are for half-time
        // hold every screen while the rest of the match is simulated again
        if (!live.paused) await update({ paused: true, paused_by: side, anchor_vt: vt, anchor_at: iso(now) }, { paused: false });
        const at = Math.max(vt, ...lastAts(live.changes, live.phase));
        const half = live.phase === 'first_half' ? 1 : 2;
        const list: TimedChange[] = [...(live.changes ?? []), { at, half, side, change }];
        const next = { ...live, changes: list };
        const input = inputFromLive(next, half === 1 ? 'first' : 'final')!;
        const results: (string | null)[] = [];
        const sim = simulateReplay(input, results, true);
        // the new change is the last in-play one; in-play changes come first in the list
        const problem = results[list.length - 1];
        if (problem !== null && problem !== undefined) return err(problem, 400);
        if (results.length < list.length) return err('The match is over', 400);
        await Promise.all([
          storeReplay(admin, fixture.game_id, id, input, sim),
          half === 2 ? storeMatch(admin, fixture as FixtureRef, next, live.ht_changes ?? {}, sim.m) : null,
        ]);
        // play on, unless the other manager is holding the match
        const resume = !live.paused || live.paused_by === side || live.paused_by === null;
        const ok = await update({
          changes: list, managing: live.managing === side ? null : live.managing, anchor_vt: at,
          ...(resume ? { paused: false, paused_by: null, anchor_at: iso(Date.now() + RESUME_COUNTDOWN * 1000) } : { anchor_at: iso(Date.now()) }),
        }, { phase: live.phase });
        if (!ok) return err('The match moved on before the change went in');
        return NextResponse.json({ ok: true, at });
      }

      case 'finish': {
        if (!live || live.phase !== 'second_half') return NextResponse.json({ ok: true });
        if (now - Date.parse(live.phase_at) < 20_000) return err('Too early for full-time');
        const { data: match } = await admin.from('matches').select('home_score, away_score, home_pens, away_pens').eq('fixture_id', id).maybeSingle();
        if (!match) return err('Match not stored', 500);
        if (!(await update({ phase: 'done', phase_at: iso(now) }, { phase: 'second_half' }))) return NextResponse.json({ ok: true });
        await finishFixture(admin, fixture as FixtureRef, match);
        after(() => playBotFixtures(admin, fixture.game_id));
        return NextResponse.json({ ok: true, done: true });
      }
    }
    return err('Unknown action', 400);
  } catch (e) {
    console.error('live match action failed', body.action, e);
    return err('Something went wrong with the match', 500);
  }
}

/** Whether the game uses half-time team talks (a lobby setting, on by default). */
async function teamTalksOn(admin: Admin, gameId: string) {
  const { data } = await admin.from('games').select('team_talks').eq('id', gameId).maybeSingle();
  return data?.team_talks !== false;
}

/** A bot manager gives the in-character talk that suits the score best. */
function addBotTalks(live: LiveRow, changes: HalftimeChanges, homeHuman: boolean, awayHuman: boolean) {
  const ht = runToHalftime(live.home_sheet!, live.away_sheet!, Number(live.seed), live.changes ?? [], live.engine_version ?? UNMARKED_LIVE_ENGINE, true);
  const fit = (tone: TalkTone, diff: number) => SPATIAL.momentum.talk[diff > 0 ? 'ahead' : diff < 0 ? 'behind' : 'level'][tone];
  for (const [side, t, isHuman] of [['home', 0, homeHuman], ['away', 1, awayHuman]] as const) {
    if (isHuman || changes[side]?.talk) continue;
    const talk = botTalk(ht.teams[t].philosophy, ht.score[t] - ht.score[t === 0 ? 1 : 0], fit);
    if (talk) changes[side] = { ...(changes[side] ?? {}), talk };
  }
}

/** Changes made in this half so far: a new one can't go in before them. */
function lastAts(changes: TimedChange[] | null | undefined, phase: string): number[] {
  const half = phase === 'first_half' ? 1 : 2;
  return (changes ?? []).filter((c) => c.at !== 'ht' && (c.half ?? 2) === half).map((c) => c.at as number);
}

/** Stores the match as it now stands (score, events, ratings), with every change made. */
async function storeMatch(admin: Admin, fixture: FixtureRef, live: LiveRow, changes: HalftimeChanges, m: Simulated['m']) {
  const seed = Number(live.seed);
  const res = resultOf(m);
  const [hs, as] = res.score;
  const knockout = fixture.stage === 'semi' || fixture.stage === 'final';
  const pens = knockout && hs === as ? shootout(live.home_sheet!, live.away_sheet!, seed) : null;
  const { error } = await admin.from('matches').upsert({
    fixture_id: fixture.id, game_id: fixture.game_id, seed, engine_version: live.engine_version ?? UNMARKED_LIVE_ENGINE,
    home_sheet: live.home_sheet, away_sheet: live.away_sheet, ht_changes: changes, changes: live.changes ?? [],
    home_score: hs, away_score: as, home_pens: pens?.score[0] ?? null, away_pens: pens?.score[1] ?? null,
    events: res.events, stats: pens ? { ...res.stats, shootout: pens.kicks } : res.stats, player_lines: res.playerLines,
  });
  if (error) throw error;
}

/** Plays out the match with both sides' changes, stores it, and restarts the clock at half-time. */
async function startSecondHalf(admin: Admin, fixture: FixtureRef, live: LiveRow, changes: HalftimeChanges, now: number) {
  const input = inputFromLive({ ...live, ht_changes: changes, phase: 'second_half' }, 'final')!;
  const done = takePrepared(input);
  const sim = done?.sim ?? simulateReplay(input, undefined, true);
  const htT = sim.m.events.find((e) => e.kind === 'halftime')?.t ?? 0;
  // the match, and the second half's replay (the whole match with the changes), from this run
  await Promise.all([storeMatch(admin, fixture, live, changes, sim.m), storeReplay(admin, fixture.game_id, fixture.id, input, sim, done?.file)]);
  await admin.from('live_matches').update({
    phase: 'second_half', ht_changes: changes, anchor_vt: htT, anchor_at: new Date(now + 3000).toISOString(), paused: false, paused_by: null, managing: null,
    phase_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
  }).eq('fixture_id', fixture.id).eq('phase', 'halftime');
}
