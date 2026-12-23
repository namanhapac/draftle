'use client';
// A first draft and match, before any account: eleven picks, the big chances, the result.
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Cards } from '@/components/first/Cards';
import { Highlights } from '@/components/first/Highlights';
import { ShareCard } from '@/components/first/ShareCard';
import { Crest, Icon, Loader, PlayerFace } from '@/components/ui';
import { TopBar } from '@/components/shell';
import { kitColours } from '@/lib/club-look';
import { ReplayMatch, unpackReplay } from '@/lib/engine/match-view';
import { draftOf, OPENER, ROUNDS, type Draft } from '@/lib/first/deal';
import type { Moment } from '@/lib/first/highlights';
import type { ResultCard } from '@/lib/first/card';
import { step } from '@/lib/first/steps';
import { newRun, newSeed, saveRun, useRun, type Run } from '@/lib/first/store';
import { portraitUrl } from '@/lib/portraits';

interface Played { run: string; code: string; card: ResultCard; moments: Moment[]; m: ReplayMatch }

// One request per finished draft, however often the screen is drawn again.
let asked: { key: string; answer: Promise<Played> } | null = null;
function play(run: Run): Promise<Played> {
  const key = `${run.seed}:${run.picks.join('')}`;
  if (asked?.key !== key) {
    const answer = fetch('/api/first/play', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seed: run.seed, picks: run.picks, club: run.club }) })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok || !data) throw new Error(data?.error ?? 'The match could not be played');
        return { ...data, m: unpackReplay(Uint8Array.from(atob(data.replay), (c) => c.charCodeAt(0))) } as Played;
      });
    asked = { key, answer };
    answer.catch(() => { if (asked?.key === key) asked = null; });
  }
  return asked!.answer;
}

function Squad({ run, draft }: { run: Run; draft: Draft }) {
  const k = kitColours(run.club.look);
  const n = draft.mine.length;
  return (
    <>
      <div className="fd-hud">
        <Crest primary={k.primary} secondary={k.secondary} look={run.club.look} size={36} />
        <div><span className="lbl">{run.club.name}</span><span className="px">{n}/11</span></div>
        <div><span className="lbl">Left to spend</span><span className="px">£{draft.left}M</span></div>
      </div>
      <div className="fd-field">
        {ROUNDS.map((r, i) => {
          const t = draft.mine[i];
          return (
            <div key={i} className={`fd-spot${t ? ' on' : i === n ? ' next' : ''}${i === n - 1 ? ' now' : ''}`} style={{ left: `${r.x}%`, top: `${r.y}%` }}>
              {t ? <PlayerFace id={t.card.id} name={t.card.name} role={r.role} size={44} portrait={portraitUrl(t.card.id)} /> : <i>{r.role}</i>}
              {t && <span>{t.card.name}</span>}
            </div>
          );
        })}
      </div>
    </>
  );
}

function DraftRound({ run, draft }: { run: Run; draft: Draft }) {
  const r = draft.mine.length;
  const [taken, setTaken] = useState<{ r: number; i: number; rival: number | null } | null>(null);
  const cur = taken?.r === r ? taken : null;
  function take(i: number) {
    if (cur) return;
    const picks = [...run.picks, i];
    const rival = draftOf(run.seed, picks).his[r].i;
    setTaken({ r, i, rival: null });
    setTimeout(() => setTaken({ r, i, rival }), 380);
    setTimeout(() => { if (picks.length === ROUNDS.length) step('drafted'); saveRun({ ...run, picks }); }, 950);
  }
  return (
    <>
      <ol className="fd-lines" aria-label={`Pick ${r + 1} of 11`}>{ROUNDS.map((_, i) => <li key={i} data-done={i < r} />)}</ol>
      <h1 className="px fd-ask">Pick your {ROUNDS[r].ask}</h1>
      <Cards key={r} cards={draft.deals[r]} role={ROUNDS[r].role} most={draft.most} taken={cur?.i ?? null} rival={cur?.rival ?? null} onTake={take} />
    </>
  );
}

