// Page shells shared by the non-game screens.
import Link from 'next/link';
import { Icon, Logo, Wordmark } from './ui';

/** `back` turns the logo into the way back, top left, the same as in a game room. */
export function TopBar({ right, back, border = true }: { right?: React.ReactNode; back?: { href: string; label: string }; border?: boolean }) {
  return (
    <header className="topbar" style={{ borderBottom: border ? '2px solid var(--ink)' : 0, padding: '18px 40px' }}>
      {back ? (
        <Link href={back.href} className="bar-home light" aria-label={back.label} title={back.label}>
          <Icon name="back" size={14} /><Logo size={18} />
        </Link>
      ) : <Wordmark size={22} />}
      {right}
    </header>
  );
}

export const TO_GAMES = { href: '/games', label: 'My games' };

/** First visit: account, manager, then wherever you were heading. */
export function Steps({ at, next }: { at: number; next?: string | null }) {
  const last = next?.startsWith('/join') ? 'Join' : next?.startsWith('/games/new') ? 'Play' : 'My games';
  return (
    <ol aria-label="Progress" style={{ display: 'flex', gap: 8, listStyle: 'none', padding: 0, margin: '0 0 24px' }}>
      {['Account', 'Manager', last].map((s, i) => (
        <li key={s} aria-current={i === at ? 'step' : undefined} style={{ flex: 1, maxWidth: 134, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ height: 10, borderRadius: 2, border: '2px solid', background: i < at ? 'var(--ink)' : i === at ? 'var(--red)' : 'var(--ground-3)', borderColor: i > at ? 'var(--ground-3)' : 'var(--ink)' }} />
          <span className="lbl" style={{ fontSize: 10 }}>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** Striped pitch panel for split screens. */
export function PitchPanel({ children }: { children?: React.ReactNode }) {
  return (
    <div
      style={{
        position: 'relative', minHeight: 560, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        background: 'repeating-linear-gradient(90deg, var(--pitch-2) 0 80px, var(--pitch) 80px 160px)', borderRight: '2px solid var(--ink)',
      }}
    >
      {children}
    </div>
  );
}

/** Two-column split: pitch art on the left, form on the right. Stacks on phones. */
export function Split({ art, children }: { art: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="split">
      <div className="split-art">{art}</div>
      <div className="split-body">{children}</div>
    </div>
  );
}
