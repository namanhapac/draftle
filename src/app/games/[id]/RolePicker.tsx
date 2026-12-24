'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DUTY_BY_KEY, type Duty } from '@/lib/engine/duties';
import { roleEffects } from '@/lib/engine/explain';
import { isTrait, TRAITS } from '@/lib/engine/traits';
import { Icon } from '@/components/ui';
import type { SquadPlayer } from './types';

// Player roles in the lineup editor: the button that opens the list of roles,
// and the card that says what a role does when the mouse rests on it.

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Something floating beside an element: under it, or above when there's no room; lined up with its left edge, or its right one. */
function Floating({ at, right, children, ...rest }: { at: DOMRect; right?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const { offsetWidth: w, offsetHeight: h } = el;
    const below = at.bottom + 6;
    const top = below + h <= window.innerHeight - 8 ? below : at.top - 6 - h >= 8 ? at.top - 6 - h : window.innerHeight - 8 - h;
    setPos({ left: Math.max(8, Math.min(right ? at.right - w : at.left, window.innerWidth - 8 - w)), top: Math.max(8, top) });
  }, [at, right]);
  return createPortal(
    <div ref={ref} {...rest} style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, opacity: pos ? 1 : 0 }}>{children}</div>,
    document.body,
  );
}

/** The habits he plays with whatever his role: his good foot and his traits. */
function Habits({ player }: { player: SquadPlayer }) {
  const traits = (player.traits ?? []).filter(isTrait);
  const keeper = player.roles[0] === 'GK';
  if ((!player.foot || keeper) && !traits.length) return null;
  return (
    <span className="role-habits">
      {player.foot && !keeper && <span>{player.foot}-footed. Weaker foot <b className="px">{player.weak_foot ?? 3}</b> of 5.</span>}
      {traits.map((t) => <span key={t}><b>{TRAITS[t].name}.</b> {TRAITS[t].says}</span>)}
    </span>
  );
}

/** What a player's role does, the skills it leans on, and his own habits. */
export function RoleCard({ at, right, player, duty, best }: { at: DOMRect; right?: boolean; player: SquadPlayer; duty: Duty; best: boolean }) {
  return (
    <Floating at={at} right={right} className="role-card" role="tooltip">
      <span className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
        <span className="px" style={{ fontSize: 18 }}>{duty.name}</span>
        {best && <BestFit />}
      </span>
      <span>{roleEffects(duty.key)}</span>
      <span className="role-suits">
        {duty.suits.map((a) => <span key={a}>{cap(a)} <b className="px">{Math.round(player.attrs[a])}</b></span>)}
      </span>
      <Habits player={player} />
    </Floating>
  );
}

const BestFit = () => <span className="tag best-fit"><Icon name="star" size={9} /> Best fit</span>;

export function RolePicker({ player, value, options, best, readOnly, onPick, hover }: {
  player: SquadPlayer; value: string; options: Duty[]; best: string; readOnly?: boolean;
  onPick: (key: string) => void;
  /** Mouse handlers that show the role card. */
  hover: React.HTMLAttributes<HTMLElement>;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const open = !!at;

  useEffect(() => {
    if (!open) return;
    const inside = (e: Event) => list.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node);
    const away = (e: Event) => { if (!inside(e)) setAt(null); };
    const gone = () => setAt(null);
    // only when the row itself moved: a feed scrolling elsewhere, or the tail of a scroll from before the click, doesn't count
    const moved = () => { const top = btn.current?.getBoundingClientRect().top; if (top === undefined || Math.abs(top - at!.top) > 2) gone(); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', gone);
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', gone);
    };
  }, [open, at]);

  const close = () => { setAt(null); btn.current?.focus({ preventScroll: true }); };
  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return close(); }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...list.current!.querySelectorAll<HTMLElement>('[role="option"]')];
    all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
  }

  const name = DUTY_BY_KEY.get(value)?.name ?? '';
  const star = value === best && <Icon name="star" size={10} color="var(--gold)" label="Best fit" />;
  if (readOnly) return <span className="role-btn" data-plain {...hover}><span className="role-btn-name">{name}</span>{star}</span>;
  return (
    <>
      <button
        ref={btn} type="button" className="role-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`Role for ${player.name}: ${name}`}
        {...hover}
        onClick={(e) => { e.stopPropagation(); hover.onPointerLeave?.(e as unknown as React.PointerEvent<HTMLElement>); setAt(open ? null : e.currentTarget.getBoundingClientRect()); }}
      >
        <span className="role-btn-name">{name}</span>{star}<Icon name="down" size={9} />
      </button>
      {at && (
        // a portal's events still reach the row it was opened from: keep them here
        <Floating at={at} right className="role-list" onClick={(e) => e.stopPropagation()} onKeyDown={onKey}>
          <div ref={list} role="listbox" aria-label={`Roles for ${player.name}`}>
            {options.map((d) => (
              <button key={d.key} type="button" role="option" aria-selected={d.key === value} onClick={() => { onPick(d.key); close(); }}>
                <span className="row" style={{ gap: 8, justifyContent: 'space-between', flexWrap: 'nowrap' }}><b>{d.name}</b>{d.key === best && <BestFit />}</span>
                <span>{roleEffects(d.key)}</span>
              </button>
            ))}
          </div>
        </Floating>
      )}
    </>
  );
}
