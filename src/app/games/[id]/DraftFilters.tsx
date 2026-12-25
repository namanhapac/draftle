'use client';
import { useEffect, useMemo, useState } from 'react';
import { Icon, lineOf } from '@/components/ui';
import { DUTIES, DUTY_BY_KEY, dutySuit } from '@/lib/engine/duties';
import type { Footballer } from './types';

export type Line = 'GK' | 'DEF' | 'MID' | 'FWD';
export type SortKey = 'price' | 'ovr' | 'form' | 'fit';
export const POSITIONS = ['GK', 'LB', 'CB', 'RB', 'DM', 'CM', 'AM', 'LW', 'RW', 'ST'] as const;
const LINES: Line[] = ['GK', 'DEF', 'MID', 'FWD'];

export interface Filters {
  lines: Line[];
  positions: string[];
  role: string | null;
  price: [number, number] | null;
  ovr: [number, number] | null;
  clubs: string[];
  nations: string[];
  available: boolean;
  fits: boolean;
  hideOut: boolean;
  sort: SortKey;
  /** Lowest first. */
  asc: boolean;
}

export const NO_FILTERS: Filters = {
  lines: [], positions: [], role: null, price: null, ovr: null, clubs: [], nations: [],
  available: false, fits: false, hideOut: false, sort: 'price', asc: false,
};

/** Every filter off. The sorting stays, unless it sorted by the role that is now off. */
export const clearFilters = (f: Filters): Filters => ({ ...NO_FILTERS, sort: f.sort === 'fit' ? 'price' : f.sort, asc: f.sort !== 'fit' && f.asc });

/** How many filters differ from the defaults (shown on the Filter button). */
export function activeCount(f: Filters) {
  return (f.lines.length ? 1 : 0) + (f.positions.length ? 1 : 0) + (f.role ? 1 : 0) + (f.price ? 1 : 0) + (f.ovr ? 1 : 0)
    + (f.clubs.length ? 1 : 0) + (f.nations.length ? 1 : 0) + (f.available ? 1 : 0) + (f.hideOut ? 1 : 0);
}

const formNum = (f: Footballer) => (typeof f.form === 'number' ? f.form : Number(f.form) || 0);
/** Role fit 0..20 from the player's attributes, or null when unknown. */
export const roleFit = (f: Footballer, role: string) => (f.attrs ? dutySuit(f.attrs, role) : null);

export function applyFilters(pool: Footballer[], f: Filters, ctx: { needle: string; taken: Set<string>; canAfford: (p: Footballer) => boolean }) {
  const duty = f.role ? DUTY_BY_KEY.get(f.role) : undefined;
  const clubs = new Set(f.clubs);
  const nations = new Set(f.nations);
  const out = pool.filter((p) => {
    if (f.lines.length && !f.lines.includes(lineOf(p.roles[0]) as Line)) return false;
    if (f.positions.length && !p.roles.some((r) => f.positions.includes(r))) return false;
    if (duty && !p.roles.some((r) => (duty.positions as string[]).includes(r))) return false;
    if (f.price && (p.price_m < f.price[0] || p.price_m > f.price[1])) return false;
    if (f.ovr && ((p.overall ?? 0) < f.ovr[0] || (p.overall ?? 0) > f.ovr[1])) return false;
    if (clubs.size && !clubs.has(p.club ?? '')) return false;
    if (nations.size && !nations.has(p.nation)) return false;
    if (f.available && ctx.taken.has(p.id)) return false;
    if (f.fits && (ctx.taken.has(p.id) || !ctx.canAfford(p))) return false;
    if (f.hideOut && p.season_stats?.out) return false;
    if (ctx.needle && !`${p.name} ${p.club ?? ''} ${p.nation}`.toLowerCase().includes(ctx.needle)) return false;
    return true;
  });
  const key = f.sort === 'fit' && !duty ? 'price' : f.sort;
  // the pool arrives dearest first
  if (key !== 'price' || f.asc) {
    const val = (p: Footballer) => key === 'price' ? p.price_m : key === 'ovr' ? p.overall ?? 0 : key === 'form' ? formNum(p) : roleFit(p, f.role!) ?? 0;
    const dir = f.asc ? 1 : -1;
    // level on what you sort by: the better player first, then the dearer one (cheaper when sorting by rating)
    out.sort((a, b) => dir * (val(a) - val(b)) || (b.overall ?? 0) - (a.overall ?? 0) || (key === 'ovr' ? a.price_m - b.price_m : b.price_m - a.price_m));
  }
  return out;
}

