'use client';
import { useEffect, useState } from 'react';
import { Crest, Icon } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { snake, tablesFor, type Club, type Fixture, type Footballer, type Game, type Manager, type Pick } from './types';

// The managers column on the left of the game room. Same people, same place,
// in every phase: who's in (lobby), whose pick it is (draft), the table (season).

type Call = (fn: string, args: Record<string, unknown>, quiet?: boolean) => Promise<void>;

export function useClock(deadline: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - now) / 1000)) : null;
}

function Head({ title, right }: { title: string; right: React.ReactNode }) {
  return (
    <div className="panel-head">
      <span className="lbl">{title}</span>
      <span className="px" style={{ fontSize: 16 }}>{right}</span>
    </div>
  );
}

function Who({ club, manager, sub, dark }: { club: Club; manager?: Manager; sub: React.ReactNode; dark?: boolean }) {
  return (
    <>
      <Figurine look={manager?.look} size={48} label={manager?.name} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={16} />
          <span style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{club.name}</span>
        </div>
        <div style={{ fontSize: 13, color: dark ? 'var(--muted)' : 'var(--ink-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</div>
      </div>
    </>
  );
}

export function LobbyRail({ game, clubs, managers, userId, call, onInvite }: {
  game: Game; clubs: Club[]; managers: Map<string, Manager>; userId: string; call: Call; onInvite: () => void;
}) {
  const isHost = game.host_id === userId;
  const sorted = [...clubs].sort((a, b) => Number(b.owner_id === game.host_id) - Number(a.owner_id === game.host_id) || Number(a.is_bot) - Number(b.is_bot));
  const seats = Math.max(0, Math.max(game.min_players, Math.min(game.max_players, clubs.length + 1)) - clubs.length);
  const full = clubs.length >= game.max_players;
  return (
    <aside className="rail" aria-label="Managers">
      <Head title="Managers" right={`${clubs.length}/${game.max_players}`} />
      {sorted.map((c) => (
        <div key={c.id} className="rail-row">
          <Who club={c} manager={managers.get(c.id)} sub={`${managers.get(c.id)?.name ?? 'Manager'}${c.owner_id === userId ? ' (you)' : ''}`} />
          {c.owner_id === game.host_id && <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}>Host</span>}
          {c.is_bot && (isHost
            ? <button className="btn small" onClick={() => call('remove_bot', { p_club_id: c.id })} aria-label={`Remove ${c.name}`}><Icon name="x" size={10} /> Bot</button>
            : <span className="tag line row" style={{ gap: 4 }}><Icon name="bot" size={10} /> Bot</span>)}
          {!c.is_bot && c.owner_id !== game.host_id && <span className="tag MID row" style={{ gap: 4 }}><Icon name="check" size={10} /> In</span>}
        </div>
      ))}
      {Array.from({ length: seats }, (_, i) => (
        <div key={i} className="rail-row" style={{ color: 'var(--ink-2)' }}>
          <span className="rail-open"><Icon name="user" size={14} /></span>
          <span className="lbl" style={{ flex: 1 }}>Open seat</span>
          {isHost && i === 0 && !full && <button className="btn small" onClick={() => call('add_bot', { p_game_id: game.id })}><Icon name="bot" size={12} /> Add bot</button>}
        </div>
      ))}
      <div style={{ padding: 16 }}>
        <button className="btn full" onClick={onInvite}><Icon name="share" size={14} /> Invite friends</button>
      </div>
    </aside>
  );
}

export function DraftRail({ game, clubs, picks, byId, managers, userId }: {
  game: Game; clubs: Club[]; picks: Pick[]; byId: Map<string, Footballer>; managers: Map<string, Manager>; userId: string;
}) {
  const n = clubs.length;
  const order = [...clubs].sort((a, b) => (a.draft_position ?? 0) - (b.draft_position ?? 0));
  const drafting = game.status === 'drafting';
  const onClock = drafting ? order.find((c) => c.draft_position === snake(game.pick_no, n)) : undefined;
  const rawSecs = useClock(drafting ? game.pick_deadline : null);
  const startsIn = useClock(drafting ? game.draft_starts_at ?? null : null);
  // During the start countdown the first pick's clock has not started: hold it at
  // the time it will start from (the deadline minus the countdown still to run).
  const secs = rawSecs === null ? null
    : Math.max(0, Math.min(game.pick_seconds, startsIn ? rawSecs - startsIn : rawSecs));
  const lastBy = new Map<string, Pick>();
  for (const p of picks) { const cur = lastBy.get(p.club_id); if (!cur || p.pick_no > cur.pick_no) lastBy.set(p.club_id, p); }
  const count = (id: string) => picks.filter((p) => p.club_id === id).length;
  return (
    <aside className="rail" aria-label="Pick order">
      <Head title="Pick order" right={drafting ? `Round ${Math.floor(game.pick_no / Math.max(1, n)) + 1}` : 'Done'} />
      {order.map((c, i) => {
        const on = c.id === onClock?.id;
        const mine = c.owner_id === userId;
        const last = lastBy.get(c.id);
        const f = last ? byId.get(last.footballer_id) : undefined;
        const left = Math.max(0, (100 * c.budget_left_m) / game.budget_m);
        const low = secs !== null && secs <= 10;
        return (
          <div key={c.id} className={on ? 'rail-item on' : mine ? 'rail-item me' : 'rail-item'} aria-current={on ? 'true' : undefined}>
            <div className="rail-row" style={{ border: 0 }}>
              <span className="mono" style={{ width: 14, fontSize: 12, textAlign: 'right' }}>{i + 1}</span>
              <Who club={c} manager={managers.get(c.id)} dark={on} sub={<>{managers.get(c.id)?.name ?? 'Manager'}{mine ? ' (you)' : ''} · <span className="mono">{count(c.id)}/{game.squad_size}</span></>} />
            </div>
            <div className="rail-extra">
              {on && (
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  {/* the tag sits with the clock, so the club and manager names keep the full width */}
                  <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)', flexShrink: 0 }}>{mine ? 'Your pick' : 'Picking'}</span>
                  <div className="bar" style={{ flex: 1, borderColor: 'var(--ground)', background: '#3a3e40' }}>
                    <span style={{ width: `${secs === null ? 0 : (100 * secs) / game.pick_seconds}%`, background: low ? 'var(--red-l)' : 'var(--gold)' }} />
                  </div>
                  <span className="px" style={{ fontSize: 18, minWidth: 28, textAlign: 'right', color: low ? 'var(--red-l)' : 'var(--gold)' }}>{secs ?? '–'}</span>
                </div>
              )}
              <div className="row" style={{ gap: 8, flexWrap: 'nowrap', fontSize: 13 }}>
                <span className="lbl" style={{ color: on ? 'var(--muted)' : 'var(--ink-2)', fontSize: 9 }}>Last</span>
                <span style={{ flex: 1, minWidth: 0, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f ? f.name : 'No picks yet'}</span>
                {last && <span className="mono" style={{ fontSize: 12 }}>£{last.price_m}M</span>}
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                <div className="bar" style={{ flex: 1, ...(on ? { borderColor: 'var(--ground)', background: '#3a3e40' } : {}) }}>
                  <span style={{ width: `${left}%`, background: on ? 'var(--ground)' : mine ? 'var(--red)' : 'var(--ink)' }} />
                </div>
                <span className="mono" style={{ fontSize: 12, minWidth: 54, textAlign: 'right' }}>£{c.budget_left_m}M</span>
              </div>
            </div>
          </div>
        );
      })}
    </aside>
  );
}

export function TableRail({ clubs, fixtures, managers, userId }: { clubs: Club[]; fixtures: Fixture[]; managers: Map<string, Manager>; userId: string }) {
  const tables = tablesFor(clubs, fixtures);
  return (
    <aside className="rail" aria-label="Table">
      {tables.map((t) => (
        <div key={t.title}>
          <Head title={t.title} right="Pts" />
          {t.rows.map((r, i) => (
            <div key={r.club.id} className={r.club.owner_id === userId ? 'rail-row me' : 'rail-row'}>
              <span className="mono" style={{ width: 14, fontSize: 12, textAlign: 'right' }}>{i + 1}</span>
              <Who club={r.club} manager={managers.get(r.club.id)} sub={<>{managers.get(r.club.id)?.name ?? 'Manager'} · <span className="mono">{r.w}-{r.d}-{r.l}</span></>} />
              <span className="px" style={{ fontSize: 20 }}>{r.pts}</span>
            </div>
          ))}
        </div>
      ))}
    </aside>
  );
}

/** Quick game (1v1): the two managers face to face, with the score once played. */
export function MatchRail({ clubs, fixtures, managers, userId }: { clubs: Club[]; fixtures: Fixture[]; managers: Map<string, Manager>; userId: string }) {
  const f = fixtures[0];
  const order = f ? [f.home_club_id, f.away_club_id].map((id) => clubs.find((c) => c.id === id)).filter(Boolean) as Club[] : clubs;
  const played = f?.status === 'played';
  const score = (i: number) => (played ? (i === 0 ? f!.home_score : f!.away_score) : null);
  return (
    <aside className="rail" aria-label="1v1">
      <Head title="1v1" right={played ? 'FT' : f?.status === 'playing' ? 'Live' : 'Kick-off'} />
      {order.map((c, i) => (
        <div key={c.id}>
          {i === 1 && <div className="px" style={{ textAlign: 'center', fontSize: 18, color: 'var(--red)', padding: '6px 0' }}>VS</div>}
          <div className={c.owner_id === userId ? 'rail-row me' : 'rail-row'}>
            <Who club={c} manager={managers.get(c.id)} sub={<>{managers.get(c.id)?.name ?? (c.is_bot ? 'Bot' : 'Manager')}</>} />
            <span className="px" style={{ fontSize: 22 }}>{score(i) ?? ''}</span>
          </div>
        </div>
      ))}
    </aside>
  );
}
