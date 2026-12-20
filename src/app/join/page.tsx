'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { clubArgs, saveClubIdentity, useClubDraft, useSavedClubs } from '@/components/ClubEditor';
import { CloseLink, TopBar } from '@/components/shell';
import { Loader, Crest, Icon } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { asLook } from '@/lib/kit';

interface Preview {
  pending?: boolean; host?: string | null;
  name: string; mode: string; status: string; budget_m: number; squad_size: number; draft_type: string; pick_seconds: number; max_players: number; min_players: number;
  clubs: { name: string; short_code: string; primary_color: string; secondary_color: string; club_look?: unknown; manager: string | null; host: boolean; bot?: boolean; look?: unknown }[];
}
const MODE_NAME: Record<string, string> = { league: 'League', tournament: 'Tournament', quick: 'Quick game' };

// Accepts "drft-7k2q", "DRFT 7K2Q", "7k2q" or a pasted invite link; keeps the 3-4 code characters.
function tidy(text: string) {
  const up = text.toUpperCase();
  const m = up.match(/DRFT[\s-]*([A-Z0-9]{3,4})/);
  return (m ? m[1] : up.replace(/^\s*DRFT[\s-]*/, '')).replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 4);
}

// Join game: type or paste the code, see the game, then make your club.
function JoinForm() {
  const params = useSearchParams();
  const userId = useRequireUser();
  useRequireManager(userId);
  const router = useRouter();
  const [code, setCode] = useState(() => tidy(params.get('code') ?? ''));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checked, setChecked] = useState<string | null>(null); // the code the preview belongs to
  const saved = useSavedClubs(userId);
  const [club] = useClubDraft(saved);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const clean = `DRFT-${code}`;
  const valid = code.length >= 3;
  const looking = valid && checked !== clean;

  useEffect(() => {
    if (!userId || !valid) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => createClient().rpc('game_preview', { p_lobby_code: clean }).then(({ data, error }) => {
      if (!live) return;
      // a network blip is not "no game": try again shortly
      if (error) { timer = setTimeout(check, 2000); return; }
      const p = (data as Preview | null) ?? null;
      setPreview(p);
      setChecked(clean);
      // the host is still setting the game up: look again shortly
      if (p?.pending) timer = setTimeout(check, 3000);
    });
    check();
    return () => { live = false; clearTimeout(timer); };
  }, [userId, clean, valid]);

  async function join() {
    if (!club) return;
    setErr(null);
    setBusy(true);
    const { data, error } = await createClient().rpc('join_game', {
      p_lobby_code: clean,
      ...clubArgs(club),
    });
    if (error) { setBusy(false); return setErr(error.message); }
    // the look is cosmetic: a failed save still lets you into the game
    if (userId && club) await saveClubIdentity(data.id, userId, club);
    router.push(`/games/${data.id}`);
  }


  if (!userId) return <><TopBar right={<CloseLink />} /><Loader /></>;

  const shown = looking ? null : preview;
  const ready = shown && !shown.pending ? shown : null;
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
            <label className="code-box" style={{ minHeight: 76, boxShadow: '4px 4px 0 var(--ink)', borderWidth: 3 }}>
              <span className="code-pre code" style={{ fontSize: 30 }}>DRFT-</span>
              <input
                id="code"
                className="code"
                value={code}
                onChange={(e) => setCode(tidy(e.target.value))}
                placeholder="7K2Q"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                style={{ fontSize: 40 }}
              />
            </label>
            <span className="muted" style={{ fontSize: 13 }}>Just the 4 characters after DRFT-. Codes never use 0, O, 1 or I.</span>
            {looking && <span className="row" style={{ color: 'var(--ink-2)', fontWeight: 700 }}><Icon name="clock" size={14} /> Looking for the game…</span>}
            {valid && shown && !shown.pending && <span className="row" style={{ color: 'var(--pitch)', fontWeight: 700 }}><Icon name="check" size={14} /> Game found</span>}
            {valid && shown?.pending && <span className="row" style={{ color: 'var(--ink-2)', fontWeight: 700 }}><Icon name="clock" size={14} /> {shown.host ?? 'The host'} is still setting this game up</span>}
            {valid && !looking && !shown && <span className="err">No game with that code. Check it with the host.</span>}
            {err && <span className="err" role="alert">{err}</span>}
            <button
              type="button"
              className="btn primary large"
              disabled={!ready || full || started || busy || !club}
              onClick={join}
            >
              {shown?.pending ? 'Waiting for the host' : started ? 'Already started' : full ? 'Game is full' : 'Join this game'} <Icon name="arrow" size={16} />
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
                    <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={28} />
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
