import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { buildSheet, type ClubRow, type FootballerRow } from '@/lib/engine-server/sheet';
import { ENGINE_VERSION, newSeed, simulate } from '@/lib/engine-server/run';
import { shootout } from '@/lib/engine-server/penalties';

// Plays a fixture on the server so nobody can tamper with the result.
// Any manager in the game can trigger it; replaying returns the stored match.
export async function POST(_req: Request, ctx: RouteContext<'/api/fixtures/[id]/play'>) {
  const { id } = await ctx.params;

  // 1. who is asking, and can they see this fixture? (RLS: members only)
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const { data: fixture } = await supabase
    .from('fixtures')
    .select('id, game_id, matchday, home_club_id, away_club_id, status, stage')
    .eq('id', id)
    .maybeSingle();
  if (!fixture) return NextResponse.json({ error: 'Fixture not found' }, { status: 404 });

  const admin = createAdminClient();

  const { data: existing } = await admin.from('matches').select('*').eq('fixture_id', id).maybeSingle();
  if (existing) return NextResponse.json({ match: existing, replay: true });

  // 2. earlier matchdays must be played first
  const { count: earlier } = await admin
    .from('fixtures')
    .select('id', { count: 'exact', head: true })
    .eq('game_id', fixture.game_id)
    .lt('matchday', fixture.matchday)
    .neq('status', 'played');
  if (earlier) return NextResponse.json({ error: 'Play the earlier matchdays first' }, { status: 409 });

  // 3. claim the fixture so two clicks can't both simulate it
  const { data: claimed } = await admin
    .from('fixtures')
    .update({ status: 'playing' })
    .eq('id', id)
    .eq('status', 'scheduled')
    .select('id')
    .maybeSingle();
  if (!claimed) return NextResponse.json({ error: 'This match is already being played' }, { status: 409 });

  try {
    const sheets = await Promise.all(
      [fixture.home_club_id, fixture.away_club_id].map(async (clubId) => {
        const { data: club, error } = await admin
          .from('clubs')
          .select('id, name, short_code, formation, starting_xi, bench, mentality, tactics, philosophy')
          .eq('id', clubId)
          .single();
        if (error) throw error;
        const { data: picks, error: e2 } = await admin
          .from('draft_picks')
          .select('footballers (id, name, short_name, nation, roles, attrs, form, splits, spells, kit_number)')
          .eq('club_id', clubId);
        if (e2) throw e2;
        const squad = (picks ?? []).map((p) => p.footballers as unknown as FootballerRow);
        return buildSheet(club as ClubRow, squad);
      }),
    );

    const seed = newSeed();
    const result = simulate(sheets[0], sheets[1], seed);
    const [hs, as] = result.score;
    const knockout = fixture.stage === 'semi' || fixture.stage === 'final';
    const pens = knockout && hs === as ? shootout(sheets[0], sheets[1], seed) : null;
    const winner =
      hs > as || (pens && pens.score[0] > pens.score[1]) ? fixture.home_club_id
      : as > hs || (pens && pens.score[1] > pens.score[0]) ? fixture.away_club_id
      : null;

    const match = {
      fixture_id: id,
      game_id: fixture.game_id,
      seed,
      engine_version: ENGINE_VERSION,
      home_sheet: sheets[0],
      away_sheet: sheets[1],
      home_score: hs,
      away_score: as,
      home_pens: pens?.score[0] ?? null,
      away_pens: pens?.score[1] ?? null,
      events: result.events,
      stats: pens ? { ...result.stats, shootout: pens.kicks } : result.stats,
      player_lines: result.playerLines,
    };
    const { error: insErr } = await admin.from('matches').insert(match);
    if (insErr) throw insErr;
    await admin
      .from('fixtures')
      .update({
        status: 'played',
        home_score: hs,
        away_score: as,
        home_pens: pens?.score[0] ?? null,
        away_pens: pens?.score[1] ?? null,
        winner_club_id: winner,
        played_at: new Date().toISOString(),
      })
      .eq('id', id);

    // round complete: create the next knockout round, or end the game
    const { error: advErr } = await admin.rpc('advance_game', { p_game_id: fixture.game_id });
    if (advErr) console.error('advance_game failed', advErr);

    return NextResponse.json({ match });
  } catch (err) {
    await admin.from('fixtures').update({ status: 'scheduled' }).eq('id', id).eq('status', 'playing');
    console.error('match failed', err);
    return NextResponse.json({ error: 'The match could not be simulated' }, { status: 500 });
  }
}
