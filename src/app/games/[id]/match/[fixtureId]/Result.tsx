'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { Loader, Crest, Icon, Sprite } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { asLook, type Look } from '@/lib/kit';
import { MatchList } from '../../Hub';
import { useRematch } from '../../useRematch';
import { CLUB_COLUMNS, FIXTURE_COLUMNS, isLive, LIVE_LITE, stageLabel, tablesFor, type Club, type Fixture, type Game, type LiveLite, type TableRow } from '../../types';

// The screen after full time: who won, and what it did to the table.
// A final, a 1v1 or the last game of a league ends on the trophy; a league
// or group match shows the table moving from before this matchday to after it.

type Hero = { club: Club | null; label: string; trophy: boolean };

export interface ResultData { game: Game; clubs: Club[]; fixtures: Fixture[]; looks: Map<string, Look | null>; lives?: LiveLite[] }

export function Result({ gameId, fixture, pair, userId, onBack, demo }: { gameId: string; fixture: Fixture; pair: [Club, Club]; userId: string; onBack: () => void; demo?: ResultData }) {
  const supabase = useMemo(() => createClient(), []);
  const [d, setD] = useState<ResultData | null>(demo ?? null);

  useEffect(() => {
    if (demo) return;
    let asked = 0;
    const load = async () => {
      const n = ++asked;
      const [{ data: g }, { data: cs }, { data: fs }, { data: lv }] = await Promise.all([
        supabase.from('games').select('*').eq('id', gameId).maybeSingle(),
        supabase.from('clubs').select(CLUB_COLUMNS).eq('game_id', gameId),
        supabase.from('fixtures').select(FIXTURE_COLUMNS).eq('game_id', gameId).order('matchday'),
        supabase.from('live_matches').select(LIVE_LITE).eq('game_id', gameId),
      ]);
      const clubs = (cs ?? []) as Club[];
      const owners = clubs.filter((c) => !c.is_bot && c.owner_id).map((c) => c.owner_id as string);
      const { data: ps } = owners.length ? await supabase.from('profiles').select('id, manager_look').in('id', owners) : { data: [] };
      const looks = new Map(clubs.map((c) => [c.id, c.is_bot || !c.owner_id ? asLook(c.manager_look) : asLook(ps?.find((p) => p.id === c.owner_id)?.manager_look)]));
      if (n === asked && g) setD({ game: g as Game, clubs, fixtures: (fs ?? []) as Fixture[], looks, lives: (lv ?? []) as LiveLite[] });
    };
    load();
    // the other matches of the matchday can still be going: the table moves again as they finish
    const ch = supabase
      .channel(`result:${fixture.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fixtures', filter: `game_id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_matches', filter: `game_id=eq.${gameId}` }, load)
      .subscribe();
    return () => { asked = -1; supabase.removeChannel(ch); };
    // demo data never changes for a mounted screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, gameId, fixture.id]);

  const again = useRematch(d?.game ?? null, d?.clubs ?? [], userId, !!demo);

  const [home, away] = pair;
  const hs = fixture.home_score ?? 0, as = fixture.away_score ?? 0;
  const winnerId = fixture.winner_club_id ?? (hs > as ? home.id : as > hs ? away.id : null);
  const winner = winnerId === home.id ? home : winnerId === away.id ? away : null;

  if (!d) return <Loader />;

  const { game, clubs, fixtures } = d;
  const table = fixture.stage === 'league' || fixture.stage === 'group';
  const open = fixtures.some((f) => f.status !== 'played');
  const lastDay = Math.max(...fixtures.filter((f) => f.stage === fixture.stage).map((f) => f.matchday));
  const seasonOver = !open && game.status === 'finished' && fixture.matchday === lastDay;

  // the table as it stood before this matchday, and after it
  const before = fixtures.map((f) => (f.matchday >= fixture.matchday && (f.stage === 'league' || f.stage === 'group') ? { ...f, status: 'scheduled' } : f));
  const after = fixtures.map((f) => (f.matchday > fixture.matchday && (f.stage === 'league' || f.stage === 'group') ? { ...f, status: 'scheduled' } : f));
  const title = (t: { title: string; rows: TableRow[] }) => t.rows.some((r) => r.club.id === home.id);
  const tBefore = tablesFor(clubs, before).find(title);
  const tAfter = tablesFor(clubs, after).find(title);

  let hero: Hero | null = null;
  if (fixture.stage === 'final') hero = { club: winner, label: 'Champions', trophy: true };
  else if (fixture.stage === 'semi') hero = { club: winner, label: 'Into the final', trophy: false };
  // a quick game is one match: level at full time is a draw, whatever the table order says
  else if (game.mode === 'quick') hero = { club: winner, label: winner ? 'Winner' : 'Draw', trophy: !!winner };
  else if (seasonOver && game.mode !== 'tournament') hero = { club: tAfter?.rows[0]?.club ?? null, label: 'Champions', trophy: true };
  else if (clubs.length === 2) hero = { club: winner, label: winner ? 'Winner' : 'Draw', trophy: !!winner };

  // a league or tournament is played again from its last match
  const quick = game.mode === 'quick';
  const canAgain = again.can && (quick || hero?.label === 'Champions');
  const myId = clubs.find((c) => c.owner_id === userId)?.id;
  const them = clubs.find((c) => c.id !== myId);
  const playing = fixtures.filter((f) => f.id !== fixture.id && isLive(d.lives?.find((l) => l.fixture_id === f.id)));
  const over = game.status === 'finished' || game.status === 'cancelled';
  const nextUp = fixtures.find((f) => f.status !== 'played' && (f.home_club_id === myId || f.away_club_id === myId));
  const showTable = table && tBefore && tAfter && clubs.length > 2;

  return (
    <div className="page res" style={{ maxWidth: 980 }}>
      <div className="res-score">
        <span className="lbl" style={{ color: 'var(--gold)' }}>{quick ? '' : `${stageLabel(fixture)} · `}Full-time</span>
        <div className="res-line">
          <span className="row res-side" style={{ justifyContent: 'flex-end' }}>
            <span className="px res-name">{home.name}</span>
            <Crest primary={home.primary_color} secondary={home.secondary_color} look={home.club_look} size={40} />
          </span>
          <span className="px res-num">{hs} – {as}</span>
          <span className="row res-side">
            <Crest primary={away.primary_color} secondary={away.secondary_color} look={away.club_look} size={40} />
            <span className="px res-name">{away.name}</span>
          </span>
        </div>
        {fixture.home_pens != null && <span className="mono" style={{ fontSize: 12 }}>{fixture.home_pens}–{fixture.away_pens} on penalties</span>}
      </div>

      {hero && <HeroPanel hero={hero} look={hero.club ? d.looks.get(hero.club.id) ?? null : null} pair={pair} mine={!!hero.club && hero.club.id === myId} delay={showTable ? 2.6 : 0.2} />}
      {showTable && <MovingTable before={tBefore.rows} after={tAfter.rows} title={tAfter.title} played={[home.id, away.id]} myId={myId} />}

      {playing.length > 0 && <MatchList title="Still being played" game={game} clubs={clubs} list={playing} lives={d.lives ?? []} />}

      {quick && again.asked && them && <p style={{ textAlign: 'center', fontWeight: 700, margin: 0 }} role="status">{them.name} want a rematch</p>}
      <div className="row" style={{ justifyContent: 'center', gap: 12 }}>
        <Link className={canAgain || !over ? 'btn large' : 'btn primary large'} href="/games"><Icon name="home" /> Home</Link>
        {canAgain && <button className="btn primary large" onClick={again.go} disabled={again.busy}><Icon name="ball" /> {quick ? (again.asked ? 'Accept rematch' : 'Rematch') : again.asked ? 'Join the next one' : 'Play again'}</button>}
        {!canAgain && !over && !quick && <Link className="btn primary large" href={`/games/${gameId}`}><Icon name="ball" /> {nextUp ? 'Next match' : game.mode === 'tournament' ? 'See the tournament' : 'See the table'}</Link>}
      </div>
      <div className="row" style={{ justifyContent: 'center' }}><button className="btn small ghost" onClick={onBack}><Icon name="play" size={12} /> Watch again</button></div>
      {again.error && <p role="alert" style={{ textAlign: 'center', color: 'var(--red)', margin: 0 }}>{again.error}</p>}
    </div>
  );
}

function HeroPanel({ hero, look, pair, mine, delay }: { hero: Hero; look: Look | null; pair: [Club, Club]; mine: boolean; delay: number }) {
  const c = hero.club;
  return (
    <section className="ko-arena res-hero" style={{ animationDelay: `${delay}s` }} aria-label={hero.label}>
      <div className="ko-shade" /><div className="ko-beam" />
      {hero.trophy && (
        <div className="res-confetti" aria-hidden>
          {Array.from({ length: 28 }, (_, i) => (
            <i key={i} style={{ left: `${(i * 37) % 100}%`, background: ['var(--gold)', 'var(--red)', 'var(--card)', c?.primary_color ?? 'var(--gold)'][i % 4], animationDelay: `${delay + ((i * 7) % 20) / 10}s`, animationDuration: `${2.4 + (i % 5) * 0.4}s` }} />
          ))}
        </div>
      )}
      <span className="lbl" style={{ color: 'var(--gold)', position: 'relative' }}>{mine && hero.label !== 'Draw' ? `${hero.label} · You` : hero.label}</span>
      {c ? (
        <div className="res-stage">
          <Figurine look={look} size={96} />
          {hero.trophy ? <Sprite src="trophy.png" w={112} h={128} alt="Trophy" style={{ animation: `res-lift .9s ${delay + 0.3}s both` }} /> : <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={96} />}
          {hero.trophy && <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={96} />}
        </div>
      ) : (
        <div className="res-stage">
          {pair.map((p) => <Crest key={p.id} primary={p.primary_color} secondary={p.secondary_color} look={p.club_look} size={96} />)}
        </div>
      )}
      <span className="px res-winner">{c ? c.name : 'Honours even'}</span>
    </section>
  );
}

const ROW_H = 48;

function MovingTable({ before, after, title, played, myId }: { before: TableRow[]; after: TableRow[]; title: string; played: string[]; myId?: string }) {
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMoved(true), 900);
    return () => clearTimeout(t);
  }, []);
  const pos = (rows: TableRow[], id: string) => rows.findIndex((r) => r.club.id === id);
  const rows = moved ? after : before;
  // Before anyone has played, the order is only alphabetical: no arrows on matchday 1,
  // and none for a club playing its first match.
  const anyPlayed = before.some((r) => r.p > 0);
  const arrows = (id: string) => moved && anyPlayed && (before.find((r) => r.club.id === id)?.p ?? 0) > 0;
  return (
    <section className="panel res-table" aria-label={title}>
      <div className="res-tr res-th">
        <span>#</span><span>{title}</span><span className="num">P</span><span className="num">GD</span><span className="num">Pts</span><span />
      </div>
      <div style={{ position: 'relative', height: ROW_H * after.length }}>
        {after.map((a) => {
          const id = a.club.id;
          const r = rows.find((x) => x.club.id === id)!;
          const from = pos(before, id), to = pos(after, id);
          const at = moved ? to : from;
          const shift = from - to;
          const gd = r.gf - r.ga;
          return (
            <div key={id} className={`res-tr${played.includes(id) ? ' hit' : ''}${id === myId ? ' me' : ''}${moved && shift ? ' moving' : ''}`}
              style={{ transform: `translateY(${at * ROW_H}px)`, zIndex: played.includes(id) ? 2 : 1 }}>
              <span className="mono">{at + 1}</span>
              <span className="row" style={{ gap: 10, flexWrap: 'nowrap', minWidth: 0 }}>
                <Crest primary={a.club.primary_color} secondary={a.club.secondary_color} look={a.club.club_look} size={22} />
                <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.club.name}</span>
              </span>
              <span className="num">{r.p}</span>
              <span className="num">{gd > 0 ? '+' : ''}{gd}</span>
              <span className={`num${moved && played.includes(id) ? ' res-pop' : ''}`}>{r.pts}</span>
              <span className="res-move">
                {arrows(id) && shift > 0 && <span style={{ color: 'var(--pitch)' }}>▲{shift}</span>}
                {arrows(id) && shift < 0 && <span style={{ color: 'var(--red)' }}>▼{-shift}</span>}
                {arrows(id) && shift === 0 && played.includes(id) && <span style={{ color: 'var(--ink-2)' }}>–</span>}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

