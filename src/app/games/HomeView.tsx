'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useMemo, useState, type ReactNode } from 'react';
import { TopBar } from '@/components/shell';
import { SiteFooter } from '@/components/legal';
import { FirstPick } from '@/components/first/FirstPick';
import { dailySeed } from '@/lib/first/daily';
import { ROUNDS } from '@/lib/first/deal';
import { newSeed } from '@/lib/first/store';
import { Figurine } from '@/components/Figurine';
import { ProfileMenu } from '@/components/ProfileMenu';
import { Crest, Icon, Sprite } from '@/components/ui';
import { philosophyName, shortName, type Look } from '@/lib/kit';
import { opened } from './opened';
import { useStepText } from '@/components/NextBanner';
import { useLiveScore } from '@/lib/hooks/useLiveScore';
import { nextSteps, type ActiveGames, type GameState, type Step } from '@/lib/next-steps';
import type { HomeModel, Mgr, Offer, Past } from './home-model';

const MODE: Record<string, [string, string]> = { league: ['League', 'var(--ink)'], tournament: ['Tournament', 'var(--pitch)'], quick: ['Quick game', 'var(--navy)'] };
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Late one' : h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening';
}

function Strip({ managers, size = 24, max = 4 }: { managers: Mgr[]; size?: number; max?: number }) {
  const shown = managers.slice(0, max);
  return (
    <span className="row" style={{ gap: 0, flexWrap: 'nowrap' }}>
      <span style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 4, overflow: 'hidden', background: 'var(--ink)', gap: 2 }}>
        {shown.map((m, i) => <Figurine key={i} look={m.look} size={size} frame={false} label={m.name} />)}
      </span>
      {managers.length > max && <span className="mono muted" style={{ fontSize: 12, marginLeft: 8 }}>+{managers.length - max}</span>}
    </span>
  );
}

type Tone = Step['tone'];
function TopCard({ tone, fig, title, sub, clock, children }: { tone: Tone; fig: ReactNode; title: string; sub?: string; clock?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="up-next" className="panel home-next" data-tone={tone}>
      {fig}
      <div className="stack" style={{ gap: 8, minWidth: 0 }}>
        <h2 id="up-next" className="px" style={{ fontSize: 38, lineHeight: 1, margin: 0, overflowWrap: 'anywhere' }}>{title}</h2>
        <span className="next-sub" style={{ fontSize: 15, fontWeight: 700 }}>{sub}</span>
      </div>
      <div className="stack" style={{ gap: 12, minWidth: 200 }}>
        {clock && <span className="px" style={{ fontSize: 56, lineHeight: 1, textAlign: 'center' }}>{clock}</span>}
        {children}
      </div>
    </section>
  );
}

function StepCard({ s }: { s: Step }) {
  const { sub, clock } = useStepText(s);
  return (
    <TopCard tone={s.tone} title={s.title} sub={sub} clock={clock}
      fig={s.look !== undefined ? <Figurine look={s.look} size={96} /> : <Crest primary={s.crest.primary_color} secondary={s.crest.secondary_color} look={s.crest.club_look} size={88} />}>
      <Link href={s.href} className="btn large next-go"><Icon name={s.icon} size={14} /> {s.cta}</Link>
    </TopCard>
  );
}

function OfferCard({ o }: { o: Offer }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // straight into the next lobby; its old game says why if that can't be done
  const join = async () => {
    setBusy(true);
    const { data, error } = await createClient().rpc('rematch', { p_game_id: o.again });
    router.push(error ? o.href : `/games/${(data as { id: string }).id}`);
  };
  const icon = <Icon name={o.tag === 'rematch' ? 'ball' : 'play'} size={14} />;
  return (
    <TopCard tone={o.tag === 'rematch' ? 'gold' : 'ink'} title={o.title} sub={o.sub}
      fig={o.club ? <Crest primary={o.club.primary} secondary={o.club.secondary} look={o.club.look} size={88} /> : <Figurine look={o.look ?? null} size={96} />}>
      {o.again
        ? <button className="btn large next-go" onClick={join} disabled={busy}>{icon} {o.cta}</button>
        : <Link href={o.href} onClick={() => { if (o.code) opened.add(o.code); }} className="btn large next-go">{icon} {o.cta}</Link>}
    </TopCard>
  );
}

/** Nothing is waiting: today's draft, or a new match once you have played it, starts right here with its first pick. */
function NextDraft({ daily }: { daily: string | null }) {
  const [random] = useState(newSeed);
  return (
    <section aria-labelledby="up-next" className="panel dark home-deal">
        <div className="stack" style={{ gap: 12, alignItems: 'flex-start' }}>
          <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>{daily ? 'Today\'s draft · one try' : 'New match'}</span>
          <h2 id="up-next" className="px" style={{ fontSize: 40, lineHeight: 1.05, margin: 0 }}>Pick your {ROUNDS[0].ask}</h2>
        </div>
        <FirstPick key={daily ?? random} seed={daily ? dailySeed(daily) : random} daily={daily ?? undefined} />
    </section>
  );
}

