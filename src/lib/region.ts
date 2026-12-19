/** Rough region from the browser's time zone, for the Open lobbies list. */
export function regionGuess(): 'asia' | 'eu' | 'na' | 'other' {
  const tz = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone ?? '' : '';
  if (/^(Asia|Australia|Pacific)\//.test(tz)) return 'asia';
  if (/^(Europe|Africa|Atlantic)\//.test(tz)) return 'eu';
  if (/^America\//.test(tz)) return 'na';
  return 'other';
}

export const REGION_LABEL: Record<string, string> = { asia: 'Asia', eu: 'Europe', na: 'Americas', other: 'Other' };
