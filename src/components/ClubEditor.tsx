'use client';
// Your club: same layout as Create your manager. Your last clubs on top, a sticky preview card on the left,
// boxed pickers on the right. Each section has its own shuffle.
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Icon } from './ui';
import { PixelGrid } from './PixelGrid';
import { CloseLink, Steps, TopBar } from './shell';
import {
  CLUB_COLOURS, CREST_PATTERNS, CREST_SHAPES, EMBLEMS, KIT_STYLES, PITCHES,
  asClubLook, crestGrid, draftKey, kitColours, kitGrid, legacyLook, pitchBg, randomCrest, randomDraft, randomGround, randomKit, randomNames, shirtGrid,
  type ClubDraft, type ClubLook, type Kit,
} from '@/lib/club-look';

const sel = { outline: '3px solid var(--red)', outlineOffset: 1 } as const;

function Swatches({ on, set, label }: { on: string; set: (c: string) => void; label: string }) {
  return (
    <div className="row" style={{ gap: 8 }} role="group" aria-label={label}>
      {CLUB_COLOURS.map((c) => (
        <button key={c} type="button" aria-pressed={on.toLowerCase() === c.toLowerCase()} aria-label={`${label} ${c}`} onClick={() => set(c)}
          style={{ width: 36, height: 36, padding: 0, cursor: 'pointer', border: '2px solid var(--ink)', borderRadius: 4, background: c, ...(on.toLowerCase() === c.toLowerCase() ? sel : {}) }} />
      ))}
    </div>
  );
}

