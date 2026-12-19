'use client';
// Your club: same layout as Create your manager. Sticky preview card on the left, boxed pickers on the right.
import { useState } from 'react';
import { Icon } from './ui';
import { PixelGrid } from './PixelGrid';
import {
  CLUB_COLOURS, CREST_PATTERNS, CREST_SHAPES, DEFAULT_LOOK, EMBLEMS, KIT_STYLES, PITCHES,
  crestGrid, kitGrid, pitchBg, shirtGrid, type ClubLook, type Kit,
} from '@/lib/club-look';

const sel = { outline: '3px solid var(--red)', outlineOffset: 1 } as const;

function Swatches({ on, set, label }: { on: string; set: (c: string) => void; label: string }) {
  return (
    <div className="row" style={{ gap: 8 }} role="group" aria-label={label}>
      {CLUB_COLOURS.map((c) => (
        <button key={c} type="button" aria-pressed={on === c} aria-label={`${label} ${c}`} onClick={() => set(c)}
          style={{ width: 36, height: 36, padding: 0, cursor: 'pointer', border: '2px solid var(--ink)', borderRadius: 4, background: c, ...(on === c ? sel : {}) }} />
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

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
const two = () => { const a = pick(CLUB_COLOURS); let b = pick(CLUB_COLOURS); while (b === a) b = pick(CLUB_COLOURS); return [a, b]; };
const WORDS = ['North', 'Old', 'Royal', 'Port', 'East', 'Bridge', 'Red', 'Iron', 'West', 'Kings'];
const NOUNS = ['Rovers', 'Athletic', 'United', 'City', 'Wanderers', 'Albion', 'Dynamo', 'Sporting', 'Town', 'Rangers'];
const NICKS = ['The Gulls', 'The Smiths', 'The Saints', 'The Foxes', 'The Mariners', 'The Owls', 'The Hornets', 'The Lions'];
const GROUNDS = ['The Riverside', 'Old Mill Lane', 'The Furnace', 'Harbour Park', 'The Den', 'Kingsmeadow', 'Station Road'];
const randCrest = () => { const [cc1, cc2] = two(); return { shape: pick(CREST_SHAPES)[0], pattern: pick(CREST_PATTERNS)[0], emblem: pick(EMBLEMS)[0], cc1, cc2, cc3: pick(['#E9A426', '#F6EEDC', '#22201C', '#C42E24']) }; };
const randKit = (): Kit => { const [c1, c2] = two(); return { style: pick(KIT_STYLES)[0], c1, c2, shorts: pick([c1, c2, '#F6EEDC', '#22201C']) }; };

/** Small square shuffle button for a section. */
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

interface SavedClub { name: string; short: string; nick: string; ground: string; est: string; look: ClubLook; game: string }
const SAVED: SavedClub[] = [
  { name: 'Port Rovers', short: 'POR', nick: 'The Gulls', ground: 'Harbour Park', est: '1898', game: 'DRAF-TLE game #1', look: DEFAULT_LOOK },
  { name: 'Red Furnace', short: 'RFC', nick: 'The Smiths', ground: 'The Furnace', est: '1874', game: 'Friends league', look: {
    shape: 'round', pattern: 'quarters', emblem: 'crown', cc1: '#C42E24', cc2: '#22201C', cc3: '#E9A426',
    home: { style: 'halves', c1: '#C42E24', c2: '#22201C', shorts: '#22201C' }, away: { style: 'hoops', c1: '#E9A426', c2: '#22201C', shorts: '#22201C' }, pitch: 'checks' } },
  { name: 'North Albion', short: 'NOA', nick: 'The Owls', ground: 'Kingsmeadow', est: '1902', game: 'Office cup', look: {
    shape: 'diamond', pattern: 'stripes', emblem: 'tree', cc1: '#13563B', cc2: '#F6EEDC', cc3: '#F6EEDC',
    home: { style: 'pinstripe', c1: '#13563B', c2: '#F6EEDC', shorts: '#22201C' }, away: { style: 'band', c1: '#22201C', c2: '#3FA34D', shorts: '#22201C' }, pitch: 'bands' } },
];

function SavedClubs({ on, use }: { on: number | null; use: (i: number) => void }) {
  return (
    <div className="field">
      <span className="lbl">Your clubs</span>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>
        {SAVED.map((c, i) => (
          <div key={c.name} className="panel" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, ...(on === i ? { outline: '3px solid var(--red)', outlineOffset: -1, boxShadow: '4px 4px 0 var(--red)' } : { boxShadow: '4px 4px 0 var(--ink)' }) }}>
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
            <button type="button" className={on === i ? 'btn small dark' : 'btn small'} onClick={() => use(i)} aria-pressed={on === i}>
              <Icon name={on === i ? 'check' : 'arrow'} size={12} /> {on === i ? 'Using' : 'Use'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

const NoneMark = () => <Icon name="x" size={20} color="var(--ground-3)" />;

export function ClubEditor({ gameName }: { gameName: string }) {
  const [used, setUsed] = useState<number | null>(0);
  const [name, setName] = useState('Port Rovers');
  const [short, setShort] = useState('POR');
  const [nick, setNick] = useState('The Gulls');
  const [ground, setGround] = useState('Harbour Park');
  const [est, setEst] = useState('1898');
  const [l, setL] = useState<ClubLook>(DEFAULT_LOOK);
  const [side, setSide] = useState<'home' | 'away'>('home');
  const set = <K extends keyof ClubLook>(k: K) => (v: ClubLook[K]) => setL((s) => ({ ...s, [k]: v }));
  const kit = l[side];
  const setKit = (patch: Partial<Kit>) => setL((s) => ({ ...s, [side]: { ...s[side], ...patch } }));
  const useSaved = (i: number) => { const c = SAVED[i]; setUsed(i); setName(c.name); setShort(c.short); setNick(c.nick); setGround(c.ground); setEst(c.est); setL(c.look); };
  const shuffleNames = () => { const w = pick(WORDS), n = pick(NOUNS); setName(`${w} ${n}`); setShort((w.slice(0, 2) + n[0]).toUpperCase()); setNick(pick(NICKS)); };
  const shuffleCrest = () => setL((s) => ({ ...s, ...randCrest() }));
  const shuffleKits = () => setL((s) => ({ ...s, home: randKit(), away: randKit() }));
  const shuffleGround = () => { setGround(pick(GROUNDS)); setEst(String(1860 + Math.floor(Math.random() * 60))); setL((s) => ({ ...s, pitch: pick(PITCHES)[0] })); };

  return (
    <div className="stack" style={{ gap: 28 }}>
    <SavedClubs on={used} use={useSaved} />
    <div className="mgr">
      <div className="mgr-side">
        <div className="panel shadow" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ background: 'var(--card)', border: '2px solid var(--ink)', boxShadow: '4px 4px 0 var(--ink)', padding: '12px 12px 10px', transform: 'rotate(-1.5deg)' }}>
            <div style={{ position: 'relative', height: 340, border: '2px solid var(--ink)', background: pitchBg(l.pitch), display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
              <span className="tag" style={{ position: 'absolute', top: 8, left: 8 }}>Est. {est || '—'}</span>
              <PixelGrid grid={crestGrid(l)} px={5} label={`${name} crest`} />
              <div className="row" style={{ gap: 22, alignItems: 'flex-end' }}>
                <div className="stack" style={{ alignItems: 'center', gap: 6 }}>
                  <PixelGrid grid={kitGrid(l.home)} px={4} label="Home kit" />
                  <span className="lbl" style={{ color: 'var(--on-red)', fontSize: 9 }}>Home</span>
                </div>
                <div className="stack" style={{ alignItems: 'center', gap: 6 }}>
                  <PixelGrid grid={kitGrid(l.away)} px={4} label="Away kit" />
                  <span className="lbl" style={{ color: 'var(--on-red)', fontSize: 9 }}>Away</span>
                </div>
              </div>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 10, flexWrap: 'nowrap' }}>
              <span className="px" style={{ fontSize: 20, whiteSpace: 'nowrap' }}>{name || 'Your club'}</span>
              <span className="tag" style={{ background: l.cc1, color: '#FFF7E8' }}>{short || 'ABC'}</span>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
              <span className="lbl" style={{ color: 'var(--red)' }}>{nick}</span>
              <span className="lbl">{ground}</span>
            </div>
          </div>
          <button type="button" className="btn full" onClick={() => { shuffleNames(); shuffleCrest(); shuffleKits(); shuffleGround(); }}><Icon name="shuffle" size={14} /> Shuffle all</button>
        </div>
      </div>

      <div className="stack" style={{ gap: 22, flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div className="field" style={{ flex: '1 1 280px' }}>
            <label htmlFor="club-name">Club name</label>
            <div className="input"><input id="club-name" className="px" style={{ fontSize: 18 }} value={name} onChange={(e) => setName(e.target.value)} /></div>
          </div>
          <div className="field" style={{ width: 110 }}>
            <label htmlFor="club-short">Short</label>
            <div className="input"><input id="club-short" className="px" style={{ fontSize: 18, textTransform: 'uppercase' }} maxLength={3} value={short} onChange={(e) => setShort(e.target.value.toUpperCase())} /></div>
          </div>
          <div className="field" style={{ flex: '1 1 160px', maxWidth: 220 }}>
            <label htmlFor="club-nick">Nickname</label>
            <div className="input"><input id="club-nick" className="px" style={{ fontSize: 18 }} value={nick} onChange={(e) => setNick(e.target.value)} /></div>
          </div>
          <div className="field">
            <span className="lbl" aria-hidden>&nbsp;</span>
            <button type="button" className="btn" aria-label="Shuffle names" title="Shuffle names" onClick={shuffleNames} style={{ width: 48, padding: 0 }}><Icon name="shuffle" size={16} /></button>
          </div>
        </div>

        <Section label="Crest" onShuffle={shuffleCrest}>
          <div className="panel shadow">
            <Row label="Shape"><Thumbs label="Shape" items={CREST_SHAPES} on={l.shape} set={set('shape')} draw={(v) => <PixelGrid grid={crestGrid({ ...l, shape: v, emblem: 'none' })} px={2} />} /></Row>
            <Row label="Pattern"><Thumbs label="Pattern" items={CREST_PATTERNS} on={l.pattern} set={set('pattern')} draw={(v) => <PixelGrid grid={crestGrid({ ...l, pattern: v, emblem: 'none' })} px={2} />} /></Row>
            <Row label="Main colour"><Swatches label="Crest main colour" on={l.cc1} set={set('cc1')} /></Row>
            <Row label="Second colour"><Swatches label="Crest second colour" on={l.cc2} set={set('cc2')} /></Row>
            <Row label="Emblem"><Thumbs label="Emblem" items={EMBLEMS} on={l.emblem} set={set('emblem')} draw={(v) => (v === 'none' ? <NoneMark /> : <PixelGrid grid={crestGrid({ ...l, emblem: v })} px={2} />)} /></Row>
            <Row label="Emblem colour"><Swatches label="Emblem colour" on={l.cc3} set={set('cc3')} /></Row>
          </div>
        </Section>

        <Section label="Kits" onShuffle={shuffleKits}>
          <div className="panel shadow">
            <div style={{ padding: '14px 18px', borderBottom: '2px solid var(--ground-2)' }}>
              <div className="seg" style={{ maxWidth: 280 }}>
                <button type="button" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }} aria-pressed={side === 'home'} onClick={() => setSide('home')}><Icon name="home" size={14} /> Home</button>
                <button type="button" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }} aria-pressed={side === 'away'} onClick={() => setSide('away')}><Icon name="arrow" size={14} /> Away</button>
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
                <div className="input" style={{ flex: 1, minWidth: 0 }}><Icon name="flag" size={14} color="var(--ink-2)" /><input aria-label="Ground name" value={ground} onChange={(e) => setGround(e.target.value)} /></div>
                <div className="input" style={{ width: 110, flexShrink: 0 }}><span className="lbl">Est.</span><input aria-label="Founded" className="mono" value={est} maxLength={4} onChange={(e) => setEst(e.target.value)} /></div>
              </div>
            </Row>
            <Row label="Pitch">
              <Thumbs label="Pitch" items={PITCHES} on={l.pitch} set={set('pitch')} draw={(v) => <span style={{ width: 54, height: 54, background: pitchBg(v, 9), display: 'block' }} />} />
            </Row>
          </div>
        </Section>

        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn ghost"><Icon name="back" size={14} /> Back</button>
          <button type="button" className="btn primary large"><Icon name="check" size={16} /> Create game</button>
        </div>
      </div>
    </div>
    </div>
  );
}
export const MOCK_GAME = 'DRAF-TLE game #2';
