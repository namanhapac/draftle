'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Crest, Icon } from './ui';
import { Figurine } from './Figurine';
import { StartsIn } from '@/app/games/[id]/StartsIn';
import { useActiveGames } from '@/lib/hooks/useActiveGames';
import { useLiveScore } from '@/lib/hooks/useLiveScore';
import { nextSteps, type Step } from '@/lib/next-steps';
import { TO_KICKOFF, useHereNow } from './here';

const club = (s: Step, size: number) => <Crest primary={s.crest.primary_color} secondary={s.crest.secondary_color} look={s.crest.club_look} size={size} />;

/** The words and the clock of a step, with the live score for a match. */
export function useStepText(s: Step | undefined) {
  const live = useLiveScore(s?.match?.id);
  const sub = s?.match ? `${s.sub} · ${s.match.home} ${live ? `${live.score[0]} – ${live.score[1]}` : 'v'} ${s.match.away}` : s?.sub;
  return { sub, clock: s?.match ? live?.minute ?? null : s?.until ? <StartsIn key={s.until} at={s.until} bare /> : null };
}

/** Links to the game's kick-off, also from another tab of the same game. */
export function StepLink({ s, className, children, onClick }: { s: Step; className: string; children: React.ReactNode; onClick?: () => void }) {
  return (
    <Link href={s.href} className={className} onClick={() => { onClick?.(); if (window.location.pathname === s.href) window.dispatchEvent(new Event(TO_KICKOFF)); }}>{children}</Link>
  );
}

function MoreRow({ s, onGo }: { s: Step; onGo: () => void }) {
  const { sub } = useStepText(s);
  return (
    <li className="next-row">
      {s.look !== undefined ? <Figurine look={s.look} size={48} /> : club(s, 44)}
      <span className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
        <span className="px" style={{ fontSize: 20, lineHeight: 1 }}>{s.title}</span>
        <span className="muted" style={{ fontSize: 14 }}>{sub}</span>
      </span>
      <StepLink s={s} className="btn small" onClick={onGo}><Icon name={s.icon} size={12} /> {s.cta}</StepLink>
    </li>
  );
}

/** Above every screen: the most urgent thing waiting for you in any of your games, and the rest behind "+N more".
 *  Not on home (its top card), nor while you play a match. */
export function NextBanner() {
  const path = usePathname();
  const off = path === '/games' || path.startsWith('/admin') || path.startsWith('/login') || path.startsWith('/manager');
  return off ? null : <Banner path={path} />;
}

function Banner({ path }: { path: string }) {
  const here = useHereNow();
  const active = useActiveGames(path);
  const steps = useMemo(() => (active && !here.hush ? nextSteps(active.userId, active.data).steps.filter((s) => s.gameId !== here.game && !(s.href === path && path.includes('/match/'))) : []), [active, here, path]);
  const [open, setOpen] = useState<string | null>(null);
  const s = steps[0], more = steps.slice(1);
  const showing = open === path && more.length > 0;
  const { sub, clock } = useStepText(s);
  useEffect(() => {
    if (!showing) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as HTMLElement).closest('.next-banner')) setOpen(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [showing]);
  if (!s) return null;
  return (
    <section className="next-banner" data-tone={s.tone} aria-label="Your next step">
      {s.look !== undefined ? <Figurine look={s.look} size={48} /> : club(s, 44)}
      <span className="stack" style={{ gap: 4, minWidth: 0 }}>
        <span className="px" style={{ fontSize: 24, lineHeight: 1 }}>{s.title}</span>
        <span className="next-sub">{sub}</span>
      </span>
      <span style={{ flex: 1 }} />
      {clock && <span className="px next-clock">{clock}</span>}
      <StepLink s={s} className="btn next-go"><Icon name={s.icon} size={14} /> {s.cta}</StepLink>
      {more.length > 0 && <button className="btn next-more" aria-expanded={showing} onClick={() => setOpen(showing ? null : path)}>+{more.length} more <Icon name="down" size={12} /></button>}
      {showing && <ul className="panel next-list">{more.map((m) => <MoreRow key={m.gameId} s={m} onGo={() => setOpen(null)} />)}</ul>}
    </section>
  );
}
