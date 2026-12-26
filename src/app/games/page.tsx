'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { asLook, type Look } from '@/lib/kit';
import { HomeView } from './HomeView';
import { Loader } from '@/components/ui';
import { dayOf, type DailyRow } from '@/lib/first/daily';
import { stopCounting } from '@/lib/first/steps';
import { opened } from './opened';
import { useActiveGames } from '@/lib/hooks/useActiveGames';
import { buildHome, type HClub, type HDare, type HFixture, type HGame, type HMatch, type HomeModel, type HProfile } from './home-model';

const CLUB = 'id, game_id, name, short_code, owner_id, is_bot, manager_name, manager_look, draft_position, primary_color, secondary_color, club_look, formation, mentality, tactics, created_at';
const GAME = 'id, name, mode, status, lobby_code, max_players, squad_size, pick_no, pick_deadline, created_at, started_at, rematch_id';
const FIX = 'id, game_id, matchday, home_club_id, away_club_id, status, home_score, away_score, stage, group_label, home_pens, away_pens, winner_club_id, played_at';

// Signed-in home: up next, my games, my manager, stats and trophies.
// New accounts create their manager first.
export default function Home() {
  const userId = useRequireUser();
  const router = useRouter();
  const [me, setMe] = useState<{ name: string; look: Look | null; philosophy: string | null; staff: boolean } | null>(null);
  const [model, setModel] = useState<HomeModel | null>(null);

  // read again when one of my games ends or a new one starts
  const active = useActiveGames('/games');
  const going = active?.data.games.map((g) => g.id).sort().join() ?? null;

  useEffect(() => {
    if (!userId) return;
    let gone = false;
    const sb = createClient();
    stopCounting();
    const show = (m: HomeModel) => { if (!gone) setModel(m); };
    (async () => {
      const { data: prof } = await sb.from('profiles').select('display_name, manager_look, philosophy, is_staff').eq('id', userId).maybeSingle();
      const look = asLook(prof?.manager_look);
      if (!look) return router.replace('/manager?next=/games');
      setMe({ name: prof?.display_name ?? 'Manager', look, philosophy: prof?.philosophy ?? null, staff: !!prof?.is_staff });

      const day = dayOf(Date.now());
      const [{ data: mine }, { data: played }, { data: daily }, { data: again }] = await Promise.all([
        sb.from('clubs').select(CLUB).eq('owner_id', userId), sb.rpc('my_dares'), sb.rpc('daily_table', { p_day: day }), sb.rpc('open_rematches'),
      ]);
      const table = (daily ?? []) as DailyRow[];
      // (the same club on both sides is you trying your own dare)
      const dares = ((played ?? []) as HDare[]).filter((d) => !opened.has(d.code) && d.card.clubs[0].name !== d.card.clubs[1].name);
      const ids = [...new Set((mine ?? []).map((c) => c.game_id))];
      if (!ids.length) return show(buildHome(userId, [], [], [], [], [], [], dares, day, table));
      const [g, c, f, m] = await Promise.all([
        sb.from('games').select(GAME).in('id', ids),
        sb.from('clubs').select(CLUB).in('game_id', ids),
        sb.from('fixtures').select(FIX).in('game_id', ids),
        sb.from('matches').select('fixture_id, stats, hf:home_sheet->>formation, af:away_sheet->>formation, hm:home_sheet->>mentality, am:away_sheet->>mentality, ht:home_sheet->tactics, at:away_sheet->tactics').in('game_id', ids),
      ]);
      const owners = [...new Set((c.data ?? []).map((x) => x.owner_id).filter(Boolean))] as string[];
      const { data: profs } = await sb.from('profiles').select('id, display_name, manager_look').in('id', owners);
      show(buildHome(userId, (mine ?? []) as HClub[], (g.data ?? []) as HGame[], (c.data ?? []) as HClub[], (f.data ?? []) as HFixture[], (m.data ?? []) as HMatch[], (profs ?? []) as HProfile[], dares, day, table, (again ?? []) as string[]));
    })();
    return () => { gone = true; };
  }, [userId, router, going]);

  if (!me || !userId) return <><div className="home-wrap" /><Loader /></>;
  return <HomeView name={me.name} look={me.look} philosophy={me.philosophy} model={model} active={active?.data ?? null} userId={userId} staff={me.staff} />;
}
