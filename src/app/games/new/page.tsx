'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { clubArgs, saveClubIdentity, useClubDraft, useSavedClubs } from '@/components/ClubEditor';
import { PixelGrid } from '@/components/PixelGrid';
import { crestGrid } from '@/lib/club-look';
import { CloseLink, TopBar } from '@/components/shell';
import { Icon, Sprite } from '@/components/ui';

type Mode = 'league' | 'tournament' | 'quick';
const MODES: { id: Mode; name: string; lines: string[] }[] = [
  { id: 'league', name: 'League', lines: ['Play every rival twice', 'Most points wins'] },
  { id: 'tournament', name: 'Tournament', lines: ['Groups, then knockouts', 'Win the final'] },
  { id: 'quick', name: 'Quick game', lines: ['Play every rival once', 'Done in one sitting'] },
];

function FormatArt({ mode }: { mode: Mode }) {
  const cell = (bg: string, key: number | string) => <span key={key} style={{ width: 14, height: 12, background: bg, border: '2px solid var(--ink)' }} />;
  return (
    <span aria-hidden="true" style={{ height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, border: '2px solid var(--ink)', background: 'repeating-linear-gradient(90deg, var(--pitch) 0 28px, var(--pitch-2) 28px 56px)' }}>
      {mode === 'league' && (
        <span style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 14px)', gap: 2 }}>
          {Array.from({ length: 20 }, (_, i) => cell(i % 5 === 0 ? 'var(--ink)' : [3, 7, 9, 13].includes(i) ? 'var(--gold)' : 'var(--card)', i))}
        </span>
      )}
      {mode === 'tournament' && (
        <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <span className="stack" style={{ gap: 4 }}>{[0, 1, 2, 3].map((i) => <span key={i} style={{ width: 26, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}</span>
          <span className="stack" style={{ gap: 18 }}>{[0, 1].map((i) => <span key={i} style={{ width: 26, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}</span>
          <Sprite src="trophy.png" w={28} h={32} />
        </span>
      )}
      {mode === 'quick' && (
        <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <Sprite src="/brand/ball.png" w={30} h={30} />
          {[0, 1, 2].map((i) => <span key={i} style={{ width: 14, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}
          <Icon name="bolt" size={26} color="var(--gold)" />
        </span>
      )}
    </span>
  );
}

// New game: pick a format and go. Your last club comes with you; the rules,
// bots and your club can all be changed in the lobby.
export default function NewGame() {
  const userId = useRequireUser();
  useRequireManager(userId);
  const router = useRouter();
  const [name, setName] = useState('DRAF-TLE game');
  const [mode, setMode] = useState<Mode>('league');
  const saved = useSavedClubs(userId);
  const [club] = useClubDraft(saved);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [joinCode, setJoinCode] = useState('');

  useEffect(() => {
    if (!userId) return;
    createClient().from('clubs').select('id', { count: 'exact', head: true }).eq('owner_id', userId)
      .then(({ count }) => setName(`DRAF-TLE game #${(count ?? 0) + 1}`));
  }, [userId]);

  async function create() {
    if (!club) return;
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('create_game', {
      p_name: name, p_mode: mode, ...clubArgs(club),
      p_min_players: 4, p_budget_m: 400, p_squad_size: 18, p_pick_seconds: 45, p_bots: 0,
    });
    if (error) { setBusy(false); return setErr(error.message); }
    // the look is cosmetic: a failed save still lets you into the game
    if (userId) await saveClubIdentity(data.id, userId, club);
    router.push(`/games/${data.id}`);
  }

  function joinOther(e: React.FormEvent) {
    e.preventDefault();
    const m = joinCode.toUpperCase().match(/DRFT-[A-Z0-9]{3}/);
    router.push(`/join?code=${encodeURIComponent(m ? m[0] : joinCode.trim().toUpperCase())}`);
  }

  if (!userId) return <TopBar right={<CloseLink href="/games" />} />;
  const look = club?.look;

  return (
    <>
      <TopBar right={<CloseLink href="/games" />} />
      <main className="page" style={{ maxWidth: 1040, paddingTop: 40 }}>
        <h1 className="title" style={{ marginBottom: 28, fontSize: 52 }}>New game</h1>
        <div className="stack" style={{ gap: 24 }}>
          <div role="radiogroup" aria-label="Format" className="ng-formats">
            {MODES.map((m) => {
              const on = m.id === mode;
              return (
                <button key={m.id} type="button" role="radio" aria-checked={on} onClick={() => setMode(m.id)} className="ng-format">
                  <FormatArt mode={m.id} />
                  <span className="px" style={{ fontSize: 24 }}>{m.name}</span>
                  <span className="stack" style={{ gap: 4 }}>
                    {m.lines.map((l) => <span key={l} className="row" style={{ gap: 8, fontSize: 14, flexWrap: 'nowrap' }}><Icon name="check" size={12} color="var(--pitch)" />{l}</span>)}
                  </span>
                </button>
              );
            })}
          </div>
          <section className="panel shadow row" style={{ padding: '16px 18px', gap: 16, justifyContent: 'space-between' }}>
            <span className="row" style={{ gap: 14, flexWrap: 'nowrap', minWidth: 0 }}>
              {look ? <PixelGrid grid={crestGrid(look)} px={2} label="Your crest" /> : <span style={{ width: 48, height: 52 }} />}
              <span style={{ minWidth: 0 }}>
                <span className="lbl">Playing as</span>
                <span className="px" style={{ display: 'block', fontSize: 22 }}>{club?.name ?? '…'}</span>
              </span>
              {saved?.length ? <span className="tag">Last</span> : null}
            </span>
            <span className="row">
              {err && <span className="err" role="alert">{err}</span>}
              <button type="button" className="btn primary large" disabled={busy || !club} onClick={create} style={{ minWidth: 220 }}>
                <Icon name="arrow" size={16} /> Open lobby
              </button>
            </span>
          </section>
          <form className="panel" style={{ padding: 16 }} onSubmit={joinOther}>
            <label htmlFor="join-code" className="lbl" style={{ display: 'block', marginBottom: 8 }}>Have a code? Join a game</label>
            <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
              <div className="input" style={{ flex: 1 }}>
                <input id="join-code" className="mono" placeholder="DRFT-7K2" value={joinCode} maxLength={20} onChange={(e) => setJoinCode(e.target.value)} />
              </div>
              <button type="submit" className="btn" disabled={!joinCode.trim()}><Icon name="hash" size={14} /> Join</button>
            </div>
          </form>
        </div>
      </main>
    </>
  );
}
