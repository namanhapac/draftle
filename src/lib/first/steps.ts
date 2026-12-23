/** The steps a new player goes through, in order (public.first_steps). */
export const STEPS = ['landed', 'dared', 'picked', 'drafted', 'kicked_off', 'finished', 'rematch', 'shared', 'keep', 'kept'] as const;
export type Step = (typeof STEPS)[number];

const OFF = 'first-step:off';
/** From the signed-in home on, this tab belongs to a player who is past the start. */
export function stopCounting() {
  try { sessionStorage.setItem(OFF, '1'); } catch { /* storage off: nothing is counted anyway */ }
}

/** Counts a step once per tab. Never blocks or fails the page. */
export function step(s: Step) {
  try {
    const seen = `first-step:${s}`;
    if (sessionStorage.getItem(OFF) || sessionStorage.getItem(seen)) return;
    sessionStorage.setItem(seen, '1');
    let visit = sessionStorage.getItem('first-visit');
    if (!visit) { visit = crypto.randomUUID(); sessionStorage.setItem('first-visit', visit); }
    void fetch('/api/first/step', { method: 'POST', body: JSON.stringify({ visit, step: s }), keepalive: true }).catch(() => {});
  } catch { /* storage off: don't count */ }
}
