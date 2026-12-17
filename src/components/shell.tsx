// Page shells shared by the non-game screens.
import Link from 'next/link';
import { Icon, Wordmark } from './ui';

export function TopBar({ right, border = true }: { right?: React.ReactNode; border?: boolean }) {
  return (
    <header className="topbar" style={{ borderBottom: border ? '2px solid var(--ink)' : 0, padding: '18px 40px' }}>
      <Wordmark size={22} />
      {right}
    </header>
  );
}

export function CloseLink({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, textDecoration: 'none' }}>
      <Icon name="x" size={12} /> Close
    </Link>
  );
}

const STEPS = ['Account', 'Mode', 'Club', 'Lobby'];

/** Progress through "account, mode, club, lobby". */
export function Steps({ at }: { at: number }) {
  return (
    <ol aria-label="Progress" style={{ display: 'flex', gap: 8, listStyle: 'none', padding: 0, margin: '0 0 28px' }}>
      {STEPS.map((s, i) => (
        <li key={s} aria-current={i === at ? 'step' : undefined} style={{ flex: 1, maxWidth: 134, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ height: 10, borderRadius: 2, border: '2px solid var(--ink)', background: i < at ? 'var(--ink)' : i === at ? 'var(--red)' : 'var(--ground-3)', borderColor: i > at ? 'var(--ground-3)' : 'var(--ink)' }} />
          <span className="lbl" style={{ fontSize: 10, color: i > at ? 'var(--ground-3)' : 'var(--ink-2)' }}>{s}</span>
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
