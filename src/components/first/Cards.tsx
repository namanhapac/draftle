'use client';
// Three cards, take one. Used on the landing page and in every round after it.
import { Icon, initials, lineOf, LINE_COLOUR } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import type { FirstCard } from '@/lib/first/deal';

export function CardArt({ id, name, role }: { id: string; name: string; role: string }) {
  const src = portraitUrl(id);
  return (
    <div className="fd-art" style={src ? undefined : { background: LINE_COLOUR[lineOf(role)] }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" className="px-img" /> : <b aria-hidden="true">{initials(name)}</b>}
    </div>
  );
}

export function Cards({ cards, role, most, taken, rival, rivalTag = 'Rival takes', onTake }: {
  cards: FirstCard[]; role: string; /** The most this pick may cost. */ most: number;
  taken: number | null; rival: number | null; rivalTag?: string; onTake: (i: number) => void;
}) {
  return (
    <div className="fd-cards">
      {cards.map((p, i) => {
        const dear = p.price > most;
        return (
          <button key={p.id} type="button" className={`fd-card${dear ? ' dear' : ''}`} disabled={dear || taken !== null} onClick={() => onTake(i)}
            aria-label={`${dear ? 'Too dear' : 'Take'}: ${p.name}, rated ${p.ovr}, £${p.price}M`}>
            <CardArt id={p.id} name={p.name} role={role} />
            <span className="fd-ovr px">{p.ovr}</span>
            <span className="fd-name px">{p.name}</span>
            <span className="fd-sub mono"><span>{role}</span><span>£{p.price}M</span></span>
            <span className="fd-take"><Icon name={dear ? 'x' : 'plus'} size={12} /> {dear ? 'Too dear' : 'Take'}</span>
            {taken === i && <span className="fd-tag px you">Yours</span>}
            {rival === i && <span className={`fd-tag px riv${taken === i ? ' too' : ''}`}>{rivalTag}</span>}
          </button>
        );
      })}
    </div>
  );
}
