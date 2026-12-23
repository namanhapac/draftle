'use client';
// Create your manager: figurine picker, name and philosophy.
import { useState } from 'react';
import { Figurine, KitLayers } from './Figurine';
import { Icon } from './ui';
import {
  BACKGROUND_SWATCHES, BEARDS, EXTRAS, HAIRS, HAIR_COLOURS, HATS, OUTFITS, OUTFIT_COLOURS, PHILOSOPHIES, SKINS,
  lookOf, randomPicks, shortName, type Philosophy, type Picks,
} from '@/lib/kit';

export interface ManagerDraft { name: string; picks: Picks; philosophy: Philosophy }

const sel = { outline: '3px solid var(--red)', outlineOffset: 1 } as const;

function Swatches({ colours, on, set, label }: { colours: string[]; on: number; set: (i: number) => void; label: string }) {
  return (
    <div className="row" style={{ gap: 8 }} role="group" aria-label={label}>
      {colours.map((c, i) => (
        <button key={c + i} type="button" aria-pressed={on === i} aria-label={`${label} ${i + 1}`} onClick={() => set(i)}
          style={{ width: 36, height: 36, padding: 0, cursor: 'pointer', border: '2px solid var(--ink)', borderRadius: 4, background: c, ...(on === i ? sel : {}) }} />
      ))}
    </div>
  );
}

function Thumbs({ items, on, set, layers, label }: {
  items: [string, string][]; on: string; set: (v: string) => void; label: string;
  layers: (v: string) => { keys: string[]; base?: string[]; k: number; ox: number; oy: number };
}) {
  return (
    <div className="row" style={{ gap: 8 }} role="group" aria-label={label}>
      {items.map(([v, name]) => {
        const l = layers(v);
        return (
          <button key={v} type="button" aria-pressed={on === v} title={name} aria-label={name} onClick={() => set(v)}
            style={{ position: 'relative', width: 64, height: 64, padding: 0, cursor: 'pointer', overflow: 'hidden', border: '2px solid var(--ink)', borderRadius: 4, background: 'var(--card)', ...(on === v ? sel : {}) }}>
            {l.base && <KitLayers layers={l.base} k={l.k} ox={l.ox} oy={l.oy} ghost />}
            <KitLayers layers={l.keys} k={l.k} ox={l.ox} oy={l.oy} />
          </button>
        );
      })}
    </div>
  );
}

function StackRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="stack" style={{ gap: 10, padding: '14px 18px', borderBottom: '2px solid var(--ground-2)' }}>
      <span className="lbl">{label}</span>
      {children}
    </div>
  );
}

function LineRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mgr-row">
      <span style={{ fontWeight: 700 }}>{label}</span>
      {children}
    </div>
  );
}

function RowBox({ stacked, label, children }: { stacked?: boolean; label: string; children: React.ReactNode }) {
  return stacked ? <StackRow label={label}>{children}</StackRow> : <LineRow label={label}>{children}</LineRow>;
}

