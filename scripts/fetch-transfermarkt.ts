// Fetches current market values from transfermarkt.co.uk (in British pounds) for
// every squad player in the leagues our draft pool comes from, and writes a CSV.
//
// Usage (runs in the "Fetch Transfermarkt values" GitHub Action):
//   node --experimental-strip-types scripts/fetch-transfermarkt.ts > data/sources/transfermarkt-<date>.csv
//
// One request every ~1.5 s, about 250 pages in all.

const BASE = 'https://www.transfermarkt.co.uk';
const SEASON = 2026;
const LEAGUES: Record<string, string> = {
  GB1: 'Premier League',
  ES1: 'LaLiga',
  L1: 'Bundesliga',
  IT1: 'Serie A',
  FR1: 'Ligue 1',
  // only for the 82+ exceptions outside the top 5
  SA1: 'Saudi Pro League',
  TR1: 'Super Lig',
  PO1: 'Liga Portugal',
  MLS1: 'MLS',
  GR1: 'Super League Greece',
  NL1: 'Eredivisie',
  BE1: 'Jupiler Pro League',
};

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(path: string): Promise<string> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    await sleep(1500);
    const res = await fetch(BASE + path, { headers: { 'user-agent': UA, 'accept-language': 'en-GB,en;q=0.9' } });
    if (res.ok) return res.text();
    console.error(`HTTP ${res.status} ${path} (attempt ${attempt})`);
    await sleep(5000 * attempt);
  }
  throw new Error(`failed: ${path}`);
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();

// "£191.40m" -> 191.4, "£900k" -> 0.9 (millions of pounds)
function money(s: string): number | null {
  const m = s.replace(/,/g, '').match(/£\s*([\d.]+)\s*(bn|m|k|Th\.)?/i);
  if (!m) return null;
  const v = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  return unit === 'bn' ? v * 1000 : unit === 'k' || unit === 'th.' ? v / 1000 : v;
}

// "13/07/2007 (19)" or "Jul 13, 2007 (19)" -> 2007-07-13
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function dob(s: string): string | null {
  let m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/([A-Za-z]{3})\w*\s+(\d{1,2}),\s*(\d{4})/);
  if (m) {
    const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    if (mo > 0) return `${m[3]}-${String(mo).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

const csv = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  console.log(['tm_id', 'name', 'birth_date', 'position', 'club', 'league', 'value_gbp_m'].join(','));
  let total = 0;
  for (const [code, league] of Object.entries(LEAGUES)) {
    const html = await get(`/x/startseite/wettbewerb/${code}/saison_id/${SEASON}`);
    const clubs = new Map<string, string>();
    for (const m of html.matchAll(/href="\/([^"\/]+)\/startseite\/verein\/(\d+)\/saison_id\/\d+"[^>]*title="([^"]+)"/g)) {
      clubs.set(m[2], `${m[1]}|${decode(m[3])}`);
    }
    console.error(`${league}: ${clubs.size} clubs`);
    for (const [id, v] of clubs) {
      const [slug, clubName] = v.split('|');
      const page = await get(`/${slug}/kader/verein/${id}/saison_id/${SEASON}/plus/1`);
      const rows = page.split(/<tr class="(?:odd|even)">/).slice(1);
      let n = 0;
      for (const row of rows) {
        const p = row.match(/href="\/[^"]+\/profil\/spieler\/(\d+)"[^>]*>([^<]+)<\/a>/);
        if (!p) continue;
        const pos = row.match(/<table class="inline-table">[\s\S]*?<tr>\s*<td>([^<]+)<\/td>\s*<\/tr>\s*<\/table>/);
        const cells = [...row.matchAll(/<td class="zentriert">([^<]*)<\/td>/g)].map((c) => c[1]);
        const birth = cells.map(dob).find(Boolean) ?? null;
        const mv = row.match(/marktwertverlauf\/spieler\/\d+"[^>]*>([^<]+)</);
        const value = mv ? money(decode(mv[1])) : null;
        console.log(
          [p[1], decode(p[2]), birth, pos ? decode(pos[1]) : '', clubName, league, value ?? ''].map(csv).join(','),
        );
        n++;
      }
      total += n;
      console.error(`  ${clubName}: ${n} players`);
    }
  }
  console.error(`done: ${total} players`);
  if (total < 1000) throw new Error('too few players parsed, page layout may have changed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
