// Manager figurines drawn from the layered kit sheet.
import { BACKGROUNDS, CELLS, DEFAULT_PICKS, KIT_COLS, KIT_ROWS, KIT_SHEET, layersOf, type Look } from '@/lib/kit';

/** Kit layers at scale k (one kit pixel = k screen px), shifted by ox/oy screen px. */
export function KitLayers({ layers, k, ox = 0, oy = 0, ghost }: { layers: string[]; k: number; ox?: number; oy?: number; ghost?: boolean }) {
  return (
    <>
      {layers.map((key) => {
        const i = CELLS[key];
        if (i === undefined) return null;
        return (
          <span
            key={key}
            aria-hidden="true"
            style={{
              position: 'absolute', inset: 0, backgroundImage: `url(${KIT_SHEET})`, backgroundRepeat: 'no-repeat', imageRendering: 'pixelated',
              backgroundPosition: `${-(i % KIT_COLS) * 24 * k - ox}px ${-Math.floor(i / KIT_COLS) * 24 * k - oy}px`,
              backgroundSize: `${KIT_COLS * 24 * k}px ${KIT_ROWS * 24 * k}px`,
              ...(ghost ? GHOST : {}),
            }}
          />
        );
      })}
    </>
  );
}

/** The base figurine under a picker item: a pale outline of the figure. */
const GHOST: React.CSSProperties = { filter: 'grayscale(1) brightness(1.6) contrast(0.55)', opacity: 0.6 };

const FALLBACK = layersOf(DEFAULT_PICKS);

/** A manager figurine. size should be a multiple of 24 to stay crisp. */
export function Figurine({ look, size = 48, frame = true, bg = true, label, style }: {
  look: Look | null | undefined; size?: number; frame?: boolean; bg?: boolean; label?: string; style?: React.CSSProperties;
}) {
  const k = size / 24;
  const layers = look?.layers?.length ? look.layers : FALLBACK;
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{
        position: 'relative', display: 'inline-block', flexShrink: 0, width: size, height: size, overflow: 'hidden',
        background: bg ? BACKGROUNDS[look?.bg ?? 0] ?? BACKGROUNDS[0] : 'transparent',
        boxShadow: frame ? '0 0 0 2px var(--ink)' : undefined, borderRadius: frame ? 2 : 0, opacity: look ? 1 : 0.55, ...style,
      }}
    >
      <KitLayers layers={layers} k={k} />
    </span>
  );
}