const GROUPS = {
  turn: ['Your turn', 'ball', 'gold'], live: ['Live now', 'play', 'red'], wait: ['Waiting', 'clock', 'navy'], past: ['History', 'list', 'ink'],
} as const;

function Group({ k, n, children }: { k: keyof typeof GROUPS; n: number; children: ReactNode }) {
  const [title, icon, tone] = GROUPS[k];
  if (!n) return null;
  return (
    <section aria-label={title}>
      <div className="home-group" data-tone={tone}>
        <Icon name={icon} size={16} />
        <h2 className="px">{title}</h2>
        <span className="px home-count">{n}</span>
      </div>
      {children}
    </section>
  );
}

function GameRow({ crest, head, mode, game, managers, state, quiet, children }: { crest: { primary_color: string; secondary_color: string; club_look?: unknown }; head: ReactNode; mode: string; game: string; managers?: Mgr[]; state: ReactNode; quiet?: boolean; children?: ReactNode }) {
  const [modeName, modeBg] = MODE[mode] ?? [mode, 'var(--ink)'];
  return (
    <div className="home-row" data-quiet={quiet || undefined}>
      <Crest primary={crest.primary_color} secondary={crest.secondary_color} look={crest.club_look} size={40} />
      <div className="stack" style={{ gap: 6, minWidth: 0 }}>
        <span className="px home-head">{head}</span>
        <span className="row" style={{ gap: 10 }}>
          <span className="tag" style={{ background: modeBg }}>{modeName}</span>
          <span className="muted">{game}</span>
          {managers && <Strip managers={managers} />}
        </span>
      </div>
      <span className="home-state">{state}</span>
      <span className="home-act">{children}</span>
    </div>
  );
}

function ActiveRow({ g }: { g: GameState }) {
  const live = useLiveScore(g.live);
  return (
    <GameRow crest={g.me} mode={g.game.mode} game={g.game.name} managers={g.managers}
      head={g.away ? <>{g.home} {live ? `${live.score[0]} – ${live.score[1]}` : 'v'} {g.away}</> : g.home}
      state={g.live ? <span className="live-dot lbl">{live?.minute ?? 'Live'}</span> : g.text}>
      <Link href={g.href} className={`btn small${g.strong ? ' dark' : ''}`}><Icon name={g.icon} size={12} /> {g.cta}</Link>
    </GameRow>
  );
}

function PastRow({ r }: { r: Past }) {
  return (
    <GameRow quiet crest={r.club} mode={r.mode} game={r.game} managers={r.home ? undefined : r.managers}
      head={r.home ? <>{r.home} {r.score ?? 'v'} {r.away}</> : r.place} state={`${r.result} · ${r.date}`}>
      {r.result === 'Cancelled' ? null : r.matchId
        ? <Link href={`/games/${r.gameId}/match/${r.matchId}`} className="btn small"><Icon name="play" size={12} /> Watch again</Link>
        : <Link href={`/games/${r.gameId}`} className="btn small"><Icon name="chart" size={12} /> View</Link>}
    </GameRow>
  );
}

