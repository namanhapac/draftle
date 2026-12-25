'use client';
import { regionGuess } from '@/lib/region';
import { TEST_ENGINE_OPEN } from '@/lib/test-engine';
import { useState } from 'react';
import { Icon } from '@/components/ui';
import { PixelGrid } from '@/components/PixelGrid';
import { asClubLook, crestGrid, kitGrid, legacyLook, pitchBg } from '@/lib/club-look';
import { MODE_LABEL, type Club, type Game, type Manager } from './types';

type Mode = Game['mode'];
const MODES: { id: Mode; line: string }[] = [
  { id: 'league', line: 'Most points wins' },
  { id: 'tournament', line: 'Groups, then knockouts' },
  { id: 'quick', line: '1v1, one match' },
];
const BUDGETS = [200, 300, 400, 500];

/** Matchdays for n clubs, matching generate_fixtures in the database. */
function matchdays(mode: Mode, n: number, legs = 2, knockout = 'semis') {
  const rounds = (k: number) => (k % 2 === 0 ? k - 1 : k);
  const ko = knockout === 'final' ? 1 : 2;
  if (mode === 'league') return legs * rounds(n);
  if (mode === 'quick') return rounds(n);
  if (n <= 5) return rounds(n) + ko;
  return Math.max(rounds(Math.ceil(n / 2)), rounds(Math.floor(n / 2))) + ko;
}

function Seg<T extends string | number>({ options, value, onChange, label, fmt = String, disabled }: {
  options: T[]; value: T; onChange: (v: T) => void; label: string; fmt?: (v: T) => string; disabled?: boolean;
}) {
  // only the host can change the rules: everyone else reads them, with nothing that looks pressable
  if (disabled) return <span className="px" style={{ fontSize: 18 }}>{fmt(value)}</span>;
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={String(o)} type="button" aria-pressed={o === value} onClick={() => onChange(o)}>{fmt(o)}</button>)}
    </div>
  );
}

