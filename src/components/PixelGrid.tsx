import type { Grid } from '@/lib/club-look';

/** Draws a pixel grid as crisp SVG rects. */
export function PixelGrid({ grid, px, label }: { grid: Grid; px: number; label?: string }) {
  const h = grid.length, w = grid[0]?.length ?? 0;
  return (
    <svg width={w * px} height={h * px} viewBox={`0 0 ${w} ${h}`} shapeRendering="crispEdges" style={{ display: 'block', flexShrink: 0 }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {grid.flatMap((row, y) => row.map((c, x) => (c ? <rect key={x + '-' + y} x={x} y={y} width={1} height={1} fill={c} /> : null)))}
    </svg>
  );
}
