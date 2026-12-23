'use client';
// A first draft and match, before any account: eleven picks, the big chances, the result.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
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
import { dailyOpen } from '@/lib/first/daily';
import { step } from '@/lib/first/steps';
import { newRun, newSeed, saveRun, useRun, type Run } from '@/lib/first/store';
import { portraitUrl, realId } from '@/lib/portraits';

interface Half { clubs: ResultCard['clubs']; moments: Moment[]; m: ReplayMatch }
interface Played extends Half { run: string; code: string; card: ResultCard }

const readable = <T extends { replay: string }>(x: T) => ({ ...x, m: unpackReplay(Uint8Array.from(atob(x.replay), (c) => c.charCodeAt(0))) });

// One request per finished draft, however often the screen is drawn again. The
// first half comes as soon as it has been played, the whole match a little later.
interface Asked { key: string; half: Promise<Half>; whole: Promise<Played> }
let asked: Asked | null = null;
function play(run: Run): Asked {
  const key = `${run.seed}:${run.picks.join('')}:${run.dare?.code ?? ''}`;
  if (asked?.key === key) return asked;
  const lines = (async () => {
    const res = await fetch('/api/first/play', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seed: run.seed, picks: run.picks, club: run.club, dare: run.dare?.code, daily: run.daily }) });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? 'The match could not be played');
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    return async () => {
      while (!text.includes('\n')) {
        const { value, done } = await reader.read();
        if (done) throw new Error('The match could not be played');
        text += value;
      }
      const end = text.indexOf('\n');
      const data = JSON.parse(text.slice(0, end));
      text = text.slice(end + 1);
      if (data.error) throw new Error(data.error);
      return data;
    };
  })();
  const half = lines.then(async (next) => readable(await next()) as Half);
  const whole = half.then(async () => { const d = readable(await (await lines)()); return { ...d, clubs: d.card.clubs } as Played; });
  const mine = asked = { key, half, whole };
  half.catch(() => {});
  whole.catch(() => { if (asked === mine) asked = null; });
  return mine;
}
/** Wakes the server while the last cards are being picked. */
let woken = 0;
function wake() {
  if (Date.now() - woken < 300_000) return;
  woken = Date.now();
  void fetch('/api/first/play', { method: 'POST', body: '{"warm":true}' }).catch(() => {});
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
  useEffect(() => { if (r >= 6) wake(); }, [r]);
  function take(i: number) {
    if (cur) return;
    const picks = [...run.picks, i];
    const rival = draftOf(run.seed, picks, run.dare?.picks).his[r].i;
    if (picks.length === ROUNDS.length) play({ ...run, picks }).whole.catch(() => {}); // the match screen shows what went wrong
    setTaken({ r, i, rival: null });
    setTimeout(() => setTaken({ r, i, rival }), 380);
    setTimeout(() => { if (picks.length === ROUNDS.length) step('drafted'); saveRun({ ...run, picks }); }, 950);
  }
  return (
    <>
      <ol className="fd-lines" aria-label={`Pick ${r + 1} of 11`}>{ROUNDS.map((_, i) => <li key={i} data-done={i < r} />)}</ol>
      <h1 className="px fd-ask">Pick your {ROUNDS[r].ask}</h1>
      <Cards key={r} cards={draft.deals[r]} role={ROUNDS[r].role} most={draft.most} taken={cur?.i ?? null} rival={cur?.rival ?? null} rivalTag={run.dare ? 'They took' : undefined} onTake={take} />
    </>
  );
}

function Match({ run, draft }: { run: Run; draft: Draft }) {
  const [on, setOn] = useState(false);
  const [half, setHalf] = useState<Half | null>(null);
  const [played, setPlayed] = useState<Played | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  // the match is played while the team lines up, and it can kick off once the first half is known
  useEffect(() => {
    let gone = false;
    const p = play(run);
    p.half.then((h) => { if (!gone && h.moments.length) setHalf(h); }, () => {});
    p.whole.then((w) => { if (!gone) setPlayed(w); }, (e: Error) => { if (!gone) { setErr(e.message); setOn(false); setHalf(null); } });
    return () => { gone = true; };
  }, [run, tries]);

  const show = played ?? half;
  if (on && show) {
    return (
      <Highlights m={show.m} moments={show.moments} clubs={show.clubs} more={!played}
        insteadOf={(id) => {
          const k = draft.his.findIndex((t) => t.card.id === realId(id));
          if (k < 0) return null;
          return draft.mine[k].card.id === realId(id) ? 'You both took him.' : `You took ${draft.mine[k].card.name} instead.`;
        }}
        onDone={() => { if (!played) return; step('finished'); saveRun({ ...run, result: { run: played.run, code: played.code, card: played.card } }); }} />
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
    saveRun(run.dare ? newRun(run.seed, [], run.dare) : newRun(newSeed()));
    window.scrollTo(0, 0);
  }
  async function share() {
    step('shared');
    const url = `${window.location.origin}/r/${code}`;
    const text = `${card.clubs[0].name} ${card.score[0]}-${card.score[1]} ${card.clubs[1].name}. Same cards, beat my team.`;
    if (navigator.share) {
      try { await navigator.share({ title: 'DRAF-TLE', text, url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    await navigator.clipboard.writeText(url).then(() => { setSent(true); setTimeout(() => setSent(false), 2500); }, () => window.open(url, '_blank'));
  }
  return (
    <div className="fd-result">
      <ShareCard card={card} />
      <div className="fd-next">
        {run.daily ? (
          <Link href="/daily" className="btn primary large full"><Icon name="list" size={16} /> See the table</Link>
        ) : <>
        <button type="button" className="btn primary large full" onClick={rematch}><Icon name="refresh" size={16} /> {run.dare ? 'Try again' : 'Draft again'}</button>
        <button type="button" className="btn dark large full" onClick={() => { step('keep'); router.push(`/keep?run=${id}`); }}><Icon name="check" size={16} /> Keep {card.clubs[0].name}</button>
        </>}
        <button type="button" className="btn large full" onClick={share}><Icon name={sent ? 'check' : 'share'} size={16} /> {sent ? 'Link copied' : run.dare ? 'Dare them back' : 'Dare a friend'}</button>
      </div>
    </div>
  );
}

export default function PlayPage() {
  const run = useRun();
  const router = useRouter();
  useEffect(() => {
    if (run === null) saveRun(newRun(OPENER)); // came straight here
    else if (run?.daily && !run.result && !dailyOpen(run.daily, Date.now())) router.replace('/daily'); // yesterday's, never finished
  }, [run, router]);
  const draft = useMemo(() => (run ? draftOf(run.seed, run.picks, run.dare?.picks) : null), [run]);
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
