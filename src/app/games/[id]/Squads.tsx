'use client';
import { useMemo, useState } from 'react';
import { Crest, PlayerFace, PosTag, lineOf } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import type { Club, Footballer, Game, Manager, Pick } from './types';
import { Figurine } from '@/components/Figurine';

const ORDER = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Every club's drafted squad, one club at a time. */
export function Squads({ game, clubs, picks, pool, managers, userId }: { game: Game; clubs: Club[]; picks: Pick[]; pool: Footballer[]; managers: Map<string, Manager>; userId: string }) {
  const order = [...clubs].sort((a, b) => Number(b.owner_id === userId) - Number(a.owner_id === userId) || (a.draft_position ?? 0) - (b.draft_position ?? 0));
  const [clubId, setClubId] = useState(order[0]?.id);
  const club = clubs.find((c) => c.id === clubId) ?? order[0];
  const byId = useMemo(() => new Map(pool.map((f) => [f.id, f])), [pool]);
  if (!club) return null;
  const rows = picks
    .filter((p) => p.club_id === club.id)
    .map((p) => ({ p, f: byId.get(p.footballer_id) }))
    .sort((a, b) => (a.f ? ORDER[lineOf(a.f.roles[0])] : 9) - (b.f ? ORDER[lineOf(b.f.roles[0])] : 9) || (b.f?.overall ?? 0) - (a.f?.overall ?? 0));

  return (
    <div className="page">
      <div className="row" style={{ gap: 8, marginBottom: 20 }} role="tablist" aria-label="Clubs">
        {order.map((c) => (
          <button
            key={c.id} role="tab" aria-selected={c.id === club.id} onClick={() => setClubId(c.id)} className="btn small"
            style={c.id === club.id ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}
          >
            <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={18} /> {c.short_code}
          </button>
        ))}
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
        <div className="row" style={{ flexWrap: 'nowrap', gap: 14 }}>
          <Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={48} />
          <Figurine look={managers.get(club.id)?.look} size={48} label={managers.get(club.id)?.name} />
          <div>
            <h1 className="title" style={{ fontSize: 34 }}>{club.name}</h1>
            <div className="muted">{managers.get(club.id)?.name ?? 'Manager'}</div>
          </div>
        </div>
        <div className="row" style={{ gap: 24 }}>
          <div><div className="lbl">Players</div><div className="px" style={{ fontSize: 24 }}>{rows.length}/{game.squad_size}</div></div>
          <div><div className="lbl">Budget left</div><div className="px" style={{ fontSize: 24 }}>£{club.budget_left_m}M</div></div>
        </div>
      </div>
      <div className="panel" style={{ overflow: 'hidden' }}>
        <table className="t">
          <thead><tr><th>Player</th><th>Pos</th><th className="num">OVR</th><th className="num">Paid</th><th className="num">Pick</th></tr></thead>
          <tbody>
            {rows.map(({ p, f }) => (
              <tr key={p.id}>
                <td>
                  <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
                    <PlayerFace id={p.footballer_id} name={f?.name ?? p.footballer_id} role={f?.roles[0] ?? 'CM'} portrait={portraitUrl(p.footballer_id)} size={32} />
                    <div>
                      <div style={{ fontWeight: 700 }}>{f?.name ?? p.footballer_id}</div>
                      <div className="muted" style={{ fontSize: 12 }}>{f?.club} · {f?.nation}</div>
                    </div>
                  </div>
                </td>
                <td>{f && <PosTag role={f.roles[0]} />}</td>
                <td className="num">{f?.overall}</td>
                <td className="num">£{p.price_m}M</td>
                <td className="num mono" style={{ fontSize: 13 }}>{p.pick_no + 1}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5}><div className="empty">No picks yet</div></td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
