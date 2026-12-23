'use client';
// The manager avatar in the top bar opens this menu.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Figurine } from './Figurine';
import { Icon, type IconName } from './ui';
import { shortName, type Look } from '@/lib/kit';

export function ProfileMenu({ name, look, staff }: { name: string; look: Look | null; staff?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  async function signOut() {
    await createClient().auth.signOut();
    router.replace('/');
  }

  const items: [string, string, IconName][] = [
    ['/games', 'My games', 'home'],
    ['/manager', 'Edit manager', 'user'],
    ['/account', 'Account and billing', 'gear'],
    ...(staff ? [['/admin/figurines', 'Figurine workshop', 'lock'], ['/admin/screens', 'Screen viewer', 'list'], ['/admin/funnel', 'New players', 'chart']] as [string, string, IconName][] : []),
  ];

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="pm-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{shortName(name)}</span>
        <Figurine look={look} size={48} label="Your manager" />
        <Icon name="down" size={12} />
      </button>
      {open && (
        <div role="menu" className="pm-menu">
          <div className="row" style={{ gap: 12, padding: '14px 16px', borderBottom: '2px solid var(--ink)', flexWrap: 'nowrap' }}>
            <Figurine look={look} size={48} />
            <span className="px" style={{ fontSize: 18, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shortName(name)}</span>
          </div>
          {items.map(([href, label, icon]) => (
            <Link key={href} role="menuitem" href={href} className="pm-item" onClick={() => setOpen(false)}><Icon name={icon} size={12} /> {label}</Link>
          ))}
          <button role="menuitem" type="button" className="pm-item" onClick={signOut} style={{ borderTop: '2px solid var(--ground-2)', color: 'var(--red)' }}>
            <Icon name="out" size={12} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