function toggle<T>(list: T[], v: T) {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function Range({ label, min, max, value, onChange, fmt }: { label: string; min: number; max: number; value: [number, number] | null; onChange: (v: [number, number] | null) => void; fmt: (n: number) => string }) {
  const [lo, hi] = value ?? [min, max];
  const set = (a: number, b: number) => onChange(a <= min && b >= max ? null : [a, b]);
  const pct = (v: number) => (max > min ? (100 * (v - min)) / (max - min) : 0);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="lbl">{label}</span>
        <span className="px" style={{ fontSize: 16 }}>{fmt(lo)} – {fmt(hi)}</span>
      </div>
      <div className="px-range" style={{ ['--lo' as string]: `${pct(lo)}%`, ['--hi' as string]: `${pct(hi)}%` }}>
        <span className="px-range-fill" />
        <input type="range" aria-label={`${label} from`} min={min} max={max} value={lo} onChange={(e) => set(Math.min(+e.target.value, hi), hi)} />
        <input type="range" aria-label={`${label} to`} min={min} max={max} value={hi} onChange={(e) => set(lo, Math.max(+e.target.value, lo))} />
      </div>
    </div>
  );
}

function Picker({ label, options, value, onChange, placeholder }: { label: string; options: string[]; value: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const hits = needle ? options.filter((o) => o.toLowerCase().includes(needle) && !value.includes(o)).slice(0, 8) : [];
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="lbl">{label}</span>
      <label className="input">
        <Icon name="search" />
        <span className="sr-only">{label}</span>
        <input placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { onChange([...value, hits[0]]); setQ(''); } }} />
      </label>
      {hits.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {hits.map((h) => <button key={h} className="btn small" onClick={() => { onChange([...value, h]); setQ(''); }}><Icon name="plus" size={10} /> {h}</button>)}
        </div>
      )}
      {value.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {value.map((v) => <button key={v} className="btn small dark" onClick={() => onChange(value.filter((x) => x !== v))}>{v} <Icon name="x" size={10} /></button>)}
        </div>
      )}
    </div>
  );
}