export function Lobby({ game, clubs, managers, userId, onStart, call, onEditClub, onInvite, awaited }: {
  game: Game; clubs: Club[]; managers: Map<string, Manager>; userId: string; onStart: () => void; onEditClub: () => void; onInvite: () => void; awaited: string | null;
  call: (fn: string, args: Record<string, unknown>, quiet?: boolean) => Promise<boolean>;
}) {
  const isHost = game.host_id === userId;
  const myClub = clubs.find((c) => c.owner_id === userId);
  // staff hosts can play a game on the engine being tested; it only applies while every manager is staff
  const pickEngine = isHost && !!myClub && !!managers.get(myClub.id)?.staff;
  const outsiders = clubs.filter((c) => c.owner_id && !managers.get(c.id)?.staff).length;
  const fill = !!game.fill_bots && game.mode !== 'quick';
  const ready = clubs.length >= game.min_players || fill;
  const rules = (args: Record<string, unknown>) => call('update_game_rules', { p_game_id: game.id, ...args });
  const [starting, setStarting] = useState(false);
  async function start() {
    setStarting(true);
    // empty seats are filled with bots at kick-off
    if (fill) for (let i = clubs.length; i < game.max_players; i++) await call('add_bot', { p_game_id: game.id }, true);
    onStart();
    setStarting(false);
  }
  const [name, setName] = useState(game.name);
  const [seen, setSeen] = useState(game.name);
  if (seen !== game.name) { setSeen(game.name); setName(game.name); }

  const save = (patch: Partial<Pick<Game, 'name' | 'mode' | 'budget_m' | 'squad_size' | 'pick_seconds'>>) => {
    const g = { ...game, ...patch };
    call('update_game_settings', { p_game_id: game.id, p_name: g.name, p_mode: g.mode, p_budget_m: g.budget_m, p_squad_size: g.squad_size, p_pick_seconds: g.pick_seconds });
  };
  const budgets = BUDGETS.includes(game.budget_m) ? BUDGETS : [...BUDGETS, game.budget_m].sort((a, b) => a - b);
  const look = myClub ? asClubLook(myClub.club_look) ?? legacyLook(myClub.primary_color, myClub.secondary_color) : null;
  const n = fill ? game.max_players : Math.max(clubs.length, game.min_players);

  return (
    <div className="stack" style={{ gap: 24, padding: '28px 32px 64px', maxWidth: 1180 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 16 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <span className="lbl">Lobby</span>
          {isHost ? (
            <label className="lobby-title">
            <input aria-label="Game name" className="px lobby-name" value={name} maxLength={60}
              onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== game.name && save({ name: name.trim() })}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
              <Icon name="edit" size={18} />
            </label>
          ) : <h1 className="title" style={{ margin: '6px 0 0' }}>{game.name}</h1>}
        </div>
      </div>

      <div className="row" style={{ gap: 24, alignItems: 'stretch' }}>
        <section className="panel" aria-label="Format and rules" style={{ flex: '999 1 440px', minWidth: 0 }}>
          <div className="panel-head"><span className="lbl">Format</span></div>
          {isHost && <div role="radiogroup" aria-label="Format" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, padding: 18 }}>
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={game.mode === m.id} className="fmt-pick" onClick={() => game.mode !== m.id && save(m.id === 'quick' ? { mode: m.id, squad_size: 14, pick_seconds: 30 } : { mode: m.id })}>
                <span className="px" style={{ fontSize: 20 }}>{MODE_LABEL[m.id]}</span>
                <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>{m.line}</span>
              </button>
            ))}
          </div>}
          <div style={{ display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr)', alignItems: 'center', gap: isHost ? '12px 16px' : '20px 16px', padding: isHost ? '0 18px 18px' : 18 }}>
            {!isHost && <><span style={{ fontWeight: 700 }}>Format</span><span className="px" style={{ fontSize: 18 }}>{MODE_LABEL[game.mode]}</span></>}
            {game.mode !== 'quick' && (
              <>
                <span style={{ fontWeight: 700 }}>Managers</span>
                <Seg label="Managers" options={[4, 5, 6, 7, 8]} value={game.max_players} onChange={(v) => rules({ p_max_players: v })} disabled={!isHost} />
                <span style={{ fontWeight: 700 }}>Empty seats</span>
                <Seg label="Empty seats" options={['Wait for people', 'Fill with bots']} value={fill ? 'Fill with bots' : 'Wait for people'} onChange={(v) => rules({ p_fill_bots: v === 'Fill with bots' })} disabled={!isHost} />
              </>
            )}
            {game.mode === 'league' && (
              <>
                <span style={{ fontWeight: 700 }}>Rounds</span>
                <Seg label="Rounds" options={['Home and away', 'Once each']} value={game.legs === 1 ? 'Once each' : 'Home and away'} onChange={(v) => rules({ p_legs: v === 'Once each' ? 1 : 2 })} disabled={!isHost} />
              </>
            )}
            {game.mode === 'tournament' && (
              <>
                <span style={{ fontWeight: 700 }}>Knockouts</span>
                <Seg label="Knockouts" options={['Semis + final', 'Final only']} value={game.knockout === 'final' ? 'Final only' : 'Semis + final'} onChange={(v) => rules({ p_knockout: v === 'Final only' ? 'final' : 'semis' })} disabled={!isHost} />
              </>
            )}
            {(game.mode === 'quick' || fill || clubs.some((c) => c.is_bot)) && (
              <>
                <span style={{ fontWeight: 700 }}>Bot level</span>
                <Seg label="Bot level" options={['Easy', 'Normal', 'Hard']} value={({ easy: 'Easy', hard: 'Hard' } as Record<string, string>)[game.bot_level ?? ''] ?? 'Normal'} onChange={(v) => rules({ p_bot_level: v.toLowerCase() })} disabled={!isHost} />
              </>
            )}
            <span style={{ fontWeight: 700 }}>Budget</span>
            <Seg label="Budget" options={budgets} value={game.budget_m} onChange={(v) => save({ budget_m: v })} fmt={(v) => `£${v}M`} disabled={!isHost} />
            <span style={{ fontWeight: 700 }}>Squad size</span>
            <Seg label="Squad size" options={game.mode === 'quick' ? [11, 14, 16] : [14, 16, 18]} value={game.squad_size} onChange={(v) => save({ squad_size: v })} disabled={!isHost} />
            <span style={{ fontWeight: 700 }}>Pick timer</span>
            <Seg label="Pick timer" options={game.mode === 'quick' ? [15, 30, 45] : [30, 45, 60]} value={game.pick_seconds} onChange={(v) => save({ pick_seconds: v })} fmt={(v) => `${v}s`} disabled={!isHost} />
            <span style={{ fontWeight: 700 }}>Lobby</span>
            <Seg label="Lobby" options={['Public', 'Private']} value={game.is_public ? 'Public' : 'Private'} disabled={!isHost}
              onChange={(v) => call('set_lobby_public', { p_game_id: game.id, p_public: v === 'Public', p_region: game.region ?? regionGuess() })} />
            <span style={{ fontWeight: 700 }}>Team talks</span>
            <Seg label="Team talks" options={['On', 'Off']} value={game.team_talks === false ? 'Off' : 'On'} disabled={!isHost}
              onChange={(v) => call('set_team_talks', { p_game_id: game.id, p_on: v === 'On' })} />
            <span style={{ fontWeight: 700 }}>Injured players</span>
            <Seg label="Injured players" options={['Can play', "Can't play"]} value={game.injured_players === false ? "Can't play" : 'Can play'} disabled={!isHost}
              onChange={(v) => call('set_injured_players', { p_game_id: game.id, p_on: v === 'Can play' })} />
            {TEST_ENGINE_OPEN && pickEngine && (
              <>
                <span className="row" style={{ gap: 8, fontWeight: 700 }}>Engine <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}>Staff</span></span>
                <span className="stack" style={{ gap: 6 }}>
                  <Seg label="Engine" options={['Live', 'Test']} value={game.test_engine ? 'Test' : 'Live'}
                    onChange={(v) => call('set_test_engine', { p_game_id: game.id, p_on: v === 'Test' })} />
                  {game.test_engine && outsiders > 0 && <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>Matches use the live engine because not every manager here is staff.</span>}
                </span>
              </>
            )}
          </div>
        </section>

        {myClub && look && (
          <section className="panel" aria-label="Your club" style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="panel-head"><span className="lbl">Your club</span><span className="tag">{myClub.short_code}</span></div>
            <div style={{ flex: 1, minHeight: 190, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, background: pitchBg(look.pitch), borderBottom: '2px solid var(--ink)', padding: 16 }}>
              <PixelGrid grid={crestGrid(look)} px={4} label={`${myClub.name} crest`} />
              <span className="stack" style={{ gap: 6 }}>
                <PixelGrid grid={kitGrid(look.home)} px={3} label="Home kit" />
                <PixelGrid grid={kitGrid(look.away)} px={3} label="Away kit" />
              </span>
            </div>
            <div style={{ padding: '14px 18px' }}>
              <div className="px" style={{ fontSize: 22 }}>{myClub.name}</div>
              {myClub.nickname && <span className="lbl" style={{ color: 'var(--red)' }}>{myClub.nickname}</span>}
            </div>
            <div style={{ padding: '0 18px 18px' }}>
              <button className="btn full" onClick={onEditClub}><Icon name="shirt" size={14} /> Edit club</button>
            </div>
          </section>
        )}
      </div>

      <section className="panel dark row lobby-go" style={{ justifyContent: 'space-between', padding: '16px 18px', gap: 16 }}>
        <span className="row" style={{ gap: 24 }}>
          {([['Managers', `${clubs.length}/${game.max_players}`], ['Picks', `${n * game.squad_size}`], ['Matchdays', `${matchdays(game.mode, n, game.legs ?? 2, game.knockout ?? 'semis')}`]] as const).map(([k, v]) => (
            <span key={k} className="row" style={{ gap: 8 }}><span className="lbl" style={{ color: 'var(--muted)' }}>{k}</span><span className="px" style={{ fontSize: 18 }}>{v}</span></span>
          ))}
        </span>
        {isHost && !ready ? (
          // never a dead button: the two ways to fill the seats are the next step
          <span className="row" style={{ gap: 14 }}>
            {awaited
              ? <span className="row" role="status" style={{ gap: 8, fontWeight: 700 }}><Icon name="clock" /> Waiting for {awaited}</span>
              : <span style={{ fontWeight: 700 }}>{game.min_players - clubs.length} more to start</span>}
            <button className="btn large" onClick={() => (game.mode === 'quick' ? call('add_bot', { p_game_id: game.id }) : rules({ p_fill_bots: true }))}><Icon name="bot" size={16} /> Fill with bots</button>
            <button className="btn primary large" onClick={onInvite}><Icon name="share" size={16} /> Invite friends</button>
          </span>
        ) : isHost ? (
          <span className="row" style={{ gap: 14 }}>
            {awaited && <span className="row" role="status" style={{ gap: 8, fontWeight: 700 }}><Icon name="clock" /> Waiting for {awaited}</span>}
            <button className="btn primary large" disabled={starting} onClick={start} style={{ minWidth: 220 }}>
              <Icon name="play" /> {fill && clubs.length < game.max_players ? 'Start with bots' : 'Start draft'}
            </button>
          </span>
        ) : (
          <span className="row" style={{ gap: 8, fontWeight: 700 }}><Icon name="clock" /> Waiting for the host to start</span>
        )}
      </section>
    </div>
  );
}
