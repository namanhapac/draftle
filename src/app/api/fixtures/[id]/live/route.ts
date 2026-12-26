import { after, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { playBotFixtures, type FixtureRef } from '@/lib/engine-server/play-fixture';
import { addBotTalks, finishLive, kickOffMatch, startMatchdayClock, startSecondHalf, storeMatch, teamTalksOn } from '@/lib/engine-server/live-steps';
import { UNMARKED_LIVE_ENGINE } from '@/lib/engine-server/run';
import { inputFromLive, storeReplay } from '@/lib/engine-server/replay-store';
import { prepareReplay, sideState, simulateReplay } from '@/lib/engine-server/replay';
import { allChanges, INJURY_GRACE, INJURY_LIMIT, LIVE_SERVER_COLUMNS, openInjury, type InjuryHold, type TimedChange } from '@/lib/live-shared';
import {
  applyChange, availableSubs, HALFTIME_LIMIT, RESUME_COUNTDOWN, runMatch, runToHalftime,
  type HalftimeChange, type HalftimeChanges, type LiveRow,
} from '@/lib/engine-server/live';

// A match takes a few seconds to simulate, and bot matches due first are played before kick-off.
export const maxDuration = 300;

// Live match control. Managers ready up (kick-off needs both, or READY_LIMIT to run out while
// others in the game wait); the match then
// starts by itself. A manager is in one live match at a time, across all their games. Either manager can
// pause, play, change the speed and make half-time changes; any member's screen reports half-time and
// full-time when its clock gets there. All writes go through here.
// Every match of a matchday can be live at the same time; the next matchday waits for all of them.
//
// Team management: 'manage' holds the match for everyone and returns the
// manager's team as it will be at the next stoppage; 'change' puts a change in
// there, re-simulates the rest of the match and plays on; 'cancel' closes it.
//
// Injuries: a hurt player in a person's club is never replaced for them. 'injury' (from any screen whose
// clock gets there) holds the match, 'injury_sub' is that manager's choice, and 'injury_over' plays on
// without him when INJURY_LIMIT runs out.
//
// 'ht_prepare' plays the second half out with the changes a manager has on screen, so it is
// ready when they press Ready. It saves nothing and tells the browser nothing.
//
// POST { action: 'ready' | 'unready' | 'play' | 'pause' | 'speed' | 'halftime' | 'ht_prepare' | 'ht_ready' | 'finish'
//        | 'manage' | 'change' | 'cancel' | 'injury' | 'injury_sub' | 'injury_over', ... }

const err = (error: string, status = 409) => NextResponse.json({ error }, { status });

export async function POST(req: Request, ctx: RouteContext<'/api/fixtures/[id]/live'>) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { action?: string; speed?: string; vt?: number; change?: HalftimeChange | null; on?: string | null };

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
          // a clock that is on stays on: others in the game still wait for this match
          if (live) await update({ [`${side}_ready`]: false }, { phase: 'pregame' });
          return NextResponse.json({ ok: true });
        }
        const { data: game } = await admin.from('games').select('status').eq('id', fixture.game_id).single();
        if (game?.status === 'cancelled') return err('This game was cancelled');
        const mine = side === 'home' ? home : away;
        if ((mine.starting_xi ?? []).length !== 11) return err('Set your lineup first');
        const { data: busy } = await supabase.rpc('managers_elsewhere', { p_game_id: fixture.game_id });
        if ((busy as string[] | null)?.includes(uid)) return err('You are in another match. Finish it first');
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

        // someone wants to play: every match of the matchday that isn't ready yet is now on the clock
        await startMatchdayClock(admin, fixture.game_id, fixture.matchday);

        const { data: fresh } = await admin.from('live_matches').select('home_ready, away_ready, phase').eq('fixture_id', id).single();
        const homeOk = fresh!.home_ready || !human(home);
        const awayOk = fresh!.away_ready || !human(away);
        if (!homeOk || !awayOk) return NextResponse.json({ ok: true, waiting: true });

        if (!(await kickOffMatch(admin, fixture as FixtureRef))) return NextResponse.json({ ok: true });
        return NextResponse.json({ ok: true, started: true });
      }

      case 'play': {
        if (!side) return err('Only the two managers can start the match', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('The match is not running');
        if (!live.paused) return NextResponse.json({ ok: true });
        if (live.injury) return err('A substitution is being made');
        await update({ paused: false, paused_by: null, managing: null, anchor_at: iso(now + RESUME_COUNTDOWN * 1000) }, { paused: true });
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
          // once ready, what they confirmed stands ("Restart the match" sends no changes)
          if (side && body.change !== undefined && !cur[`ht_${side}_ready`]) changes[side] = body.change;
          homeOk = side === 'home' || cur.ht_home_ready || !human(home);
          awayOk = side === 'away' || cur.ht_away_ready || !human(away);
          saved = !side || await update({ ht_changes: changes, [`ht_${side}_ready`]: true }, { phase: 'halftime', [`ht_${other}_ready`]: cur[`ht_${other}_ready`] });
        }
        if (!saved) return err('Could not save your changes. Try again.');
        if (!(homeOk && awayOk) && !expired) return NextResponse.json({ ok: true, waiting: true });
        if (talksOn) addBotTalks(live, changes, human(home), human(away));
        // time ran out on a manager who isn't here: an assistant looks after their side
        if (!homeOk) changes.home = { ...(changes.home ?? {}), assistant: true };
        if (!awayOk) changes.away = { ...(changes.away ?? {}), assistant: true };
        await startSecondHalf(admin, fixture as FixtureRef, live, changes, now);
        return NextResponse.json({ ok: true, resumed: true });
      }

      case 'manage':
      case 'change':
      case 'cancel': {
        if (!side) return err('Only the two managers can change their team', 403);
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half')) return err('Team management is open while the match is being played. At half-time, use the team talk.');
        if (live.injury && body.action !== 'cancel') return err('Wait for the substitution first');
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
        delete change.forHurt;
        // hold every screen while the rest of the match is simulated again
        if (!live.paused) await update({ paused: true, paused_by: side, anchor_vt: vt, anchor_at: iso(now) }, { paused: false });
        const at = Math.max(vt, ...lastAts(live.changes, live.phase));
        const made = await makeChange(admin, fixture as FixtureRef, live, { at, half: live.phase === 'first_half' ? 1 : 2, side, change });
        if (typeof made === 'string') return err(made, 400);
        // play on, unless the other manager is holding the match
        const resume = !live.paused || live.paused_by === side || live.paused_by === null;
        const ok = await update({
          changes: made, managing: live.managing === side ? null : live.managing, anchor_vt: at,
          ...(resume ? { paused: false, paused_by: null, anchor_at: iso(Date.now() + RESUME_COUNTDOWN * 1000) } : { anchor_at: iso(Date.now()) }),
        }, { phase: live.phase });
        if (!ok) return err('The match moved on before the change went in');
        return NextResponse.json({ ok: true, at });
      }

      // A screen's clock reached a player going down whose manager has to choose a substitute.
      case 'injury': {
        if (!live || (live.phase !== 'first_half' && live.phase !== 'second_half') || live.injury) return NextResponse.json({ ok: true });
        const vt = Number(body.vt) || 0;
        const m = runMatch(live.home_sheet!, live.away_sheet!, Number(live.seed), allChanges(live.changes, live.ht_changes), live.engine_version ?? UNMARKED_LIVE_ENGINE, { stopAt: vt, cache: true });
        const e = openInjury(m.events, live.anchor_vt);
        if (!e || e.t! > vt) return NextResponse.json({ ok: true });
        const injury: InjuryHold = { side: e.team === 0 ? 'home' : 'away', id: e.players[0], t: e.t!, until: iso(Date.now() + INJURY_LIMIT * 1000), bench: availableSubs(m, e.team) };
        // just past the injury, so the clock doesn't stop for it again
        await update({ injury, paused: true, paused_by: null, managing: null, anchor_vt: injury.t + 0.01, anchor_at: iso(Date.now()) }, { phase: live.phase, anchor_at: live.anchor_at });
        return NextResponse.json({ ok: true });
      }

      // The manager's choice: who comes on, or nobody.
      case 'injury_sub': {
        const inj = live?.injury;
        if (!live || !inj) return err('The match has moved on. Use Team management to make the change.');
        if (side !== inj.side) return err('Only his manager can replace him', 403);
        if (inj.on) return NextResponse.json({ ok: true });
        const resumed = () => ({ injury: null, paused: false, paused_by: null, anchor_at: iso(Date.now() + RESUME_COUNTDOWN * 1000) });
        if (!body.on) {
          await update(resumed(), { anchor_at: live.anchor_at });
          return NextResponse.json({ ok: true });
        }
        if (!inj.bench.includes(body.on)) return err('He cannot come on', 400);
        // Claimed first, with time to play the rest of the match out, so the hold can't run out halfway.
        const claimed = iso(now);
        if (!(await update({ injury: { ...inj, on: body.on, until: iso(now + 30_000) }, anchor_at: claimed }, { anchor_at: live.anchor_at }))) return err('The match has moved on. Use Team management to make the change.');
        let made: TimedChange[] | string;
        try {
          made = await makeChange(admin, fixture as FixtureRef, live, { at: inj.t, half: live.phase === 'first_half' ? 1 : 2, side, change: { forHurt: { out: inj.id, in: body.on } } });
        } catch (e) {
          await update({ injury: inj }, { anchor_at: claimed });
          throw e;
        }
        if (typeof made === 'string') {
          await update({ injury: inj }, { anchor_at: claimed });
          return err(made, 400);
        }
        if (!(await update({ ...resumed(), changes: made }, { anchor_at: claimed }))) return err('The match moved on before the change went in');
        return NextResponse.json({ ok: true });
      }

      // Time ran out: his team plays on without him. Any screen can say so; the server's clock decides.
      case 'injury_over': {
        if (!live?.injury) return NextResponse.json({ ok: true });
        if (now < Date.parse(live.injury.until) + INJURY_GRACE * 1000) return err('There is still time to choose');
        await update({ injury: null, paused: false, paused_by: null, anchor_at: iso(now + RESUME_COUNTDOWN * 1000) }, { anchor_at: live.anchor_at });
        return NextResponse.json({ ok: true });
      }

      case 'finish': {
        if (!live || live.phase !== 'second_half') return NextResponse.json({ ok: true });
        if (now - Date.parse(live.phase_at) < 20_000) return err('Too early for full-time');
        const ended = await finishLive(admin, fixture as FixtureRef, now);
        if (ended === 'not stored') return err('Match not stored', 500);
        if (!ended) return NextResponse.json({ ok: true });
        return NextResponse.json({ ok: true, done: true });
      }
    }
    return err('Unknown action', 400);
  } catch (e) {
    console.error('live match action failed', body.action, e);
    return err('Something went wrong with the match', 500);
  }
}

