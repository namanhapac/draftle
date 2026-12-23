// The dares you have opened from home, so each one is only up next once. Kept in the browser.
const KEY = 'dares-opened';
const read = (): string[] => {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]; } catch { return []; }
};
export const opened = {
  has: (code: string) => read().includes(code),
  add(code: string) {
    try { localStorage.setItem(KEY, JSON.stringify([code, ...read().filter((c) => c !== code)].slice(0, 50))); } catch { /* it shows again next time */ }
  },
};
