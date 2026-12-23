// The picture a shared result shows in chats and feeds.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { initials, lineOf, LINE_COLOUR } from '@/components/ui';
import { asClubLook, crestGrid, legacyLook } from '@/lib/club-look';
import { scorers, type CardClub } from '@/lib/first/card';
import { sharedRun } from '@/lib/first/shared';
import { PORTRAITS } from '@/lib/portraits';

export const alt = 'DRAF-TLE result';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const asset = (f: string) => readFile(join(process.cwd(), 'src/assets/share', f));
const png = (f: string) => readFile(join(process.cwd(), 'public', f)).then((b) => `data:image/png;base64,${b.toString('base64')}`, () => null);
const INK = '#22201C', PAPER = '#F6EEDC', RED = '#C42E24';

function crest(c: CardClub) {
  const g = crestGrid(asClubLook(c.look) ?? legacyLook(c.primary, c.secondary));
  const rects = g.flatMap((row, y) => row.map((f, x) => (f ? `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${f}"/>` : ''))).join('');
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 26" width="96" height="104" shape-rendering="crispEdges">${rects}</svg>`).toString('base64')}`;
}

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const card = (await sharedRun((await params).code))?.card;
  const [digits, px, pxExt, ui, uiExt, ball, star] = await Promise.all([
    asset('digits.ttf'), asset('pixelify-700.woff'), asset('pixelify-ext-700.woff'), asset('instrument-700.woff'), asset('instrument-ext-700.woff'),
    png('brand/ball.png'), card && PORTRAITS.has(card.star.id) ? png(`portraits/${card.star.id}.png`) : null,
  ]);
  const fonts = [
    { name: 'Digits', data: digits }, { name: 'Pixelify', data: px }, { name: 'PixelifyExt', data: pxExt }, { name: 'Instrument', data: ui }, { name: 'InstrumentExt', data: uiExt },
  ].map((f) => ({ ...f, weight: 700 as const, style: 'normal' as const }));
  const PX = 'Digits, Pixelify, PixelifyExt', UI = 'Instrument, InstrumentExt';
  /* eslint-disable jsx-a11y/alt-text */
  const logo = (s: number) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: s * 0.35, padding: `${s * 0.3}px ${s * 0.45}px`, background: INK, color: PAPER, borderRadius: 6, fontSize: s, lineHeight: 1 }}>
      {ball && <img src={ball} width={s * 0.9} height={s * 0.9} style={{ imageRendering: 'pixelated' }} />}<span style={{ whiteSpace: 'nowrap' }}>DRAF-TLE</span>
    </div>
  );
  const frame = (children: React.ReactNode) => new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', padding: 28, background: RED, fontFamily: PX, color: INK }}>
      <div style={{ flex: 1, display: 'flex', background: PAPER, border: `6px solid ${INK}`, borderRadius: 6 }}>{children}</div>
    </div>, { ...size, fonts });
  if (!card) return frame(<div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{logo(110)}</div>);

  const side = (c: CardClub, t: 0 | 1) => (
    <div style={{ width: 240, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      <img src={crest(c)} width={96} height={104} />
      <span style={{ fontSize: 34, lineHeight: 1.05, textAlign: 'center' }}>{c.name}</span>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, fontFamily: UI, fontSize: 20 }}>
        {scorers(card, t).slice(0, 4).map((s) => <span key={s}>{s}</span>)}
      </div>
    </div>
  );
  // the image renderer does not lay out fragments, hence the plain wrapper
  return frame(
    <div style={{ flex: 1, display: 'flex' }}>
      <div style={{ width: 372, display: 'flex', borderRight: `6px solid ${INK}`, position: 'relative', background: star ? '#E0CFAB' : LINE_COLOUR[lineOf(card.star.role)] }}>
        {star ? <img src={star} width={366} height={562} style={{ objectFit: 'cover', imageRendering: 'pixelated' }} />
          : <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 170, color: '#FFF7E8' }}>{initials(card.star.name)}</div>}
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', justifyContent: 'space-between', padding: '14px 18px', background: INK, color: PAPER, fontSize: 34, lineHeight: 1 }}>
          <span>{card.star.name}</span><span style={{ color: '#E9A426' }}>{card.star.rating?.toFixed(1) ?? ''}</span>
        </div>
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', padding: '34px 20px' }}>
        {logo(44)}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
          {side(card.clubs[0], 0)}
          <span style={{ fontSize: 128, lineHeight: 1, padding: '0 8px' }}>{card.score[0]}-{card.score[1]}</span>
          {side(card.clubs[1], 1)}
        </div>
        <span style={{ fontSize: 38, color: RED, lineHeight: 1 }}>Beat my team</span>
      </div>
    </div>,
  );
}