/** Changes made in this half so far: a new one can't go in before them. */
function lastAts(changes: TimedChange[] | null | undefined, phase: string): number[] {
  const half = phase === 'first_half' ? 1 : 2;
  return (changes ?? []).filter((c) => c.at !== 'ht' && (c.half ?? 2) === half).map((c) => c.at as number);
}

/**
 * Adds a change to a match in play, plays the rest out again and stores its replay (and in the second
 * half its result). Returns every change made in play, or why this one can't go in.
 */
async function makeChange(admin: ReturnType<typeof createAdminClient>, fixture: FixtureRef, live: LiveRow, change: TimedChange): Promise<TimedChange[] | string> {
  const list = [...(live.changes ?? []), change];
  const next = { ...live, changes: list };
  const input = inputFromLive(next, change.half === 1 ? 'first' : 'final')!;
  const results: (string | null)[] = [];
  const sim = simulateReplay(input, results, true);
  // the new change is the last in-play one; in-play changes come first in the list
  const problem = results[list.length - 1];
  if (problem) return problem;
  if (results.length < list.length) return 'The match is over';
  await Promise.all([
    storeReplay(admin, fixture.game_id, fixture.id, input, sim),
    change.half === 2 ? storeMatch(admin, fixture, next, live.ht_changes ?? {}, sim.m) : null,
  ]);
  return list;
}