function Match({ run, draft }: { run: Run; draft: Draft }) {
  const [on, setOn] = useState(false);
  const [played, setPlayed] = useState<Played | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  // the match is worked out while the team lines up, so kick-off is instant
  useEffect(() => {
    let gone = false;
    play(run).then((p) => { if (!gone) setPlayed(p); }, (e: Error) => { if (!gone) { setErr(e.message); setOn(false); } });
    return () => { gone = true; };
  }, [run, tries]);

  if (on && played) {
    return (
      <Highlights m={played.m} moments={played.moments} clubs={played.card.clubs}
        insteadOf={(id) => { const k = draft.his.findIndex((t) => t.card.id === id); return k < 0 ? null : draft.mine[k].card.name; }}
        onDone={() => { step('finished'); saveRun({ ...run, result: { run: played.run, code: played.code, card: played.card } }); }} />
    );
  }
  const k = kitColours(run.club.look);
  return (
    <div className="album-pages fd-book">
      <section className="fd-left"><Squad run={run} draft={draft} /></section>
      <section className="fd-right fd-ready">
        <Crest primary={k.primary} secondary={k.secondary} look={run.club.look} size={96} />
        <h1 className="px">{run.club.name}</h1>
        {err ? (
          <>
            <p className="err" role="alert">{err}</p>
            <button type="button" className="btn primary large" onClick={() => { setErr(null); setTries(tries + 1); }}><Icon name="refresh" size={16} /> Try again</button>
          </>
        ) : (
          <button type="button" className="btn primary large" disabled={on} onClick={() => { step('kicked_off'); setOn(true); }}><Icon name="play" size={16} /> {on ? 'Walking out' : 'Kick off'}</button>
        )}
      </section>
    </div>
  );
}

function Outcome({ run }: { run: Run }) {
  const router = useRouter();
  const [sent, setSent] = useState(false);
  const { card, code, run: id } = run.result!;
  function rematch() {
    step('rematch');
    saveRun(newRun(newSeed()));
    window.scrollTo(0, 0);
  }
  async function share() {
    step('shared');
    const url = `${window.location.origin}/r/${code}`;
    const text = `${card.clubs[0].name} ${card.score[0]}-${card.score[1]} ${card.clubs[1].name}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'DRAF-TLE', text, url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    await navigator.clipboard.writeText(url).then(() => { setSent(true); setTimeout(() => setSent(false), 2500); }, () => window.open(url, '_blank'));
  }
  return (
    <div className="fd-result">
      <ShareCard card={card} />
      <div className="fd-next">
        <button type="button" className="btn primary large full" onClick={rematch}><Icon name="refresh" size={16} /> Draft again</button>
        <button type="button" className="btn dark large full" onClick={() => { step('keep'); router.push(`/keep?run=${id}`); }}><Icon name="check" size={16} /> Keep {card.clubs[0].name}</button>
        <button type="button" className="btn large full" onClick={share}><Icon name={sent ? 'check' : 'share'} size={16} /> {sent ? 'Link copied' : 'Share result'}</button>
      </div>
    </div>
  );
}

export default function PlayPage() {
  const run = useRun();
  useEffect(() => { if (run === null) saveRun(newRun(OPENER)); }, [run]); // came straight here
  const draft = useMemo(() => (run ? draftOf(run.seed, run.picks) : null), [run]);
  return (
    <div className="album-wrap">
      <TopBar border={false} back={{ href: '/', label: 'Back' }} />
      <main className="album fd">
        {!run || !draft ? <Loader />
          : run.result ? <Outcome run={run} />
          : draft.mine.length === ROUNDS.length ? <Match key={run.seed} run={run} draft={draft} />
          : (
            <div className="album-pages fd-book">
              <section className="fd-left"><Squad run={run} draft={draft} /></section>
              <section className="fd-right"><DraftRound run={run} draft={draft} /></section>
            </div>
          )}
      </main>
    </div>
  );
}
