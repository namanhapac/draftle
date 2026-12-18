'use client';
// Figurine workshop (team only): assemble figurines by hand from the kit, keep
// them in a library so managers, players and bots stay consistent, and put a
// hand-made look on any manager. Access is enforced by RLS (is_staff).
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';
import { Figurine, KitLayers } from '@/components/Figurine';
import { LookRows } from '@/components/ManagerEditor';
import { BACKGROUND_SWATCHES, CELLS, DEFAULT_PICKS, LAYER_ORDER, asLook, lookOf, sortLayers, type Look, type Picks } from '@/lib/kit';

type Kind = 'manager' | 'player' | 'bot';
interface Fig { id: string; name: string; kind: Kind; ref: string | null; recipe: Look; updated_at: string }
interface Person { id: string; display_name: string }

const KINDS: [Kind, string][] = [['manager', 'Manager'], ['player', 'Player'], ['bot', 'Bot']];
const GROUPS = LAYER_ORDER.map((g) => [g, Object.keys(CELLS).filter((k) => k.startsWith(g + '-'))] as const);

export default function Workshop() {
  const userId = useRequireUser();
  const sb = useMemo(() => createClient(), []);
  const [staff, setStaff] = useState<boolean | null>(null);
  const [lib, setLib] = useState<Fig[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [filter, setFilter] = useState<'all' | Kind>('all');

  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState('New figurine');
  const [kind, setKind] = useState<Kind>('manager');
  const [ref, setRef] = useState('');
  const [picks, setPicks] = useState<Picks>(DEFAULT_PICKS);
  const [manual, setManual] = useState<string[] | null>(null); // hand-picked layers override the pickers
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const look: Look = manual ? { layers: sortLayers(manual), bg: picks.bg } : lookOf(picks);

  const load = useCallback(async () => {
    const { data } = await sb.from('figurines').select('id, name, kind, ref, recipe, updated_at').order('updated_at', { ascending: false });
    setLib((data ?? []) as Fig[]);
  }, [sb]);

  useEffect(() => {
    if (!userId) return;
    sb.from('profiles').select('is_staff').eq('id', userId).maybeSingle().then(({ data }) => {
      setStaff(!!data?.is_staff);
      if (!data?.is_staff) return;
      load();
      sb.from('profiles').select('id, display_name').order('display_name').limit(500).then(({ data: p }) => setPeople((p ?? []) as Person[]));
    });
  }, [userId, sb, load]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2200);
    return () => clearTimeout(t);
  }, [msg]);

  function open(f: Fig | null) {
    const l = f ? asLook(f.recipe) : null;
    setId(f?.id ?? null);
    setName(f?.name ?? 'New figurine');
    setKind(f?.kind ?? 'manager');
    setRef(f?.ref ?? '');
    setPicks(l?.picks ?? { ...DEFAULT_PICKS, bg: l?.bg ?? 0 });
    setManual(l && !l.picks ? l.layers : null);
  }

  async function save() {
    const row = { name: name.trim() || 'Figurine', kind, ref: ref.trim() || null, recipe: look, updated_at: new Date().toISOString() };
    const res = id
      ? await sb.from('figurines').update(row).eq('id', id).select('id').single()
      : await sb.from('figurines').insert(row).select('id').single();
    if (res.error) return setMsg(res.error.message);
    setId(res.data.id);
    setMsg('Saved to library');
    load();
  }

  async function remove() {
    if (!id) return;
    const { error } = await sb.from('figurines').delete().eq('id', id);
    if (error) return setMsg(error.message);
    open(null);
    setMsg('Deleted');
    load();
  }

  async function applyTo() {
    if (!target) return;
    const { error } = await sb.rpc('staff_set_manager_look', { p_user_id: target, p_look: look });
    setMsg(error ? error.message : `Look set for ${people.find((p) => p.id === target)?.display_name ?? 'manager'}`);
  }

  function toggleLayer(key: string) {
    const group = key.split('-')[0];
    const base = manual ?? look.layers;
    const without = base.filter((k) => k.split('-')[0] !== group);
    setManual(base.includes(key) ? without : [...without, key]);
  }

  async function png() {
    const img = new Image();
    img.src = '/kit/kit-sheet.png';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 24;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = BACKGROUND_SWATCHES[picks.bg] ?? '#F6EEDC';
    ctx.fillRect(0, 0, 24, 24);
    for (const k of look.layers) {
      const i = CELLS[k];
      ctx.drawImage(img, (i % 16) * 24, Math.floor(i / 16) * 24, 24, 24, 0, 0, 24, 24);
    }
    const big = document.createElement('canvas');
    big.width = big.height = 240;
    const b = big.getContext('2d')!;
    b.imageSmoothingEnabled = false;
    b.drawImage(c, 0, 0, 240, 240);
    const a = document.createElement('a');
    a.href = big.toDataURL('image/png');
    a.download = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'figurine'}.png`;
    a.click();
  }

  if (staff === false) {
    return (
      <div className="narrow">
        <div className="empty">Not found</div>
        <p><Link className="btn" href="/games"><Icon name="back" /> Home</Link></p>
      </div>
    );
  }
  if (!staff) return <TopBar />;

  const shown = filter === 'all' ? lib : lib.filter((f) => f.kind === filter);

  return (
    <div style={{ minHeight: '100vh' }}>
      <TopBar right={<Link href="/games" className="btn small"><Icon name="home" size={12} /> Home</Link>} />
      <main className="page" style={{ maxWidth: 1400, paddingTop: 32 }}>
        <div className="row" style={{ gap: 14, marginBottom: 24 }}>
          <h1 className="title" style={{ fontSize: 48 }}>Figurine workshop</h1>
          <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)', display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="lock" size={10} /> Team only</span>
        </div>
        <div className="ws">
          <section className="panel shadow" style={{ overflow: 'hidden' }}>
            <div className="stack" style={{ gap: 14, padding: 18, borderBottom: '2px solid var(--ink)' }}>
              <div className="seg" role="group" aria-label="Kind">
                {KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
              </div>
              <div className="field">
                <label htmlFor="fig-name">Name</label>
                <div className="input"><input id="fig-name" className="px" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
              </div>
              {kind === 'player' && (
                <div className="field">
                  <label htmlFor="fig-ref">Player id</label>
                  <div className="input"><input id="fig-ref" className="mono" value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} placeholder="kylian-mbappe" /></div>
                </div>
              )}
            </div>
            <LookRows p={picks} setP={(v) => { setManual(null); setPicks(v); }} stacked />
          </section>

          <div className="stack" style={{ gap: 18, alignItems: 'center' }}>
            <div style={{ position: 'relative', boxShadow: '6px 6px 0 var(--ink)' }}>
              <Figurine look={look} size={384} label={name} />
              <span aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', backgroundImage: 'linear-gradient(rgba(34,32,28,.12) 1px, transparent 1px), linear-gradient(90deg, rgba(34,32,28,.12) 1px, transparent 1px)', backgroundSize: '16px 16px' }} />
            </div>
            <div className="row" style={{ gap: 18, alignItems: 'flex-end' }}>
              {[96, 48, 24].map((s) => (
                <span key={s} className="stack" style={{ gap: 6, alignItems: 'center' }}>
                  <Figurine look={look} size={s} />
                  <span className="lbl" style={{ fontSize: 9 }}>{s}</span>
                </span>
              ))}
            </div>
            <div className="panel dark" style={{ width: '100%', padding: '14px 18px', boxShadow: 'none' }}>
              <div className="lbl" style={{ color: 'var(--muted)', marginBottom: 8 }}>Recipe</div>
              <code className="mono" style={{ fontSize: 13, wordBreak: 'break-all' }}>{JSON.stringify(manual ? look : (look.picks ?? look))}</code>
            </div>
            <div className="row" style={{ width: '100%', gap: 10, flexWrap: 'nowrap' }}>
              <button className="btn primary large" style={{ flex: 1, justifyContent: 'center' }} onClick={save}><Icon name="check" size={14} /> {id ? 'Save changes' : 'Save to library'}</button>
              <button className="btn large" onClick={png} aria-label="Download PNG"><Icon name="share" size={14} /> PNG</button>
              <button className="btn large" onClick={() => open(null)} aria-label="New figurine"><Icon name="plus" size={14} /></button>
              {id && <button className="btn large" onClick={remove} aria-label="Delete figurine"><Icon name="x" size={14} /></button>}
            </div>

            <details className="panel" style={{ width: '100%' }}>
              <summary style={{ padding: '12px 18px', fontWeight: 700, cursor: 'pointer' }}>Hand-pick layers {manual && <span className="tag" style={{ marginLeft: 8 }}>Manual</span>}</summary>
              <div className="stack" style={{ gap: 12, padding: '4px 18px 18px' }}>
                {GROUPS.map(([g, keys]) => (
                  <div key={g} className="stack" style={{ gap: 6 }}>
                    <span className="lbl">{g}</span>
                    <div className="row" style={{ gap: 4 }}>
                      {keys.map((k) => (
                        <button key={k} type="button" title={k} aria-label={k} aria-pressed={look.layers.includes(k)} onClick={() => toggleLayer(k)}
                          style={{ position: 'relative', width: 36, height: 36, padding: 0, cursor: 'pointer', overflow: 'hidden', border: '2px solid var(--ink)', borderRadius: 2, background: 'var(--card)', outline: look.layers.includes(k) ? '3px solid var(--red)' : undefined }}>
                          <KitLayers layers={[k]} k={1.5} ox={0} oy={0} />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>

            <div className="panel" style={{ width: '100%', padding: 16 }}>
              <div className="lbl" style={{ marginBottom: 8 }}>Put this look on a manager</div>
              <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                <select className="plain" style={{ flex: 1, minWidth: 0 }} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Manager">
                  <option value="">Choose a manager</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
                </select>
                <button className="btn" onClick={applyTo} disabled={!target}><Icon name="user" size={12} /> Apply</button>
              </div>
            </div>
          </div>

          <section className="panel shadow" style={{ alignSelf: 'start' }}>
            <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Library</h2><span className="mono">{lib.length} saved</span></div>
            <div style={{ padding: 16 }}>
              <div className="seg" role="group" aria-label="Filter" style={{ marginBottom: 14 }}>
                {([['all', 'All'], ['manager', 'Managers'], ['player', 'Players'], ['bot', 'Bots']] as const).map(([k, l]) => (
                  <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)} style={{ padding: '8px 6px', fontSize: 13 }}>{l}</button>
                ))}
              </div>
              {shown.length === 0 ? <div className="empty">Empty</div> : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {shown.map((f) => (
                    <button key={f.id} type="button" onClick={() => open(f)} className="stack"
                      style={{ gap: 6, alignItems: 'center', padding: 8, cursor: 'pointer', background: 'var(--card)', color: 'var(--ink)', border: '2px solid var(--ink)', borderRadius: 4, outline: f.id === id ? '3px solid var(--red)' : undefined }}>
                      <Figurine look={asLook(f.recipe)} size={72} />
                      <span className="px" style={{ fontSize: 14, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                      <span className="tag" style={{ fontSize: 8 }}>{f.kind}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
      {msg && <div className="toast" role="status">{msg}</div>}
    </div>
  );
}
