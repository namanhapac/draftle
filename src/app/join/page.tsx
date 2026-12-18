'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { ClubFields, ClubPreview, emptyClub } from '@/components/ClubFields';
import { CloseLink, PitchPanel, Split, Steps, TopBar } from '@/components/shell';
import { Crest, Icon } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { asLook } from '@/lib/kit';

interface Preview {
  pending?: boolean; host?: string | null;
  name: string; mode: string; status: string; budget_m: number; squad_size: number; draft_type: string; pick_seconds: number; max_players: number; min_players: number;
  clubs: { name: string; short_code: string; primary_color: string; secondary_color: string; manager: string | null; host: boolean; bot?: boolean; look?: unknown }[];
}
const MODE_NAME: Record<string, string> = { league: 'League', tournament: 'Tournament', quick: 'Quick game' };

// Join game: type or paste the code, see the game, then make your club.
function JoinForm() {
  const params = useSearchParams();
  const userId = useRequireUser();
  useRequireManager(userId);
  const router = useRouter();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [club, setClub] = useState(emptyClub('#C42E24'));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clean = code.trim().toUpperCase();
  const valid = /^DRFT-[A-Z0-9]{3}$/.test(clean);

  useEffect(() => {
    if (!userId || !valid) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => createClient().rpc('game_preview', { p_lobby_code: clean }).then(({ data }) => {
      if (!live) return;
      const p = (data as Preview | null) ?? null;
      setPreview(p);
      // the host is still setting the game up: look again shortly
      if (p?.pending) timer = setTimeout(check, 3000);
    });
    check();
    return () => { live = false; clearTimeout(timer); };
  }, [userId, clean, valid]);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const { data, error } = await createClient().rpc('join_game', {
      p_lobby_code: clean,
      p_club_name: club.name,
      p_club_short: club.short,
      p_primary_color: club.primary,
      p_secondary_color: club.secondary,
      p_home_ground: club.ground || null,
    });
    setBusy(false);
    if (error) setErr(error.message);
    else router.push(`/games/${data.id}`);
  }

  function paste(text: string) {
    const m = text.toUpperCase().match(/DRFT-[A-Z0-9]{3}/);
    setCode(m ? m[0] : text.toUpperCase());
  }

  if (!userId) return <TopBar right={<CloseLink />} />;

  if (step === 2 && preview && !preview.pending) {
    return (
      <>
        <TopBar right={<CloseLink />} />
        <Split art={<PitchPanel><ClubPreview value={club} /></PitchPanel>}>
          <form onSubmit={join} className="stack" style={{ gap: 18 }}>
            <Steps at={2} />
            <div className="row"><h1 className="title">Your club</h1><span className="tag">{preview.name}</span></div>
            <ClubFields value={club} onChange={setClub} />
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn ghost" onClick={() => setStep(1)}><Icon name="back" size={14} /> Back</button>
              <button type="submit" className="btn primary large" disabled={busy}><Icon name="check" size={16} /> Join game</button>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
          </form>
        </Split>
      </>
    );
  }

  const ready = preview && !preview.pending ? preview : null;
  const full = ready ? ready.clubs.length >= ready.max_players : false;
  const started = ready ? ready.status !== 'lobby' : false;

  return (
    <>
      <TopBar right={<CloseLink />} />
      <main className="page" style={{ maxWidth: 980, paddingTop: 48 }}>
        <h1 className="title" style={{ marginBottom: 24 }}>Join game</h1>
        <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 32 }}>
          <div className="stack" style={{ gap: 16 }}>
            <label htmlFor="code" className="lbl">Lobby code</label>
            <input
              id="code"
              value={code}
              onChange={(e) => paste(e.target.value)}
              placeholder="DRFT-7K2"
              autoComplete="off"
              style={{ fontFamily: 'var(--px)', fontWeight: 700, fontSize: 44, letterSpacing: '.12em', padding: '18px 20px', border: '3px solid var(--ink)', borderRadius: 4, background: 'var(--card)', color: 'var(--ink)', boxShadow: '4px 4px 0 var(--ink)', width: '100%' }}
            />
            {valid && preview && !preview.pending && <span className="row" style={{ color: 'var(--pitch)', fontWeight: 700 }}><Icon name="check" size={14} /> Game found</span>}
            {valid && preview?.pending && <span className="row" style={{ color: 'var(--ink-2)', fontWeight: 700 }}><Icon name="clock" size={14} /> {preview.host ?? 'The host'} is still setting this game up</span>}
            {valid && !preview && <span className="err">No game with that code</span>}
            <button
              type="button"
              className="btn primary large"
              disabled={!ready || full || started}
              onClick={() => setStep(2)}
            >
              {preview?.pending ? 'Waiting for the host' : started ? 'Already started' : full ? 'Game is full' : 'Join this game'} <Icon name="arrow" size={16} />
            </button>
          </div>

          {ready ? (
            <section className="panel shadow">
              <div className="panel-head">
                <div className="stack" style={{ gap: 4 }}>
                  <span className="px" style={{ fontSize: 24 }}>{ready.name}</span>
                  <span className="muted">{MODE_NAME[ready.mode] ?? ready.mode}</span>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', borderBottom: '2px solid var(--ink)' }}>
                {[['Budget', `£${ready.budget_m}M`], ['Squad', ready.squad_size], ['Draft', ready.draft_type], ['Seats', `${ready.clubs.length} / ${ready.max_players}`]].map(([k, v], i) => (
                  <div key={k} style={{ padding: '12px 14px', borderRight: i < 3 ? '2px solid var(--ground-2)' : 0 }}>
                    <div className="lbl" style={{ fontSize: 10 }}>{k}</div>
                    <div className="px" style={{ fontSize: 20, textTransform: 'capitalize' }}>{v}</div>
                  </div>
                ))}
              </div>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {ready.clubs.map((c) => (
                  <li key={c.short_code + c.name} className="row" style={{ padding: '12px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
                    <Figurine look={asLook(c.look)} size={48} />
                    <Crest primary={c.primary_color} secondary={c.secondary_color} size={28} />
                    <span className="stack" style={{ gap: 0, flex: 1 }}>
                      <strong>{c.name}</strong>
                      <span className="muted" style={{ fontSize: 13 }}>{c.manager ?? 'Manager'}{c.host ? ' · Host' : ''}{c.bot ? ' · Bot' : ''}</span>
                    </span>
                  </li>
                ))}
                {!full && (
                  <li className="row" style={{ padding: '12px 16px', color: 'var(--ink-2)' }}>
                    <span style={{ width: 28, height: 30, border: '2px dashed var(--ink-2)', borderRadius: 2 }} />
                    <span>Your club</span>
                  </li>
                )}
              </ul>
            </section>
          ) : (
            <div className="empty" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 240 }}>
              <Icon name="hash" size={28} />
            </div>
          )}
        </div>
      </main>
    </>
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <JoinForm />
    </Suspense>
  );
}
