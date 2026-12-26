'use client';
import Link from 'next/link';
import { Crest, Icon } from '@/components/ui';
import { isLive, stageLabel, tablesFor, type Club, type Fixture, type Game, type LiveLite, type TableRow } from './types';
import type { MatchLines } from './GameRoom';
import { useLiveScore } from '@/lib/hooks/useLiveScore';

const FORM_BG = { W: 'var(--pitch)', D: 'var(--ink-2)', L: 'var(--red)' } as const;

function Form({ form }: { form: TableRow['form'] }) {
  return (
    <span style={{ display: 'inline-flex', gap: 3 }}>
      {form.map((r, i) => (
        <span key={i} style={{ width: 18, height: 18, borderRadius: 2, background: FORM_BG[r], color: 'var(--on-red)', fontFamily: 'var(--label)', fontSize: 9, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{r}</span>
      ))}
    </span>
  );
}

function Standings({ title, rows, myClub, compact }: { title: string; rows: TableRow[]; myClub?: Club; compact?: boolean }) {
  return (
    <section className="panel" style={{ overflow: 'hidden' }} aria-label={title}>
      <table className="t">
        <thead>
          <tr>
            <th style={{ width: 36 }}>#</th><th>{title}</th><th className="num">P</th>
            {!compact && <><th className="num">W</th><th className="num">D</th><th className="num">L</th></>}
            <th className="num">GD</th><th className="num">Pts</th>{!compact && <th>Form</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.club.id} className={r.club.id === myClub?.id ? 'me' : undefined}>
              <td className="mono">{i + 1}</td>
              <td>
                <span className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                  <Crest primary={r.club.primary_color} secondary={r.club.secondary_color} look={r.club.club_look} size={22} />
                  <span style={{ fontWeight: 700 }}>{r.club.name}</span>
                </span>
              </td>
              <td className="num mono" style={{ fontSize: 14 }}>{r.p}</td>
              {!compact && <><td className="num mono" style={{ fontSize: 14 }}>{r.w}</td><td className="num mono" style={{ fontSize: 14 }}>{r.d}</td><td className="num mono" style={{ fontSize: 14 }}>{r.l}</td></>}
              <td className="num mono" style={{ fontSize: 14 }}>{r.gf - r.ga > 0 ? '+' : ''}{r.gf - r.ga}</td>
              <td className="num">{r.pts}</td>
              {!compact && <td><Form form={r.form} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function FixtureRow({ game, f, clubs, next, myClub, live, onKickOff }: {
  game: Game; f: Fixture; clubs: Map<string, Club>; next?: number; myClub?: Club; live?: LiveLite; onKickOff?: () => void;
}) {
  const h = clubs.get(f.home_club_id);
  const a = clubs.get(f.away_club_id);
  const played = f.status === 'played';
  const playable = f.status === 'scheduled' && f.matchday === next;
  const mine = !!myClub && (f.home_club_id === myClub.id || f.away_club_id === myClub.id);
  const onAir = isLive(live);
  const now = useLiveScore(onAir ? f.id : null, game.id === 'demo-game');
  const won = (id: string) => played && f.winner_club_id === id;
  const href = `/games/${game.id}/match/${f.id}`;
  const cls = ['fx-row', mine && 'mine', onAir && 'live'].filter(Boolean).join(' ');
  const side = (c: Club | undefined, id: string, home: boolean) => (
    <span className={`fx-side${home ? ' home' : ''}`} style={{ fontWeight: won(id) ? 800 : 600 }}>
      {home && <span className="fx-name">{c?.name}</span>}
      {c && <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={20} />}
      {!home && <span className="fx-name">{c?.name}</span>}
      {c && c.id === myClub?.id && <span className="tag fx-you">You</span>}
    </span>
  );
  return (
    <div className={cls}>
      {side(h, f.home_club_id, true)}
      <span className="fx-mid">
        {played ? (
          <>
            <span className="px" style={{ fontSize: 20 }}>{f.home_score} – {f.away_score}</span>
            {f.home_pens != null && <span className="mono muted" style={{ display: 'block', fontSize: 10 }}>{f.home_pens}–{f.away_pens} pens</span>}
          </>
        ) : onAir ? (
          <>
            {now && <span className="px" style={{ display: 'block', fontSize: 20 }}>{now.score[0]} – {now.score[1]}</span>}
            <span className="live-dot lbl">{now?.minute ?? 'Live'}</span>
          </>
        )
          : <span className="lbl">{f.status === 'playing' ? 'Playing' : 'v'}</span>}
      </span>
      {side(a, f.away_club_id, false)}
      <span className="fx-act">
        {played && <Link className="btn small" href={href}><Icon name="play" size={12} /> Watch</Link>}
        {onAir && <Link className="btn primary small" href={href}><Icon name="play" size={12} /> Watch live</Link>}
        {playable && !onAir && (mine && onKickOff
          ? <button className="btn dark small" onClick={onKickOff}><Icon name="ball" size={12} /> Kick-off</button>
          : <span className="lbl">Not started</span>)}
      </span>
    </div>
  );
}

/** A short list of matches being played or still to come, e.g. the rest of a matchday. */
export function MatchList({ title, game, clubs, list, myClub, lives }: { title: string; game: Game; clubs: Club[]; list: Fixture[]; myClub?: Club; lives: LiveLite[] }) {
  const liveBy = new Map(lives.map((l) => [l.fixture_id, l]));
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  return (
    <section className="panel" style={{ overflow: 'hidden' }} aria-label={title}>
      <div className="panel-head"><span className="lbl">{title}</span></div>
      {list.map((f) => <FixtureRow key={f.id} game={game} f={f} clubs={clubById} next={f.matchday} myClub={myClub} live={liveBy.get(f.id)} />)}
    </section>
  );
}

export function FixtureList({ game, clubs, fixtures, myClub, lives, onKickOff }: { game: Game; clubs: Club[]; fixtures: Fixture[]; myClub?: Club; lives: LiveLite[]; onKickOff: () => void }) {
  const liveBy = new Map(lives.map((l) => [l.fixture_id, l]));
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const next = fixtures.find((f) => f.status !== 'played')?.matchday;
  const days = [...new Set(fixtures.map((f) => `${f.stage}:${f.group_label}:${f.matchday}`))];
  return (
    <section className="panel" aria-label="Fixtures">
      <div className="panel-head"><span className="lbl">Fixtures</span></div>
      {days.map((d) => {
        const list = fixtures.filter((f) => `${f.stage}:${f.group_label}:${f.matchday}` === d);
        const current = list.some((f) => f.status !== 'played') && list[0].matchday === next;
        return (
          <div key={d}>
            <div className="row" style={{ padding: '8px 16px', background: current ? 'var(--ink)' : 'var(--ground-2)', color: current ? 'var(--ground)' : undefined, justifyContent: 'space-between' }}>
              <span className="lbl" style={{ color: 'inherit' }}>{stageLabel(list[0])}</span>
              {current && <span className="lbl" style={{ color: 'var(--gold)' }}>Next</span>}
            </div>
            {list.map((f) => (
              <FixtureRow key={f.id} game={game} f={f} clubs={clubById} next={next} myClub={myClub} live={liveBy.get(f.id)} onKickOff={onKickOff} />
            ))}
          </div>
        );
      })}
    </section>
  );
}

interface PStat { id: string; name: string; club?: Club; apps: number; goals: number; assists: number; shots: number; xg: number; ratingSum: number; rated: number }

function StatCard({ title, rows, value, fmt = (v) => String(v) }: { title: string; rows: PStat[]; value: (s: PStat) => number; fmt?: (v: number) => string }) {
  const top = rows.filter((r) => value(r) > 0).sort((a, b) => value(b) - value(a) || b.apps - a.apps).slice(0, 5);
  return (
    <section className="panel" aria-label={title}>
      <div className="panel-head"><span className="lbl">{title}</span></div>
      {top.length ? top.map((s, i) => (
        <div key={s.id} className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
          <span className="mono" style={{ width: 16 }}>{i + 1}</span>
          {s.club && <Crest primary={s.club.primary_color} secondary={s.club.secondary_color} look={s.club.club_look} size={18} />}
          <span style={{ flex: 1, minWidth: 0, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
          <span className="mono muted" style={{ fontSize: 11 }}>{s.apps} apps</span>
          <span className="px" style={{ fontSize: 20, minWidth: 40, textAlign: 'right' }}>{fmt(value(s))}</span>
        </div>
      )) : <div className="pad"><div className="empty">No matches yet</div></div>}
    </section>
  );
}

export function TableTab({ game, clubs, fixtures, matches, lives, myClub, onKickOff }: { onKickOff: () => void; game: Game; clubs: Club[]; fixtures: Fixture[]; matches: MatchLines[]; lives: LiveLite[]; myClub?: Club }) {
  const tables = tablesFor(clubs, fixtures);
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const fixtureById = new Map(fixtures.map((f) => [f.id, f]));
  const players = new Map<string, PStat>();
  const team = new Map<string, { p: number; gf: number; ga: number; cs: number; xg: number; shots: number }>(clubs.map((c) => [c.id, { p: 0, gf: 0, ga: 0, cs: 0, xg: 0, shots: 0 }]));
  for (const f of fixtures) {
    if (f.status !== 'played' || f.home_score == null || f.away_score == null) continue;
    const h = team.get(f.home_club_id), a = team.get(f.away_club_id);
    if (h) { h.p++; h.gf += f.home_score; h.ga += f.away_score; if (f.away_score === 0) h.cs++; }
    if (a) { a.p++; a.gf += f.away_score; a.ga += f.home_score; if (f.home_score === 0) a.cs++; }
  }
  for (const m of matches) {
    const f = fixtureById.get(m.fixture_id);
    if (f?.status !== 'played') continue;
    for (const l of m.player_lines ?? []) {
      if (!l.minutes && l.rating == null) continue;
      const clubId = l.team === 0 ? f.home_club_id : f.away_club_id;
      const s = players.get(l.id) ?? { id: l.id, name: l.name, club: clubById.get(clubId), apps: 0, goals: 0, assists: 0, shots: 0, xg: 0, ratingSum: 0, rated: 0 };
      s.apps++; s.goals += l.goals; s.assists += l.assists; s.shots += l.shots ?? 0; s.xg += l.xg ?? 0;
      if (l.rating != null) { s.ratingSum += l.rating; s.rated++; }
      players.set(l.id, s);
      const t = team.get(clubId);
      if (t) { t.xg += l.xg ?? 0; t.shots += l.shots ?? 0; }
    }
  }
  const rows = [...players.values()];
  const most = Math.max(0, ...rows.map((r) => r.apps));
  const regulars = rows.filter((r) => r.rated >= Math.max(1, Math.ceil(most / 2)));
  const teamRows = [...team.entries()].map(([id, t]) => ({ club: clubById.get(id)!, ...t })).filter((t) => t.club)
    .sort((a, b) => b.gf - a.gf || a.ga - b.ga);

  return (
    <div className="page">
      <div className="stack" style={{ gap: 24 }}>
        {tables.map((t) => <Standings key={t.title} title={t.title} rows={t.rows} myClub={myClub} />)}
        <FixtureList game={game} clubs={clubs} fixtures={fixtures} myClub={myClub} lives={lives} onKickOff={onKickOff} />
        <div className="stat-grid">
          <StatCard title="Top scorers" rows={rows} value={(s) => s.goals} />
          <StatCard title="Assists" rows={rows} value={(s) => s.assists} />
          <StatCard title="Average rating" rows={regulars} value={(s) => s.ratingSum / s.rated} fmt={(v) => v.toFixed(2)} />
          <StatCard title="Goal involvements" rows={rows} value={(s) => s.goals + s.assists} />
          <StatCard title="Shots" rows={rows} value={(s) => s.shots} />
          <StatCard title="Expected goals" rows={rows} value={(s) => s.xg} fmt={(v) => v.toFixed(1)} />
        </div>
        <section className="panel" style={{ overflow: 'hidden' }} aria-label="Team stats">
          <table className="t">
            <thead><tr><th>Team stats</th><th className="num">P</th><th className="num">GF</th><th className="num">GA</th><th className="num">Clean sheets</th><th className="num">Shots</th><th className="num">xG</th></tr></thead>
            <tbody>
              {teamRows.map((t) => (
                <tr key={t.club.id} className={t.club.id === myClub?.id ? 'me' : undefined}>
                  <td><span className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><Crest primary={t.club.primary_color} secondary={t.club.secondary_color} look={t.club.club_look} size={22} /><span style={{ fontWeight: 700 }}>{t.club.name}</span></span></td>
                  <td className="num mono">{t.p}</td><td className="num mono">{t.gf}</td><td className="num mono">{t.ga}</td><td className="num mono">{t.cs}</td><td className="num mono">{t.shots}</td><td className="num mono">{t.xg.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