function Thumbs({ items, on, set, label, draw }: { items: [string, string][]; on: string; set: (v: string) => void; label: string; draw: (v: string) => React.ReactNode }) {
  return (
    <div className="row" style={{ gap: 8 }} role="group" aria-label={label}>
      {items.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={on === v} title={name} aria-label={name} onClick={() => set(v)}
          style={{ width: 58, height: 58, padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', border: '2px solid var(--ink)', borderRadius: 4, background: 'var(--card)', ...(on === v ? sel : {}) }}>
          {draw(v)}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="mgr-row"><span style={{ fontWeight: 700 }}>{label}</span>{children}</div>;
}

function ShuffleBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn small" aria-label={label} title={label} onClick={onClick} style={{ width: 36, minHeight: 36, padding: 0 }}>
      <Icon name="shuffle" size={14} />
    </button>
  );
}

function Section({ label, onShuffle, children }: { label: string; onShuffle: () => void; children: React.ReactNode }) {
  return (
    <div className="field">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <span className="lbl">{label}</span>
        <ShuffleBtn label={`Shuffle ${label.toLowerCase()}`} onClick={onShuffle} />
      </div>
      {children}
    </div>
  );
}

const NoneMark = () => <Icon name="x" size={20} color="var(--ground-3)" />;

// ---------- your last clubs ----------
export interface SavedClub extends ClubDraft { game: string }

interface ClubRow {
  name: string; short_code: string; nickname: string | null; home_ground: string | null; founded: number | null;
  club_look: unknown; primary_color: string; secondary_color: string; games: { name: string } | null;
}

let starter: ClubDraft | null = null;

/** Your 3 most recent different clubs, newest first. Every club you make is saved automatically. */
export function useSavedClubs(userId: string | null) {
  const [saved, setSaved] = useState<SavedClub[] | null>(null);
  useEffect(() => {
    if (!userId) return;
    createClient().from('clubs')
      .select('name, short_code, nickname, home_ground, founded, club_look, primary_color, secondary_color, created_at, games(name)')
      .eq('owner_id', userId).order('created_at', { ascending: false }).limit(40)
      .then(({ data }) => {
        const out: SavedClub[] = [];
        const seen = new Set<string>();
        for (const r of (data ?? []) as unknown as ClubRow[]) {
          const d: SavedClub = {
            name: r.name, short: r.short_code, nick: r.nickname ?? '', ground: r.home_ground ?? '', est: r.founded ? String(r.founded) : '',
            look: asClubLook(r.club_look) ?? legacyLook(r.primary_color, r.secondary_color), game: r.games?.name ?? '',
          };
          const k = draftKey(d);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(d);
          if (out.length === 3) break;
        }
        starter = out[0] ? null : randomDraft(); // only when you have no clubs yet
        setSaved(out);
      });
  }, [userId]);
  return saved;
}

function SavedClubs({ saved, current, use }: { saved: SavedClub[]; current: string; use: (c: SavedClub) => void }) {
  return (
    <div className="field">
      <span className="lbl">Your clubs</span>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>
        {saved.map((c, i) => {
          const on = draftKey(c) === current;
          return (
            <div key={i} className="panel" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, ...(on ? { outline: '3px solid var(--red)', outlineOffset: -1, boxShadow: '4px 4px 0 var(--red)' } : { boxShadow: '4px 4px 0 var(--ink)' }) }}>
              <div style={{ width: 64, height: 64, flexShrink: 0, border: '2px solid var(--ink)', borderRadius: 4, background: pitchBg(c.look.pitch, 8), display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <PixelGrid grid={crestGrid(c.look)} px={2} />
              </div>
              <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <span className="px" style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
                  {i === 0 && <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>Last</span>}
                </span>
                <span className="row" style={{ gap: 4, flexWrap: 'nowrap', minWidth: 0 }}>
                  <PixelGrid grid={shirtGrid(c.look.home)} px={1} />
                  <PixelGrid grid={shirtGrid(c.look.away)} px={1} />
                  <span className="lbl" style={{ marginLeft: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.game}</span>
                </span>
              </div>
              <button type="button" className={on ? 'btn small dark' : 'btn small'} onClick={() => use(c)} aria-pressed={on}>
                <Icon name={on ? 'check' : 'arrow'} size={12} /> {on ? 'Using' : 'Use'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- editor ----------
export function ClubEditor({ value: d, onChange, saved }: { value: ClubDraft; onChange: (d: ClubDraft) => void; saved: SavedClub[] }) {
  const [side, setSide] = useState<'home' | 'away'>('home');
  const l = d.look;
  const set = (patch: Partial<ClubDraft>) => onChange({ ...d, ...patch });
  const setL = (patch: Partial<ClubLook>) => onChange({ ...d, look: { ...l, ...patch } });
  const kit = l[side];
  const setKit = (patch: Partial<Kit>) => setL({ [side]: { ...kit, ...patch } } as Partial<ClubLook>);
  const shuffleNames = () => set(randomNames());
  const shuffleCrest = () => setL(randomCrest());
  const shuffleKits = () => setL({ home: randomKit(), away: randomKit() });
  const shuffleGround = () => { const g = randomGround(); onChange({ ...d, ground: g.ground, est: g.est, look: { ...l, pitch: g.pitch } }); };
  const yr = Number(d.est);
  const estBad = d.est !== '' && !(yr >= 1800 && yr <= 2100);

  return (
    <div className="stack" style={{ gap: 28 }}>
      {saved.length > 0 && <SavedClubs saved={saved} current={draftKey(d)} use={(c) => onChange({ name: c.name, short: c.short, nick: c.nick, ground: c.ground, est: c.est, look: c.look })} />}
      <div className="mgr">
        <div className="mgr-side">
          <div className="panel shadow" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ background: 'var(--card)', border: '2px solid var(--ink)', boxShadow: '4px 4px 0 var(--ink)', padding: '12px 12px 10px', transform: 'rotate(-1.5deg)' }}>
              <div style={{ position: 'relative', height: 340, border: '2px solid var(--ink)', background: pitchBg(l.pitch), display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
                {d.est && !estBad && <span className="tag" style={{ position: 'absolute', top: 8, left: 8 }}>Est. {d.est}</span>}
                <PixelGrid grid={crestGrid(l)} px={5} label={`${d.name || 'Club'} crest`} />
                <div className="row" style={{ gap: 22, alignItems: 'flex-end' }}>
                  {(['home', 'away'] as const).map((s) => (
                    <div key={s} className="stack" style={{ alignItems: 'center', gap: 6 }}>
                      <PixelGrid grid={kitGrid(l[s])} px={4} label={`${s} kit`} />
                      <span className="lbl" style={{ color: 'var(--on-red)', fontSize: 9 }}>{s}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 10, flexWrap: 'nowrap' }}>
                <span className="px" style={{ fontSize: 20, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name || 'Your club'}</span>
                <span className="tag" style={{ background: l.cc1, color: '#FFF7E8' }}>{d.short || 'ABC'}</span>
              </div>
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
                <span className="lbl" style={{ color: 'var(--red)' }}>{d.nick}</span>
                <span className="lbl">{d.ground}</span>
              </div>
            </div>
            <button type="button" className="btn full" onClick={() => onChange(randomDraft())}><Icon name="shuffle" size={14} /> Shuffle all</button>
          </div>
        </div>

        <div className="stack" style={{ gap: 22, flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            <div className="field" style={{ flex: '1 1 280px' }}>
              <label htmlFor="club-name">Club name</label>
              <div className="input"><input id="club-name" required maxLength={40} value={d.name} onChange={(e) => set({ name: e.target.value })} /></div>
            </div>
            <div className="field" style={{ width: 110 }}>
              <label htmlFor="club-short">Short</label>
              <div className="input"><input id="club-short" required pattern="[A-Za-z]{3}" maxLength={3} value={d.short} onChange={(e) => set({ short: e.target.value.toUpperCase() })} style={{ textTransform: 'uppercase' }} /></div>
            </div>
            <div className="field" style={{ flex: '1 1 160px', maxWidth: 220 }}>
              <label htmlFor="club-nick">Nickname</label>
              <div className="input"><input id="club-nick" maxLength={30} value={d.nick} onChange={(e) => set({ nick: e.target.value })} /></div>
            </div>
            <div className="field">
              <span className="lbl" aria-hidden>&nbsp;</span>
              <button type="button" className="btn" aria-label="Shuffle names" title="Shuffle names" onClick={shuffleNames} style={{ width: 48, padding: 0 }}><Icon name="shuffle" size={16} /></button>
            </div>
          </div>

          <Section label="Crest" onShuffle={shuffleCrest}>
            <div className="panel shadow">
              <Row label="Shape"><Thumbs label="Shape" items={CREST_SHAPES} on={l.shape} set={(v) => setL({ shape: v })} draw={(v) => <PixelGrid grid={crestGrid({ ...l, shape: v, emblem: 'none' })} px={2} />} /></Row>
              <Row label="Pattern"><Thumbs label="Pattern" items={CREST_PATTERNS} on={l.pattern} set={(v) => setL({ pattern: v })} draw={(v) => <PixelGrid grid={crestGrid({ ...l, pattern: v, emblem: 'none' })} px={2} />} /></Row>
              <Row label="Main colour"><Swatches label="Crest main colour" on={l.cc1} set={(c) => setL({ cc1: c })} /></Row>
              <Row label="Second colour"><Swatches label="Crest second colour" on={l.cc2} set={(c) => setL({ cc2: c })} /></Row>
              <Row label="Emblem"><Thumbs label="Emblem" items={EMBLEMS} on={l.emblem} set={(v) => setL({ emblem: v })} draw={(v) => (v === 'none' ? <NoneMark /> : <PixelGrid grid={crestGrid({ ...l, emblem: v })} px={2} />)} /></Row>
              <Row label="Emblem colour"><Swatches label="Emblem colour" on={l.cc3} set={(c) => setL({ cc3: c })} /></Row>
            </div>
          </Section>

          <Section label="Kits" onShuffle={shuffleKits}>
            <div className="panel shadow">
              <div style={{ padding: '14px 18px', borderBottom: '2px solid var(--ground-2)' }}>
                <div className="seg" style={{ maxWidth: 280 }}>
                  {(['home', 'away'] as const).map((s) => (
                    <button key={s} type="button" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, textTransform: 'capitalize' }} aria-pressed={side === s} onClick={() => setSide(s)}>
                      <Icon name={s === 'home' ? 'home' : 'arrow'} size={14} /> {s}
                    </button>
                  ))}
                </div>
              </div>
              <Row label="Style"><Thumbs label="Kit style" items={KIT_STYLES} on={kit.style} set={(v) => setKit({ style: v })} draw={(v) => <PixelGrid grid={shirtGrid({ ...kit, style: v })} px={2.2} />} /></Row>
              <Row label="Shirt"><Swatches label="Shirt colour" on={kit.c1} set={(c) => setKit({ c1: c })} /></Row>
              <Row label="Trim"><Swatches label="Trim colour" on={kit.c2} set={(c) => setKit({ c2: c })} /></Row>
              <Row label="Shorts"><Swatches label="Shorts colour" on={kit.shorts} set={(c) => setKit({ shorts: c })} /></Row>
            </div>
          </Section>

          <Section label="Ground" onShuffle={shuffleGround}>
            <div className="panel shadow">
              <Row label="Name">
                <div className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                  <div className="input" style={{ flex: 1, minWidth: 0 }}><Icon name="flag" size={14} color="var(--ink-2)" /><input aria-label="Ground name" maxLength={60} value={d.ground} onChange={(e) => set({ ground: e.target.value })} /></div>
                  <div className="input" style={{ width: 110, flexShrink: 0, ...(estBad ? { borderColor: 'var(--red)' } : {}) }}><span className="lbl">Est.</span><input aria-label="Founded" inputMode="numeric" className="mono" value={d.est} maxLength={4} onChange={(e) => set({ est: e.target.value.replace(/\D/g, '') })} /></div>
                </div>
              </Row>
              <Row label="Pitch">
                <Thumbs label="Pitch" items={PITCHES} on={l.pitch} set={(v) => setL({ pitch: v })} draw={(v) => <span style={{ width: 54, height: 54, background: pitchBg(v, 9), display: 'block' }} />} />
              </Row>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

/** Saves the look, nickname and founded year on your club in that game. */
export async function saveClubIdentity(gameId: string, userId: string, d: ClubDraft) {
  const yr = Number(d.est);
  return createClient().from('clubs').update({
    club_look: d.look, nickname: d.nick.trim() || null, founded: yr >= 1800 && yr <= 2100 ? yr : null,
  }).eq('game_id', gameId).eq('owner_id', userId);
}

/** The args create_game / join_game take for a club. */
export const clubArgs = (d: ClubDraft) => {
  const k = kitColours(d.look);
  return { p_club_name: d.name.trim(), p_club_short: d.short.trim().toUpperCase(), p_primary_color: k.primary, p_secondary_color: k.secondary, p_home_ground: d.ground.trim() || null };
};

/** Starting club: your last one, or a random one if you have none. */
export function useClubDraft(saved: SavedClub[] | null) {
  const [edited, setD] = useState<ClubDraft | null>(null);
  const first = saved?.[0];
  const d = edited ?? (!saved ? null : first ? { name: first.name, short: first.short, nick: first.nick, ground: first.ground, est: first.est, look: first.look } : starter);
  return [d, setD] as const;
}

/** The whole Your club step, for new game and join. */
export function ClubStep({ tag, value, onChange, saved, onBack, onSubmit, busy, err, cta }: {
  tag: string; value: ClubDraft; onChange: (d: ClubDraft) => void; saved: SavedClub[];
  onBack: () => void; onSubmit: (e: React.FormEvent) => void; busy: boolean; err: string | null; cta: string;
}) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--ground) radial-gradient(#dccaa4 1.5px, transparent 1.5px) 0 0 / 18px 18px' }}>
      <TopBar right={<CloseLink />} />
      <main className="page" style={{ maxWidth: 1180, paddingTop: 36 }}>
        <form onSubmit={onSubmit} className="stack" style={{ gap: 24 }}>
          <div>
            <Steps at={2} />
            <div className="row"><h1 className="title">Your club</h1><span className="tag">{tag}</span></div>
          </div>
          <ClubEditor value={value} onChange={onChange} saved={saved} />
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button type="button" className="btn ghost" onClick={onBack}><Icon name="back" size={14} /> Back</button>
            <span className="row">
              {err && <span className="err" role="alert">{err}</span>}
              <button type="submit" className="btn primary large" disabled={busy || !value.name.trim() || !/^[A-Za-z]{3}$/.test(value.short)}><Icon name="check" size={16} /> {cta}</button>
            </span>
          </div>
        </form>
      </main>
    </div>
  );
}
