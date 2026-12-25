'use client';
// The goal view of a penalty, laid over the pitch while the match clock holds.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PENALTY, type PenaltyView } from '@/lib/engine/penalty-view';
import { drawWipe, H, makeScene, SAY_AFTER, W } from './penaltyScene';

/** `s` real seconds into the hold. The first and last moments show the pitch behind closing and opening blocks. */
export function PenaltyCut({ view, s, home, away }: { view: PenaltyView | null; s: number; home: string[]; away: string[] }) {
  const [art, setArt] = useState<Uint8ClampedArray | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), wipe = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 30;
      const c = cv.getContext('2d')!;
      c.drawImage(img, 0, 0, 30, 30);
      setArt(c.getImageData(0, 0, 30, 30).data);
    };
    img.src = '/brand/ball.png';
  }, []);
  const colours = [...home, ...away].join();
  const scene = useMemo(() => {
    if (!art) return null;
    const [h0, h1, a0, a1] = colours.split(',');
    return makeScene([h0, h1], [a0, a1], art, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, [art, colours]);

  const half = PENALTY.wipe / 2;
  const inside = !!view && s >= half && s < view.hold - half;
  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (c && scene && view && inside) scene.draw(c, view, s);
    const w = wipe.current?.getContext('2d');
    if (!w || !view) return;
    const mid = s < view.hold / 2 ? half : view.hold - half;
    drawWipe(w, 1 - Math.abs(s - mid) / half, s < mid);
  }, [scene, view, s, inside, half]);

  if (!view) return null;
  const after = s - view.hit, scored = view.end === 'goal' || view.end === 'beaten';
  const word = scored || view.end === 'rebound' || after < 0.35 ? null
    : view.end === 'miss' ? (after < SAY_AFTER - 0.1 ? 'Missed' : null) : s < view.hold - half - 0.3 ? 'Saved' : null;
  const joke = after >= SAY_AFTER && s < view.hold - half - 0.2 ? scene?.joke(view) : null;
  return (
    <>
      <canvas ref={canvas} width={W} height={H} className="pen-view" hidden={!inside} role="img" aria-label="The goal, seen from the penalty spot" />
      {inside && word && <div className="pen-word px"><span>{word}</span></div>}
      {inside && joke && (
        <div className="pen-bubble px" style={{ left: `${joke.x * 100}%`, top: `calc(${joke.y * 100}% - 14px)` }}>
          {joke.text}
          <svg viewBox="0 0 6 5" shapeRendering="crispEdges" aria-hidden="true"><path fill="#22201c" d="M0 0h6v1H5v1H4v1H3v2H2V3H1V1H0z" /><path fill="#f6eedc" d="M1 0h4v1H4v1H3v1H2V1H1z" /></svg>
        </div>
      )}
      <canvas ref={wipe} width={36} height={24} className="pen-view" aria-hidden="true" />
    </>
  );
}
