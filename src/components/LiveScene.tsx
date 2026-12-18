'use client';
import { useEffect, useRef } from 'react';

// A pixel-art "living wallpaper": draws a still scene at its native pixel size and
// animates parts of it (hair sway, crowd camera flashes, speed lines, flying debris,
// floodlight pulse) a few times a second. Regions are in the scene's own pixels.
export type Rect = [x: number, y: number, w: number, h: number];
export type SceneConfig = {
  frames: string[]; // same scene with redrawn background lines; cycled for a hand-drawn "boil"
  boil: number; // frames between background swaps
  mask: string; // white = foreground figures, kept out of background effects
  width: number;
  height: number;
  hair: { rect: Rect; amp: number }[];
  crowd: Rect[];
  lights: Rect[];
  debris: { x: number; y: number; dir: -1 | 1 }[];
  streakRows: [number, number];
  ink: string;
  palette: string[]; // colours used for streaks, flashes and debris
};

const FPS = 12;

export function LiveScene({ scene, className }: { scene: SceneConfig; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const { width: W, height: H } = scene;
    let bases: ImageData[] = [];
    let base: ImageData | null = null;
    let fg: Uint8Array | null = null;
    let raf = 0;
    let last = 0;
    let frame = 0;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const pal = scene.palette.map(rgb);
    const ink = rgb(scene.ink);

    type Streak = { y: number; x: number; len: number; v: number; side: -1 | 1; c: number[] };
    type Fleck = { x: number; y: number; vx: number; vy: number; life: number; c: number[] };
    const streaks: Streak[] = [];
    const flecks: Fleck[] = [];
    const flashes: { x: number; y: number; life: number }[] = [];

    function load(src: string) {
      return new Promise<HTMLImageElement>((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = src;
      });
    }

    Promise.all([load(scene.mask), ...scene.frames.map(load)]).then(([mk, ...ims]) => {
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const o = off.getContext('2d', { willReadFrequently: true })!;
      o.drawImage(mk, 0, 0, W, H);
      const m = o.getImageData(0, 0, W, H).data;
      fg = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) fg[i] = m[i * 4] > 128 ? 1 : 0;
      bases = ims.map((im) => {
        o.clearRect(0, 0, W, H);
        o.drawImage(im, 0, 0, W, H);
        return o.getImageData(0, 0, W, H);
      });
      // figures always come from the first frame so only the background boils
      const f0 = bases[0].data;
      for (const b of bases.slice(1)) for (let i = 0; i < W * H; i++) if (fg![i]) {
        b.data[i * 4] = f0[i * 4]; b.data[i * 4 + 1] = f0[i * 4 + 1]; b.data[i * 4 + 2] = f0[i * 4 + 2];
      }
      base = bases[0];
      draw(0);
      if (!still) raf = requestAnimationFrame(loop);
    });

    function loop(t: number) {
      raf = requestAnimationFrame(loop);
      if (t - last < 1000 / FPS) return;
      last = t;
      frame++;
      draw(frame);
    }

    function put(d: Uint8ClampedArray, x: number, y: number, c: number[], bgOnly = true) {
      x |= 0; y |= 0;
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      if (bgOnly && fg![y * W + x]) return;
      const i = (y * W + x) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2];
    }

    function draw(f: number) {
      if (!bases.length || !fg) return;
      base = bases[Math.floor(f / scene.boil) % bases.length];
      const out = new ImageData(new Uint8ClampedArray(base.data), W, H);
      const d = out.data;
      const src = base.data;
      const t = f / FPS;

      // floodlights: brightness pulse
      const pulse = 1 + 0.12 * Math.sin(t * 2.1) + (Math.random() < 0.04 ? 0.15 : 0);
      for (const [x0, y0, w, h] of scene.lights) {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
          const i = (y * W + x) * 4;
          if (src[i] + src[i + 1] + src[i + 2] < 560) continue;
          d[i] = Math.min(255, src[i] * pulse); d[i + 1] = Math.min(255, src[i + 1] * pulse); d[i + 2] = Math.min(255, src[i + 2] * pulse);
        }
      }

      // hair: rows near the top of each region sway sideways by up to amp px
      for (const { rect: [x0, y0, w, h], amp } of scene.hair) {
        for (let y = y0; y < y0 + h; y++) {
          const k = 1 - (y - y0) / h; // tips move most
          const dx = Math.round(amp * k * Math.sin(t * 3.2 + y * 0.45));
          if (!dx) continue;
          for (let x = x0; x < x0 + w; x++) {
            const sx = x - dx;
            if (sx < 0 || sx >= W) continue;
            const si = y * W + sx;
            if (!fg[si] && !fg[y * W + x]) continue;
            const a = (y * W + x) * 4, b = si * 4;
            const pick = fg[si] ? b : a;
            d[a] = src[pick]; d[a + 1] = src[pick + 1]; d[a + 2] = src[pick + 2];
          }
        }
      }

      // crowd: camera flashes
      if (scene.crowd.length) for (let n = 0; n < 3; n++) {
        const r = scene.crowd[(Math.random() * scene.crowd.length) | 0];
        flashes.push({ x: r[0] + Math.random() * r[2], y: r[1] + Math.random() * r[3], life: 2 });
      }
      for (let i = flashes.length - 1; i >= 0; i--) {
        const fl = flashes[i];
        put(d, fl.x, fl.y, [255, 247, 232]);
        if (fl.life === 2) { put(d, fl.x + 1, fl.y, pal[0]); put(d, fl.x - 1, fl.y, pal[0]); put(d, fl.x, fl.y + 1, pal[0]); put(d, fl.x, fl.y - 1, pal[0]); }
        if (--fl.life <= 0) flashes.splice(i, 1);
      }

      // speed lines rushing in from both edges
      if (streaks.length < 14 && Math.random() < 0.7) {
        const side = Math.random() < 0.5 ? -1 : 1;
        const [r0, r1] = scene.streakRows;
        streaks.push({ side, y: r0 + Math.random() * (r1 - r0), x: side < 0 ? -40 : W + 40, len: 14 + Math.random() * 40, v: 10 + Math.random() * 10, c: pal[(Math.random() * pal.length) | 0] });
      }
      for (let i = streaks.length - 1; i >= 0; i--) {
        const s = streaks[i];
        s.x -= s.side * s.v;
        for (let k = 0; k < s.len; k++) put(d, s.x + s.side * k, s.y - s.side * k * 0.18, s.c);
        if ((s.side < 0 && s.x > W * 0.42) || (s.side > 0 && s.x < W * 0.58)) streaks.splice(i, 1);
      }

      // debris kicked up around the ball
      for (const p of scene.debris) if (Math.random() < 0.6) {
        flecks.push({ x: p.x, y: p.y, vx: p.dir * (0.5 + Math.random() * 2.5), vy: -1.5 - Math.random() * 2.5, life: 10 + Math.random() * 8, c: Math.random() < 0.6 ? ink : pal[(Math.random() * pal.length) | 0] });
      }
      for (let i = flecks.length - 1; i >= 0; i--) {
        const p = flecks[i];
        p.x += p.vx; p.y += p.vy; p.vy += 0.35;
        put(d, p.x, p.y, p.c, false);
        if (--p.life <= 0) flecks.splice(i, 1);
      }

      ctx!.putImageData(out, 0, 0);
    }

    return () => cancelAnimationFrame(raf);
  }, [scene]);

  return <canvas ref={ref} width={scene.width} height={scene.height} className={className} aria-hidden="true" />;
}
