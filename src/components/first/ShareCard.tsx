// The result card, on the result screen and on the shared page.
import { Crest, Logo } from '@/components/ui';
import { scorers, verdict, type ResultCard } from '@/lib/first/card';
import { CardArt } from './Cards';

export function ShareCard({ card, word = verdict(card.score) }: { card: ResultCard; word?: string }) {
  const [a, b] = card.clubs;
  return (
    <section className="fd-share" aria-label="Result">
      <div className="fd-share-top"><Logo size={19} /><span className="px">{word}</span></div>
      <div className="fd-vs px">
        <div><Crest primary={a.primary} secondary={a.secondary} look={a.look} size={44} /><span>{a.name}</span></div>
        <b>{card.score[0]}-{card.score[1]}</b>
        <div><Crest primary={b.primary} secondary={b.secondary} look={b.look} size={44} /><span>{b.name}</span></div>
      </div>
      {card.goals.length > 0 && (
        <div className="fd-scorers">{[0, 1].map((t) => <div key={t}>{scorers(card, t as 0 | 1).map((s) => <span key={s}>{s}</span>)}</div>)}</div>
      )}
      <div className="fd-star">
        <CardArt id={card.star.id} name={card.star.name} role={card.star.role} />
        <div>
          <span className="lbl">Star player</span>
          <span className="px">{card.star.name}</span>
          {card.star.rating != null && <span className="px fd-rating">{card.star.rating.toFixed(1)}</span>}
        </div>
      </div>
      <div className="fd-xi">{card.xi.map((n) => <span key={n}>{n}</span>)}</div>
    </section>
  );
}