export function HomeView({ name, look, philosophy, model, active, userId, staff }: { name: string; look: Look | null; philosophy: string | null; model: HomeModel | null; active: ActiveGames | null; userId: string; staff?: boolean }) {
  const { steps, states } = useMemo(() => (active ? nextSteps(userId, active) : { steps: [], states: [] }), [active, userId]);
  const past = model?.history ?? [];
  // the most urgent thing on top; a rematch comes after a match that waits for you, a dare when nothing else does
  const offer = model?.rematch && !(steps[0]?.rank <= 2) ? model.rematch : steps.length ? null : model?.dare ?? null;
  const step = offer ? undefined : steps[0];
  const rest = states.filter((g) => g.game.id !== step?.gameId);
  const ready = !!model && !!active;
  const s = model?.stats;
  const fmt = (v: number | null | undefined, d = 2) => (v == null ? '–' : v.toFixed(d));


  return (
    <div className="home-wrap">
      <TopBar right={<ProfileMenu name={name} look={look} staff={staff} />} />
      <main className="page" style={{ paddingTop: 44 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 28 }}>
          <h1 className="title" style={{ fontSize: 56, overflowWrap: 'anywhere' }}>{greeting()}, {shortName(name)}</h1>
          <span className="row">
            <Link href="/games/new" className="btn"><Icon name="hash" size={14} /> Join</Link>
            <Link href="/games/new?tab=new" className="btn"><Icon name="plus" size={14} /> New game</Link>
          </span>
        </div>

        <div className="grid-main home-cols">
          <div className="home-left">
            {!ready ? <div className="panel dark home-wait" aria-hidden="true" /> : offer ? <OfferCard o={offer} /> : step ? <StepCard s={step} /> : <NextDraft daily={model.daily.played ? null : model.daily.day} />}
            {ready && (rest.length + past.length > 0 ? (
              <div className="home-games">
                <div className="panel shadow home-scroll" tabIndex={0} role="region" aria-label="My games">
                  {(['turn', 'live', 'wait'] as const).map((k) => {
                    const mine = rest.filter((g) => g.group === k);
                    return <Group key={k} k={k} n={mine.length}>{mine.map((g) => <ActiveRow key={g.game.id} g={g} />)}</Group>;
                  })}
                  <Group k="past" n={past.length}>{past.map((r) => <PastRow key={r.gameId} r={r} />)}</Group>
                </div>
              </div>
            ) : !step && <div className="empty">No games yet</div>)}
          </div>

          <aside className="stack" style={{ gap: 24 }}>
            <section className="panel shadow">
              <div className="row" style={{ padding: 18, gap: 16, flexWrap: 'nowrap' }}>
                <Figurine look={look} size={96} label="Your manager" />
                <div className="stack" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                  <span className="px" style={{ fontSize: 24, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shortName(name)}</span>
                  <span className="lbl">{philosophyName(philosophy) ?? 'Manager'}</span>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', borderTop: '2px solid var(--ink)' }}>
                {([['Played', s?.played ?? 0, 'var(--ink)'], ['Won', s?.won ?? 0, 'var(--ink)'], ['Titles', s?.titles ?? 0, 'var(--red)']] as const).map(([l, v, c], i) => (
                  <div key={l} className="stack" style={{ gap: 4, alignItems: 'center', padding: '14px 6px', borderLeft: i ? '2px solid var(--ground-2)' : 0 }}>
                    <span className="px" style={{ fontSize: 26, color: c }}>{v}</span>
                    <span className="lbl" style={{ fontSize: 9 }}>{l}</span>
                  </div>
                ))}
              </div>
              <div style={{ padding: '0 18px 18px' }}>
                <Link href="/manager" className="btn full small"><Icon name="gear" size={12} /> Edit manager</Link>
              </div>
            </section>

            {model && (model.daily.played || step || offer) && (
              <section className="panel shadow">
                <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Today&apos;s draft</h2></div>
                <div className="stack" style={{ gap: 14, padding: 18 }}>
                  {model.daily.played && <span className="px" style={{ fontSize: 26, lineHeight: 1 }}>{model.daily.played.place} <span className="muted" style={{ fontSize: 18 }}>of {model.daily.played.players}</span></span>}
                  <Link href="/daily" className="btn full small"><Icon name={model.daily.played ? 'list' : 'play'} size={12} /> {model.daily.played ? 'See the table' : 'Play'}</Link>
                </div>
              </section>
            )}

            <section className="panel shadow">
              <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Your stats</h2></div>
              {([
                ['Formation', s?.formation ?? '–'],
                ['Tactic', s?.tactic ?? '–'],
                ['Possession', s?.possession == null ? '–' : `${Math.round(s.possession)}%`],
                ['xG per game', fmt(s?.xg)],
                ['xG against', fmt(s?.xga)],
              ] as const).map(([k, v]) => (
                <div key={k} className="row" style={{ justifyContent: 'space-between', padding: '12px 18px', borderBottom: '2px solid var(--ground-2)' }}>
                  <span className="muted">{k}</span>
                  <span className="px" style={{ fontSize: 20 }}>{v}</span>
                </div>
              ))}
            </section>

            <section className="panel shadow">
              <div className="panel-head"><h2 className="title" style={{ fontSize: 22 }}>Trophy cabinet</h2></div>
              <div className="home-shelf">
                {(model?.trophies ?? []).map((t, i) => (
                  <div key={i} className="stack" style={{ alignItems: 'center', gap: 8 }}>
                    <Sprite src="trophy.png" w={56} h={64} alt="" />
                    <span className="lbl" style={{ fontSize: 9, textAlign: 'center' }}>{t.game}</span>
                  </div>
                ))}
                <div className="stack" style={{ alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 56, height: 64, border: '2px dashed var(--ink-2)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="lock" size={14} color="var(--ink-2)" />
                  </span>
                  <span className="lbl" style={{ fontSize: 9 }}>Next title</span>
                </div>
              </div>
            </section>
          </aside>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
