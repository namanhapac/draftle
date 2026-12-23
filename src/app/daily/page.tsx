'use client';
// Today's draft: the first pick until you have played, then the day's table.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { FirstPick } from '@/components/first/FirstPick';
import { ShareCard } from '@/components/first/ShareCard';
import { Figurine } from '@/components/Figurine';
import { TO_GAMES, TopBar } from '@/components/shell';
import { Crest, Icon, Loader } from '@/components/ui';
import { dailySeed, dayOf, untilNext, type DailyRow } from '@/lib/first/daily';
import { ROUNDS } from '@/lib/first/deal';
import { stopCounting } from '@/lib/first/steps';
import { asLook, shortName } from '@/lib/kit';

export default function DailyPage() {
  const userId = useRequireUser();
  const [got, setGot] = useState<{ day: string; next: string; rows: DailyRow[] | null } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!userId) return;
    stopCounting();
    let gone = false;
    const now = Date.now(), day = dayOf(now);
    createClient().rpc('daily_table', { p_day: day }).then(({ data, error }) => {
      if (!gone) setGot({ day, next: untilNext(now), rows: error ? null : (data as DailyRow[]) });
    });
    return () => { gone = true; };
  }, [userId, tries]);

  const mine = got?.rows?.find((r) => r.me);
  return (
    <div className="album-wrap">
      <TopBar border={false} back={TO_GAMES} />
      <main className="album fd">
        {!got ? <Loader /> : !got.rows ? (
          <div className="fd-next">
            <div className="empty">Today&apos;s draft could not be loaded</div>
            <button type="button" className="btn primary large full" onClick={() => { setGot(null); setTries(tries + 1); }}><Icon name="refresh" size={16} /> Try again</button>
          </div>
        ) : !mine ? (
          <div className="album-pages fd-book">
            <section className="album-left fd-dare">
              <span className="album-stamp">One try</span>
              <h1 className="px">Today&apos;s draft</h1>
              {got.rows.length > 0 && <p className="px">{got.rows[0].players} played</p>}
            </section>
            <section className="fd-right">
              <h2 className="px fd-ask">Pick your {ROUNDS[0].ask}</h2>
              <FirstPick seed={dailySeed(got.day)} daily={got.day} />
            </section>
          </div>
        ) : (
          <div className="fd-daily">
            <ShareCard card={mine.card} />
            <section className="stack" style={{ gap: 14, minWidth: 0 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                <h1 className="title">Today&apos;s draft</h1>
                <span className="muted">New cards in {got.next}</span>
              </div>
              <div className="panel shadow" style={{ overflow: 'hidden' }}>
                <table className="t fd-table">
                  <thead><tr><th style={{ width: 56, textAlign: 'center' }}>Pos</th><th>Club</th><th style={{ width: 80, textAlign: 'center' }}>Score</th><th className="fd-table-go" /></tr></thead>
                  <tbody>
                    {got.rows.map((r) => {
                      const c = r.card.clubs[0];
                      return (
                        <tr key={r.code} aria-current={r.me || undefined}>
                          <td className="px" style={{ textAlign: 'center', fontSize: 22 }}>{r.place}</td>
                          <td>
                            <div className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                              <Crest primary={c.primary} secondary={c.secondary} look={c.look} size={32} />
                              <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                                <span className="px" style={{ fontSize: 18, lineHeight: 1.1 }}>{c.name}</span>
                                <span className="row muted" style={{ gap: 6, flexWrap: 'nowrap' }}><Figurine look={asLook(r.manager_look)} size={24} frame={false} label="" /> {r.me ? 'You' : shortName(r.manager ?? 'Manager')}</span>
                              </div>
                            </div>
                          </td>
                          <td className="px" style={{ textAlign: 'center', fontSize: 22, whiteSpace: 'nowrap' }}>{r.card.score[0]}-{r.card.score[1]}</td>
                          <td style={{ textAlign: 'right' }}>{!r.me && <Link href={`/r/${r.code}`} className="btn small" aria-label={`Take on ${c.name}`}><Icon name="play" size={12} /> <span>Take on</span></Link>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