/** The look pickers: background, skin, hair, facial hair, outfit, hat, extras. */
export function LookRows({ p, setP, stacked }: { p: Picks; setP: React.Dispatch<React.SetStateAction<Picks>>; stacked?: boolean }) {
  const set = <K extends keyof Picks>(k: K) => (v: Picks[K]) => setP((s) => ({ ...s, [k]: v }));
  const head = 'head-' + p.skin;
  const body = 'body-' + p.outfit + '-' + p.oc;
  // every picker shows its item on the figure: hair and facial hair on your head,
  // outfits, hats and extras on a pale base figure so nothing floats
  const face = (keys: string[]) => ({ keys: [head, ...keys], k: 3.5, ox: 10, oy: 0 });
  const onBase = (keys: string[], base: string[]) => ({ keys, base, k: 2.5, ox: -2, oy: -2 });
  return (
    <>
      <RowBox stacked={stacked} label="Background"><Swatches label="Background" colours={BACKGROUND_SWATCHES} on={p.bg} set={set('bg')} /></RowBox>
      <RowBox stacked={stacked} label="Skin"><Swatches label="Skin" colours={SKINS} on={p.skin} set={set('skin')} /></RowBox>
      <RowBox stacked={stacked} label="Hair"><Thumbs label="Hair" items={HAIRS} on={p.hair} set={set('hair')} layers={(v) => face(v === 'bald' ? [] : ['hair-' + v + '-' + p.hc])} /></RowBox>
      <RowBox stacked={stacked} label="Hair colour"><Swatches label="Hair colour" colours={HAIR_COLOURS} on={p.hc} set={set('hc')} /></RowBox>
      <RowBox stacked={stacked} label="Facial hair"><Thumbs label="Facial hair" items={BEARDS} on={p.beard} set={set('beard')} layers={(v) => face(v === 'none' ? [] : ['beard-' + v + '-' + p.hc])} /></RowBox>
      <RowBox stacked={stacked} label="Outfit"><Thumbs label="Outfit" items={OUTFITS} on={p.outfit} set={set('outfit')} layers={(v) => onBase(['body-' + v + '-' + p.oc], [head])} /></RowBox>
      <RowBox stacked={stacked} label="Outfit colour"><Swatches label="Outfit colour" colours={OUTFIT_COLOURS} on={p.oc} set={set('oc')} /></RowBox>
      <RowBox stacked={stacked} label="Hat"><Thumbs label="Hat" items={HATS} on={p.hat} set={set('hat')} layers={(v) => onBase(v === 'none' ? [] : ['hat-' + v], [body, head, ...(p.hair === 'bald' ? [] : ['hair-' + p.hair + '-' + p.hc])])} /></RowBox>
      <RowBox stacked={stacked} label="Extras"><Thumbs label="Extras" items={EXTRAS} on={p.extra} set={set('extra')} layers={(v) => onBase(v === 'none' ? [] : ['extra-' + v], [body, head])} /></RowBox>
    </>
  );
}

export function ManagerEditor({ initial, onSave, saving, error, cta = 'Save manager' }: {
  initial: ManagerDraft; onSave: (d: ManagerDraft) => void; saving?: boolean; error?: string | null; cta?: string;
}) {
  const [name, setName] = useState(initial.name);
  const [p, setP] = useState<Picks>(initial.picks);
  const [phil, setPhil] = useState<Philosophy>(initial.philosophy);
  // sits in the card that stays on screen; on narrow screens it comes after the pickers instead
  const save = (
    <>
      <button type="button" className="btn primary large full" disabled={saving || !name.trim()} onClick={() => onSave({ name: name.trim(), picks: p, philosophy: phil })}>
        <Icon name="check" size={16} /> {cta}
      </button>
      {error && <p className="err" role="alert" style={{ margin: '10px 0 0' }}>{error}</p>}
    </>
  );
  const philName = PHILOSOPHIES.find((x) => x.id === phil)?.name;

  return (
    <div className="mgr">
      <div className="mgr-side">
        <div className="panel shadow" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ background: 'var(--card)', border: '2px solid var(--ink)', boxShadow: '4px 4px 0 var(--ink)', padding: '12px 12px 10px', transform: 'rotate(-1.5deg)' }}>
            <div style={{ position: 'relative' }}>
              <Figurine look={lookOf(p)} size={264} frame label={`${name || 'Manager'} figurine`} />
            </div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
              <span className="px" style={{ fontSize: 20 }}>{shortName(name || 'Manager')}</span>
              <span className="lbl" style={{ color: 'var(--red)' }}>{philName}</span>
            </div>
          </div>
          <button type="button" className="btn full" onClick={() => setP(randomPicks(p.bg))}><Icon name="shuffle" size={14} /> Shuffle</button>
          <div className="mgr-save-side">{save}</div>
        </div>
      </div>

      <div className="stack" style={{ gap: 22, flex: 1, minWidth: 0 }}>
        <div className="field">
          <label htmlFor="mgr-name">Manager name</label>
          <div className="input"><input id="mgr-name" className="px" style={{ fontSize: 18 }} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></div>
        </div>

        <div className="field">
          <span className="lbl">Look</span>
          <div className="panel shadow">
            <LookRows p={p} setP={setP} />
          </div>
        </div>

        <div className="field">
          <span className="lbl">Philosophy</span>
          <div className="mgr-phils">
            {PHILOSOPHIES.map((x) => (
              <button key={x.id} type="button" aria-pressed={phil === x.id} onClick={() => setPhil(x.id)} className="mgr-phil">
                <span className="px" style={{ fontSize: 20 }}>{x.name}</span>
                <span className="row" style={{ gap: 6 }}>
                  <span className="tag">+{x.up}</span>
                  <span className="tag line">−{x.down}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="mgr-save-end">{save}</div>
      </div>
    </div>
  );
}
