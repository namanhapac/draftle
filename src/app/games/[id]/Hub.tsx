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
  const played = fixtures.filter((f) => f.status === 'played');
  const lastDay = played.length ? Math.max(...played.map((f) => f.matchday)) : null;
  const results = played.filter((f) => f.matchday === lastDay);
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
          {tables.map((t) => <Standings key={t.title} title={t.title} rows={t.rows} myClub={myClub} />)}
          {results.length > 0 && (
            <section className="panel" aria-label="Latest results">
              <div className="panel-head">
                <span className="lbl">{results[0].stage === 'group' ? `Matchday ${results[0].matchday}` : stageLabel(results[0])}</span>
                <button className="btn ghost small" onClick={() => onTab('table')}><Icon name="list" size={12} /> All fixtures</button>
              </div>
              {results.map((f) => <FixtureRow key={f.id} game={game} f={f} clubs={clubById} myClub={myClub} live={liveBy.get(f.id)} />)}
            </section>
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
              <span className="lbl">Golden boot</span>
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

export function TablesAndFixtures({ game, clubs, fixtures, myClub, lives }: { game: Game; clubs: Club[]; fixtures: Fixture[]; myClub?: Club; lives: LiveLite[] }) {
  const liveBy = new Map(lives.map((l) => [l.fixture_id, l]));
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const tables = tablesFor(clubs, fixtures);
  const next = fixtures.find((f) => f.status !== 'played')?.matchday;
  const days = [...new Set(fixtures.map((f) => `${f.stage}:${f.group_label}:${f.matchday}`))];
  return (
    <div className="page">
      <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
        <div className="stack" style={{ gap: 24 }}>
          {tables.map((t) => <Standings key={t.title} title={t.title} rows={t.rows} myClub={myClub} />)}
        </div>
        <div className="stack" style={{ gap: 20 }}>
          {days.map((d) => {
            const list = fixtures.filter((f) => `${f.stage}:${f.group_label}:${f.matchday}` === d);
            return (
              <section key={d} className="panel" aria-label={stageLabel(list[0])}>
                <div className="panel-head" style={{ padding: '10px 16px' }}><span className="lbl">{stageLabel(list[0])}</span></div>
                {list.map((f) => <FixtureRow key={f.id} game={game} f={f} clubs={clubById} next={next} myClub={myClub} live={liveBy.get(f.id)} />)}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
