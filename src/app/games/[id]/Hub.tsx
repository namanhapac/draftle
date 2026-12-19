'use client';
import Link from 'next/link';
import { Crest, Icon, Sprite } from '@/components/ui';
import { isLive, stageLabel, tablesFor, type Club, type Fixture, type Game, type LiveLite, type TableRow } from './types';
import type { MatchLines } from './GameRoom';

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

export function FixtureRow({ game, f, clubs, next, myClub, live }: { game: Game; f: Fixture; clubs: Map<string, Club>; next?: number; myClub?: Club; live?: LiveLite }) {
  const h = clubs.get(f.home_club_id);
  const a = clubs.get(f.away_club_id);
  const played = f.status === 'played';
  const playable = f.status === 'scheduled' && f.matchday === next;
  const mine = myClub && (f.home_club_id === myClub.id || f.away_club_id === myClub.id);
  const won = (id: string) => played && f.winner_club_id === id;
  return (
    <div className="row" style={{ padding: '10px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 12, background: mine ? '#f3d9c4' : undefined }}>
      <span className="row" style={{ flex: 1, justifyContent: 'flex-end', gap: 8, flexWrap: 'nowrap', minWidth: 0, fontWeight: won(f.home_club_id) ? 800 : 600 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h?.name}</span>
        {h && <Crest primary={h.primary_color} secondary={h.secondary_color} look={h.club_look} size={20} />}
      </span>
      <span style={{ width: 92, textAlign: 'center', flexShrink: 0 }}>
        {played ? (
          <>
            <span className="px" style={{ fontSize: 20 }}>{f.home_score} – {f.away_score}</span>
            {f.home_pens != null && <span className="mono muted" style={{ display: 'block', fontSize: 10 }}>{f.home_pens}–{f.away_pens} pens</span>}
          </>
        ) : <span className="lbl" style={isLive(live) ? { color: 'var(--red)' } : undefined}>{isLive(live) ? 'Live' : f.status === 'playing' ? 'Playing' : 'v'}</span>}
      </span>
      <span className="row" style={{ flex: 1, gap: 8, flexWrap: 'nowrap', minWidth: 0, fontWeight: won(f.away_club_id) ? 800 : 600 }}>
        {a && <Crest primary={a.primary_color} secondary={a.secondary_color} look={a.club_look} size={20} />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a?.name}</span>
      </span>
      <span style={{ width: 96, textAlign: 'right', flexShrink: 0 }}>
        {played && <Link className="btn small" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={12} /> Watch</Link>}
        {isLive(live) && <Link className="btn primary small" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={12} /> Watch live</Link>}
        {playable && !isLive(live) && <Link className="btn small" href={`/games/${game.id}/match/${f.id}`}><Icon name="ball" size={12} /> {mine ? 'Match' : 'Watch'}</Link>}
      </span>
    </div>
  );
}

function progressLabel(game: Game, fixtures: Fixture[]) {
  if (game.status === 'finished') return 'Finished';
  const nextF = fixtures.find((f) => f.status !== 'played');
  if (!nextF) return '';
  if (nextF.stage === 'semi' || nextF.stage === 'final') return stageLabel(nextF);
  const days = Math.max(...fixtures.filter((f) => f.stage === nextF.stage).map((f) => f.matchday));
  return `Matchday ${nextF.matchday} of ${days}`;
}

export function Hub({ game, clubs, fixtures, matches, lives, myClub, squadSize, onTab, onKickOff }: {
  game: Game; clubs: Club[]; fixtures: Fixture[]; matches: MatchLines[]; lives: LiveLite[]; myClub?: Club; squadSize: number;
  onTab: (t: 'squad' | 'table') => void; onKickOff: (fixtureId: string) => Promise<void>;
}) {
  const liveBy = new Map(lives.map((l) => [l.fixture_id, l]));
  const liveNow = fixtures.find((f) => isLive(liveBy.get(f.id)));
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const tables = tablesFor(clubs, fixtures);
  const next = fixtures.find((f) => f.status !== 'played')?.matchday;
  const myNext = myClub && fixtures.find((f) => f.status !== 'played' && (f.home_club_id === myClub.id || f.away_club_id === myClub.id));
  const final = fixtures.find((f) => f.stage === 'final' && f.status === 'played');
  const champion = game.status === 'finished' ? (final ? clubById.get(final.winner_club_id ?? '') : tables[0].rows[0]?.club) : undefined;

  // Golden boot: goals from every stored match ledger.
  const fixtureById = new Map(fixtures.map((f) => [f.id, f]));
  const scorers = new Map<string, { name: string; club?: Club; goals: number; assists: number }>();
  for (const m of matches) {
    const f = fixtureById.get(m.fixture_id);
    if (f?.status !== 'played') continue; // a live match's goals count once it ends
    for (const l of m.player_lines ?? []) {
      if (!l.goals && !l.assists) continue;
      const club = f ? clubById.get(l.team === 0 ? f.home_club_id : f.away_club_id) : undefined;
      const s = scorers.get(l.id) ?? { name: l.name, club, goals: 0, assists: 0 };
      s.goals += l.goals; s.assists += l.assists;
      scorers.set(l.id, s);
    }
  }
  const boot = [...scorers.values()].filter((s) => s.goals > 0).sort((a, b) => b.goals - a.goals || b.assists - a.assists).slice(0, 5);

  return (
    <div className="page">
      {champion && (
        <section className="panel dark" style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '20px 28px', marginBottom: 28, flexWrap: 'wrap' }}>
          <Sprite src="trophy.png" w={72} h={72} alt="Trophy" />
          <Crest primary={champion.primary_color} secondary={champion.secondary_color} look={champion.club_look} size={56} />
          <div>
            <div className="lbl" style={{ color: 'var(--gold)' }}>Champions</div>
            <div className="px" style={{ fontSize: 40, lineHeight: 1 }}>{champion.name}</div>
          </div>
        </section>
      )}
      {liveNow && (() => {
        const h = clubById.get(liveNow.home_club_id)!, a = clubById.get(liveNow.away_club_id)!;
        return (
          <section className="panel dark" style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 20px', marginBottom: 24, flexWrap: 'wrap' }} aria-label="Live now">
            <span className="tag" style={{ background: 'var(--red)' }}>Live now</span>
            <Crest primary={h.primary_color} secondary={h.secondary_color} look={h.club_look} size={24} />
            <span className="px" style={{ fontSize: 20 }}>{h.name} v {a.name}</span>
            <Crest primary={a.primary_color} secondary={a.secondary_color} look={a.club_look} size={24} />
            <Link className="btn primary small" style={{ marginLeft: 'auto' }} href={`/games/${game.id}/match/${liveNow.id}`}><Icon name="play" size={12} /> Watch live</Link>
          </section>
        );
      })()}
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <h1 className="title">{game.name}</h1>
        <span className="tag" style={{ fontSize: 12, padding: '6px 10px' }}>{progressLabel(game, fixtures)}</span>
      </div>
      <div className="grid-main">
        <div className="stack" style={{ gap: 24 }}>
          {game.mode === 'quick' ? (() => {
            const f = fixtures[0];
            if (!f) return null;
            const h = clubById.get(f.home_club_id), a = clubById.get(f.away_club_id);
            if (!h || !a) return null;
            const played = f.status === 'played';
            return (
              <section className="panel" aria-label="The match" style={{ overflow: 'hidden' }}>
                <div className="panel-head"><span className="lbl">The match</span><span className="lbl" style={{ color: played ? 'var(--pitch)' : 'var(--red)' }}>{played ? 'Full time' : isLive(liveBy.get(f.id)) ? 'Live' : 'Kick-off'}</span></div>
                <div className="row" style={{ justifyContent: 'center', gap: 32, padding: '36px 18px', flexWrap: 'nowrap', background: 'repeating-linear-gradient(90deg, var(--pitch) 0 30px, #186444 30px 60px)', color: 'var(--card)' }}>
                  {[h, a].map((c, i) => (
                    <div key={c.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 160, order: i * 2 }}>
                      <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={72} />
                      <span className="px" style={{ fontSize: 20, textAlign: 'center' }}>{c.name}</span>
                    </div>
                  ))}
                  <span className="px" style={{ fontSize: played ? 48 : 36, color: 'var(--gold)', order: 1, whiteSpace: 'nowrap' }}>{played ? `${f.home_score}–${f.away_score}` : 'VS'}</span>
                </div>
                {played && <div className="row" style={{ justifyContent: 'center', padding: 14 }}><Link className="btn" href={`/games/${game.id}/match/${f.id}`}><Icon name="play" size={12} /> Watch again</Link></div>}
              </section>
            );
          })() : (
            <>
              {tables.map((t) => <Standings key={t.title} title={t.title} rows={t.rows} myClub={myClub} />)}
              <FixtureList game={game} clubs={clubs} fixtures={fixtures} myClub={myClub} lives={lives} />
            </>
          )}
        </div>

        <aside className="stack" style={{ gap: 20 }}>
          {myNext && (() => {
            const h = clubById.get(myNext.home_club_id)!;
            const a = clubById.get(myNext.away_club_id)!;
            const ready = myNext.matchday === next;
            const lv = liveBy.get(myNext.id);
            const home = myNext.home_club_id === myClub?.id;
            const meReady = !!lv && (home ? lv.home_ready : lv.away_ready);
            const themReady = !!lv && (home ? lv.away_ready : lv.home_ready);
            const lineupSet = (myClub?.starting_xi?.length ?? 0) === 11;
            const blocked = !!liveNow && liveNow.id !== myNext.id;
            return (
              <section className="panel dark" aria-label="Next match">
                <div className="panel-head" style={{ borderColor: '#3a3e40' }}>
                  <span className="lbl" style={{ color: 'var(--muted)' }}>Next match</span>
                  <span className="lbl" style={{ color: 'var(--gold)' }}>{stageLabel(myNext)}</span>
                </div>
                <div className="row" style={{ justifyContent: 'space-around', padding: '22px 12px', flexWrap: 'nowrap' }}>
                  {[h, a].map((c, i) => (
                    <div key={c.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 110, order: i * 2 }}>
                      <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={48} />
                      <span style={{ fontWeight: 700, textAlign: 'center', fontSize: 13 }}>{c.name}</span>
                    </div>
                  ))}
                  <span className="px" style={{ fontSize: 26, color: 'var(--red-l)', order: 1 }}>VS</span>
                </div>
                <div className="stack" style={{ gap: 10, padding: '0 16px 16px' }}>
                  <button className="btn full" onClick={() => onTab('squad')} disabled={squadSize < 11}><Icon name="shirt" /> Set lineup</button>
                  {ready && (isLive(lv) ? (
                    <Link className="btn primary full" href={`/games/${game.id}/match/${myNext.id}`}><Icon name="play" /> Back to the match</Link>
                  ) : meReady ? (
                    <Link className="btn full" href={`/games/${game.id}/match/${myNext.id}`}><Icon name="clock" /> Waiting for the other manager</Link>
                  ) : (
                    <button className="btn primary full" disabled={!lineupSet || blocked} onClick={() => onKickOff(myNext.id)}>
                      <Icon name="ball" /> {themReady ? 'Confirm kick-off' : 'Kick off'}
                    </button>
                  ))}
                  {ready && themReady && !meReady && !isLive(lv) && <span style={{ fontSize: 13, color: 'var(--gold)', textAlign: 'center' }}>{clubById.get(home ? myNext.away_club_id : myNext.home_club_id)?.name} is ready to kick off</span>}
                  {ready && !lineupSet && <span className="muted" style={{ fontSize: 13, textAlign: 'center' }}>Set your lineup to kick off</span>}
                  {ready && blocked && <span className="muted" style={{ fontSize: 13, textAlign: 'center' }}>Another match is live. Kick off when it ends.</span>}
                </div>
              </section>
            );
          })()}

          <section className="panel" aria-label="Golden boot">
            <div className="panel-head">
              <span className="lbl">{game.mode === 'quick' ? 'Scorers' : 'Golden boot'}</span>
              <Icon name="star" />
            </div>
            {boot.length ? boot.map((s, i) => (
              <div key={s.name + i} className="row" style={{ padding: '10px 18px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
                <span className="mono" style={{ width: 16 }}>{i + 1}</span>
                {s.club && <Crest primary={s.club.primary_color} secondary={s.club.secondary_color} look={s.club.club_look} size={18} />}
                <span style={{ flex: 1, fontWeight: 700 }}>{s.name}</span>
                <span className="px" style={{ fontSize: 20 }}>{s.goals}</span>
              </div>
            )) : <div className="pad"><div className="empty">No goals yet</div></div>}
          </section>
        </aside>
      </div>
    </div>
  );
}

export function FixtureList({ game, clubs, fixtures, myClub, lives }: { game: Game; clubs: Club[]; fixtures: Fixture[]; myClub?: Club; lives: LiveLite[] }) {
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
            {list.map((f) => <FixtureRow key={f.id} game={game} f={f} clubs={clubById} next={next} myClub={myClub} live={liveBy.get(f.id)} />)}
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

export function TableTab({ clubs, fixtures, matches, myClub }: { clubs: Club[]; fixtures: Fixture[]; matches: MatchLines[]; myClub?: Club }) {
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
