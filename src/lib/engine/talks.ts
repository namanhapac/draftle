// Half-time team talks. Each manager philosophy has two lines in its own
// voice; the talk screen offers those two plus three borrowed from other
// philosophies. Every line comes in five wordings so the screen doesn't
// repeat itself; the wording is cosmetic, only the tone and whether the line
// is in character change how it lands (see SpatialMatch.teamTalk).

import type { Philosophy } from './types.ts';

export type TalkTone = 'calm' | 'encourage' | 'demand' | 'praise' | 'gamble';
export const TALK_TONES: TalkTone[] = ['calm', 'encourage', 'demand', 'praise', 'gamble'];

export interface TalkLine { id: string; philosophy: Philosophy; tone: TalkTone; variants: string[] }

const L = (philosophy: Philosophy, n: number, tone: TalkTone, variants: string[]): TalkLine => ({ id: `${philosophy}-${n}`, philosophy, tone, variants });

export const TALK_LINES: TalkLine[] = [
  L('fiery', 1, 'demand', [
    'That was a disgrace. Get out there and fight for every ball.',
    'I am embarrassed. Go out and earn that shirt.',
    'Forty-five minutes of nothing. Show me some fire.',
    'If you don\u2019t want it, take the shirt off now. Fight!',
    'Every loose ball is ours. Every single one.',
  ]),
  L('fiery', 2, 'demand', [
    'I want them scared of you. Every tackle, every header.',
    'Get in their faces. Make them hate playing us.',
    'Win your battle or you\u2019re coming off. Simple as that.',
    'Louder, harder, faster. Nobody walks this half.',
    'They think we\u2019re soft. Prove them wrong.',
  ]),
  L('cool', 1, 'calm', [
    'Breathe. We stick to the plan and this turns.',
    'Nothing changes. Same shape, same ideas, a bit sharper.',
    'Stay patient. The chances will come if we keep the ball.',
    'Clear heads. One pass at a time.',
    'We\u2019re fine. Keep doing the simple things well.',
  ]),
  L('cool', 2, 'calm', [
    'Nobody panics. Win your battle, then the next one.',
    'Forget the score. Play the next five minutes well.',
    'Slow it down when you need to. We control this.',
    'Keep your discipline. Let them make the mistakes.',
    'Trust the work we did all week.',
  ]),
  L('motivator', 1, 'encourage', [
    'I believe in every one of you. Go and show them.',
    'You\u2019re better than this lot. Go and prove it.',
    'This is your half. I know you\u2019ve got more.',
    'Heads up. I\u2019ve seen what you can do.',
    'Go and enjoy it. Play like you did to get here.',
  ]),
  L('motivator', 2, 'encourage', [
    'Look at the shirt next to you. Do it for him.',
    'Do it for each other. Nobody gets left alone out there.',
    'Think of the fans. Give them something to sing about.',
    'Together. Every run, every block, together.',
    'Win it for the lads who didn\u2019t start.',
  ]),
  L('showman', 1, 'encourage', [
    'Give the crowd something. Take your man on.',
    'Express yourselves. Try the thing you\u2019ve been saving.',
    'Get on the ball and make something happen.',
    'Be brave in possession. I want to see magic.',
    'Run at them. Their full backs don\u2019t fancy it.',
  ]),
  L('showman', 2, 'gamble', [
    'Nutmeg, rabona, I don\u2019t care. Go and entertain.',
    'Shoot from anywhere. Let\u2019s put on a show.',
    'Forget the shape. Just go and play.',
    'This is a stage. Go and own it.',
    'Make the highlights. Every one of you.',
  ]),
  L('oldschool', 1, 'demand', [
    'Win your header, win your tackle. Simple.',
    'Get it forward, win the second ball, put it in the box.',
    'Graft. Earn the right to play.',
    'Do your job and nobody else\u2019s.',
    'Back to basics. Tackle, pass, run.',
  ]),
  L('oldschool', 2, 'praise', [
    'Good half. Same again, nothing fancy.',
    'That\u2019s more like it. Don\u2019t change a thing.',
    'Proper performance. Keep the shape and see it out.',
    'Solid. Another forty-five like that will do.',
    'Well done. No silly risks now.',
  ]),
  L('gambler', 1, 'gamble', [
    'Nothing to lose now. Everyone forward.',
    'Throw the kitchen sink at them.',
    'All in. Let\u2019s go and win it.',
    'Risk it. I\u2019ll take a 4\u20133 over a 0\u20130 any day.',
    'Big swing. Bodies in the box, every attack.',
  ]),
  L('gambler', 2, 'gamble', [
    'Shoot on sight. I\u2019ll take the blame.',
    'If you see the goal, hit it.',
    'Gamble on every loose ball. Get there first.',
    'Push up and squeeze them. Back yourselves.',
    'Fortune favours the brave. Go and be brave.',
  ]),
];

const BY_ID = new Map(TALK_LINES.map((l) => [l.id, l]));
export const talkLine = (id: string | null | undefined) => (id ? BY_ID.get(id) ?? null : null);

// The three borrowed lines each philosophy is offered, by line id.
const BORROW: Record<Philosophy, string[]> = {
  fiery: ['cool-1', 'motivator-1', 'oldschool-2'],
  cool: ['fiery-1', 'gambler-1', 'oldschool-2'],
  motivator: ['fiery-1', 'cool-1', 'oldschool-2'],
  showman: ['cool-1', 'oldschool-1', 'oldschool-2'],
  oldschool: ['showman-1', 'gambler-1', 'cool-1'],
  gambler: ['cool-1', 'motivator-1', 'oldschool-2'],
};

export const PHILOSOPHY_LABEL: Record<Philosophy, string> = {
  fiery: 'Fiery', cool: 'Cool', motivator: 'Motivator', showman: 'Showman', oldschool: 'Old school', gambler: 'Gambler',
};

export interface TalkOption { id: string; tone: TalkTone; own: boolean; text: string }

/** The five talks a manager is offered, each in one of its five wordings (picked from the match seed). */
export function talkOptions(philosophy: Philosophy | null | undefined, seed: number, team: 0 | 1): TalkOption[] {
  const ph: Philosophy = philosophy && BORROW[philosophy] ? philosophy : 'motivator';
  const ids = [`${ph}-1`, `${ph}-2`, ...BORROW[ph]];
  return ids.map((id, i) => {
    const l = BY_ID.get(id)!;
    const k = Math.abs((seed >>> 0) * 31 + team * 17 + i * 7) % l.variants.length;
    return { id, tone: l.tone, own: l.philosophy === ph, text: l.variants[k] };
  });
}

/** The talk a bot manager gives: its in-character line that suits the score best (or none). */
export function botTalk(philosophy: Philosophy | null | undefined, diff: number, fit: (tone: TalkTone, diff: number) => number): string | null {
  const ph: Philosophy = philosophy && BORROW[philosophy] ? philosophy : 'motivator';
  const own = TALK_LINES.filter((l) => l.philosophy === ph);
  const best = own.reduce((a, b) => (fit(b.tone, diff) > fit(a.tone, diff) ? b : a));
  return fit(best.tone, diff) > 0 ? best.id : null;
}