export function FilterModal({ pool, value, onApply, onClose, count }: {
  pool: Footballer[]; value: Filters; onApply: (f: Filters) => void; onClose: () => void;
  count: (f: Filters) => number;
}) {
  const [f, setF] = useState(value);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const bounds = useMemo(() => {
    const prices = pool.map((p) => p.price_m);
    const ovrs = pool.map((p) => p.overall ?? 0).filter((o) => o > 0);
    return {
      price: [Math.min(...prices, 0), Math.max(...prices, 1)] as [number, number],
      ovr: [Math.min(...ovrs, 40), Math.max(...ovrs, 99)] as [number, number],
      clubs: [...new Set(pool.map((p) => p.club).filter(Boolean) as string[])].sort(),
      nations: [...new Set(pool.map((p) => p.nation))].sort(),
    };
  }, [pool]);
  const set = (patch: Partial<Filters>) => setF((cur) => ({ ...cur, ...patch }));
  const n = count(f);

  return (
    <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Filter players" style={{ ['--modal-w' as string]: '760px' }}>
        <div className="sheet-head">
          <span className="px" style={{ fontSize: 24 }}>Filter players</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={12} /></button>
        </div>
        <div className="stack" style={{ gap: 22, padding: 24, overflowY: 'auto' }}>
          <div className="filter-grid">
            <div className="stack" style={{ gap: 8 }}>
              <span className="lbl">Position group</span>
              <div className="seg" role="group" aria-label="Position group">
                {LINES.map((l) => <button key={l} aria-pressed={f.lines.includes(l)} onClick={() => set({ lines: toggle(f.lines, l) })}>{l}</button>)}
              </div>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="lbl">Preferred position</span>
              <div className="row" style={{ gap: 6 }}>
                {POSITIONS.map((p) => (
                  <button key={p} className="btn small" aria-pressed={f.positions.includes(p)} onClick={() => set({ positions: toggle(f.positions, p) })}
                    style={f.positions.includes(p) ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>{p}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="lbl">Preferred role</span>
              {f.role && <button className="btn small ghost" onClick={() => set({ role: null, sort: f.sort === 'fit' ? 'price' : f.sort, asc: false })}><Icon name="x" size={10} /> Any role</button>}
            </div>
            <div className="stack" style={{ gap: 6 }}>
              {LINES.map((g) => (
                <div key={g} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ width: 56 }}><span className={`tag ${g}`} style={{ minWidth: 42, textAlign: 'center', display: 'inline-block' }}>{g}</span></span>
                  {DUTIES.filter((d) => lineOf(d.positions[0]) === g).map((d) => (
                    <button key={d.key} className="btn small" aria-pressed={f.role === d.key} title={d.positions.join(' / ')}
                      onClick={() => set({ role: f.role === d.key ? null : d.key, sort: f.role === d.key ? 'price' : 'fit', asc: false })}
                      style={f.role === d.key ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>{d.name}</button>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="filter-grid">
            <Range label="Price" min={bounds.price[0]} max={bounds.price[1]} value={f.price} onChange={(price) => set({ price })} fmt={(v) => `£${v}M`} />
            <Range label="Overall" min={bounds.ovr[0]} max={bounds.ovr[1]} value={f.ovr} onChange={(ovr) => set({ ovr })} fmt={(v) => `${v}`} />
          </div>

          <div className="filter-grid">
            <Picker label="Club" options={bounds.clubs} value={f.clubs} onChange={(clubs) => set({ clubs })} placeholder="Add a club" />
            <Picker label="Nation" options={bounds.nations} value={f.nations} onChange={(nations) => set({ nations })} placeholder="Add a nation" />
          </div>

          <div className="filter-grid">
            <div className="stack" style={{ gap: 8 }}>
              <span className="lbl">Show</span>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn small" aria-pressed={f.available} onClick={() => set({ available: !f.available })} style={f.available ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                  <Icon name={f.available ? 'check' : 'user'} size={12} /> Not picked yet
                </button>
                <button className="btn small" aria-pressed={f.fits} onClick={() => set({ fits: !f.fits })} style={f.fits ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                  <Icon name={f.fits ? 'check' : 'bolt'} size={12} /> Fits budget
                </button>
                <button className="btn small" aria-pressed={f.hideOut} onClick={() => set({ hideOut: !f.hideOut })} style={f.hideOut ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                  <Icon name={f.hideOut ? 'check' : 'out'} size={12} /> Hide injured
                </button>
              </div>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="lbl">Sort by</span>
              <div className="seg" role="group" aria-label="Sort by">
                {([['price', 'Price'], ['ovr', 'OVR'], ['form', 'Form'], ['fit', 'Role fit']] as const).map(([k, l]) => (
                  <button key={k} aria-pressed={f.sort === k} disabled={k === 'fit' && !f.role} onClick={() => set({ sort: k, asc: false })}>{l}</button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'space-between', padding: '14px 24px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
          <button className="btn" onClick={() => setF({ ...NO_FILTERS })}><Icon name="x" size={12} /> Reset</button>
          <button className="btn primary" onClick={() => { onApply(f); onClose(); }}><Icon name="check" /> Show {n} players</button>
        </div>
      </div>
    </div>
  );
}
