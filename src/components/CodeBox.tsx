'use client';

/** The 3-4 characters of a lobby code. Accepts "drft-7k2q", "DRFT 7K2Q", "7k2q" or a pasted invite link. */
export function tidyCode(text: string) {
  const up = text.toUpperCase();
  const m = up.match(/DRFT[\s-]*([A-Z0-9]{3,4})/);
  // codes skip 0/O/1/I
  return (m ? m[1] : up.replace(/^\s*DRFT[\s-]*/, '')).replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 4);
}

/** The one lobby code field: DRFT- is printed, you type the rest. Same on the landing, Play and Join pages. */
export function CodeBox({ value, onChange, big, id }: { value: string; onChange: (code: string) => void; big?: boolean; id?: string }) {
  return (
    <label className={big ? 'code-box big' : 'code-box'}>
      <span className="code-pre code">DRFT-</span>
      <span className="sr-only">Lobby code</span>
      <input id={id} className="code" value={value} placeholder="····" autoComplete="off" autoCapitalize="characters" spellCheck={false}
        onChange={(e) => onChange(tidyCode(e.target.value))} />
    </label>
  );
}
