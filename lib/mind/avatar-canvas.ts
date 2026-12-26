// The drawing tools behind the avatar. Shapes are polygons in canvas pixels. Most are symmetric
// and give x as the distance from the middle line.

export const avatarViews = {
  full: { x: 0, y: 0, width: 72, height: 180 },
  bust: { x: 8, y: 10, width: 48, height: 48 },
  head: { x: 6, y: 4, width: 52, height: 52 },
  face: { x: 18, y: 24, width: 28, height: 28 },
  top: { x: 0, y: 48, width: 64, height: 64 },
  ears: { x: 8, y: 20, width: 48, height: 48 },
  bottom: { x: 0, y: 106, width: 72, height: 72 },
  shoes: { x: 8, y: 138, width: 48, height: 40 },
  hand: { x: 0, y: 45, width: 72, height: 72 },
  arms: { x: 0, y: 46, width: 72, height: 72 },
};

export type AvatarView = keyof typeof avatarViews;

export type Rgb = [number, number, number];
export type Point = [number, number];
export type Shape = (x: number, y: number) => boolean;
export type Tone = (x: number, y: number, side: number) => number;

export const width = avatarViews.full.width;
export const height = avatarViews.full.height;
export const middle = 32;

export const ink: Rgb = [24, 18, 18];

export function hexToRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * amount)) as Rgb;
}

export function luminance([r, g, b]: Rgb) {
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
}

/** Seven tones from shadow to highlight, with the color itself at 3. */
export function ramp(base: Rgb, shadow: Rgb = [16, 12, 24], light: Rgb = [255, 246, 226]): Rgb[] {
  const shine = 0.3 + 0.7 * luminance(base);
  const depth = luminance(base) > 0.7 ? 0.62 : 1;
  return [
    mix(base, shadow, 0.68 * depth),
    mix(base, shadow, 0.44 * depth),
    mix(base, shadow, 0.2 * depth),
    base,
    mix(base, light, 0.16 * shine),
    mix(base, light, 0.32 * shine),
    mix(base, light, 0.5 * shine),
  ];
}

export function hash(x: number, y: number) {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Smooth noise from 0 to 1. */
export function noise(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const fx = ease(x - x0);
  const fy = ease(y - y0);
  const top = hash(x0, y0) * (1 - fx) + hash(x0 + 1, y0) * fx;
  const bottom = hash(x0, y0 + 1) * (1 - fx) + hash(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

export function polygon(points: Point[]): Shape {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  return (x, y) => {
    if (x < left || x > right || y < top || y > bottom) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
}

/** A shape mirrored in the middle line. Points give the distance from it. */
export function mirrored(points: Point[]): Shape {
  const half = polygon(points);
  return (x, y) => half(Math.abs(x - middle), y);
}

export function ellipse(cx: number, cy: number, rx: number, ry: number): Shape {
  return (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}

/** An arm or a strap: a line that goes from one thickness to another, with round ends. */
export function limb([x0, y0]: Point, r0: number, [x1, y1]: Point, r1: number): Shape {
  const [dx, dy] = [x1 - x0, y1 - y0];
  return (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= r0 + (r1 - r0) * t;
  };
}

export const any =
  (...shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.some((shape) => shape(x, y));
export const without =
  (shape: Shape, ...holes: Shape[]): Shape =>
  (x, y) =>
    shape(x, y) && !holes.some((hole) => hole(x, y));
export const within =
  (...shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.every((shape) => shape(x, y));
/** Moves the edge in and out, for curls and knitwear. */
export const rough =
  (shape: Shape, size: number, amount: number): Shape =>
  (x, y) =>
    shape(
      x + (noise(x / size, y / size) - 0.5) * amount,
      y + (noise(x / size + 40, y / size + 9) - 0.5) * amount,
    );

export function createCanvas(firstRow: number, lastRow: number) {
  const pixels = new Uint8ClampedArray(width * height * 4);

  const set = (x: number, y: number, [r, g, b]: Rgb, alpha = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    if (alpha < 1 && !pixels[i + 3]) return;
    pixels[i] += (r - pixels[i]) * alpha;
    pixels[i + 1] += (g - pixels[i + 1]) * alpha;
    pixels[i + 2] += (b - pixels[i + 2]) * alpha;
    pixels[i + 3] = 255;
  };

  return {
    pixels,
    set,
    /** Fills a shape with light from the upper left, darker edges and an optional texture. */
    paint(
      shape: Shape,
      tones: Rgb[],
      { tone, edge = 1.3, light = 1, grain = 0.5, alpha = 1, shadow = 0, joins }: {
        tone?: Tone;
        edge?: number;
        light?: number;
        grain?: number;
        alpha?: number;
        /** Rows of shadow the shape casts on what is below it. */
        shadow?: number;
        /** What the shape grows out of. It gets no outline there. */
        joins?: Shape;
      } = {},
    ) {
      const mask = new Uint8Array(width * height);
      const from = Math.max(0, firstRow - 4);
      const to = Math.min(height, lastRow + 1);
      for (let y = from; y < to; y++) {
        for (let x = 0; x < width; x++) {
          if (shape(x + 0.5, y + 0.5)) mask[y * width + x] = 1;
        }
      }
      const filled = (x: number, y: number) =>
        x >= 0 &&
        x < width &&
        (y < from || y >= to || mask[y * width + x] === 1 || joins?.(x + 0.5, y + 0.5) === true);
      if (shadow) {
        for (let y = from; y < to; y++) {
          for (let x = 0; x < width; x++) {
            if (filled(x, y)) continue;
            for (let step = 1; step <= shadow; step++) {
              if (y - step >= from && mask[(y - step) * width + x]) {
                set(x, y, [30, 10, 14], step === 1 ? 0.42 : 0.24);
                break;
              }
            }
          }
        }
      }
      for (let y = from; y < to; y++) {
        const row = mask.subarray(y * width, (y + 1) * width);
        const left = row.indexOf(1);
        if (left < 0) continue;
        const span = Math.max(1, row.lastIndexOf(1) - left);
        for (let x = left; x <= left + span; x++) {
          if (!row[x]) continue;
          const side = ((x - left) / span) * 2 - 1;
          let value = 3.1 + light * (side < -0.15 ? 0.35 : -Math.max(0, side - 0.15) * 1.5);
          if (!filled(x + 1, y) || !filled(x, y + 1)) value -= edge;
          else if (!filled(x - 1, y) || !filled(x, y - 1)) value -= edge * 0.6;
          value += (hash(x, y) - 0.5) * grain;
          if (tone) value += tone(x + 0.5, y + 0.5, side);
          set(x, y, tones[Math.max(0, Math.min(6, Math.round(value)))], alpha);
        }
      }
    },
    /** Draws letters as pixels. Letters without a color are left out. */
    sprite(rows: string[], left: number, top: number, colors: Record<string, Rgb>, flip = false) {
      rows.forEach((row, y) => {
        [...row].forEach((letter, x) => {
          const color = colors[letter];
          if (color) set(flip ? left + row.length - 1 - x : left + x, top + y, color);
        });
      });
    },
  };
}

export type Canvas = ReturnType<typeof createCanvas>;

/**
 * A canvas that draws everything above the eyebrows lower. The heads, hair and hats are drawn for
 * a taller skull.
 */
export function lowered(canvas: Canvas): Canvas {
  const brow = 31;
  const amount = 1.28;
  const drawn = (y: number) => (y < brow ? brow - (brow - y) * amount : y);
  const shown = (y: number) => (y < brow ? Math.round(brow - (brow - y) / amount) : y);
  return {
    ...canvas,
    paint: (shape, tones, { tone, ...options } = {}) =>
      canvas.paint((x, y) => shape(x, drawn(y)), tones, {
        ...options,
        tone: tone && ((x, y, side) => tone(x, drawn(y), side)),
      }),
    set: (x, y, color, alpha) => canvas.set(x, shown(y), color, alpha),
    sprite: (rows, left, top, colors, flip) => canvas.sprite(rows, left, shown(top), colors, flip),
  };
}

export const gold = ramp([222, 172, 66], [80, 40, 10]);

export const logos = {
  large: [
    ".###.####..###..##..#...#..",
    "##...#....##...#..#.##.##..",
    ".##..###...##..####.#.#.#..",
    "...#.#.......#.#..#.#...#..",
    "###..####.###..#..#.#...#.#",
  ],
  medium: [
    "www.www.www.www.w...w..",
    "w...w...w...w.w.ww.ww..",
    "www.ww..www.www.w.w.w..",
    "..w.w.....w.w.w.w...w..",
    "www.www.www.w.w.w...w.w",
  ],
  small: [
    "ww.ww.ww..w..w.w.",
    "w..w..w..w.w.www.",
    "ww.ww.ww.www.www.",
    ".w.w...w.w.w.w.w.",
    "ww.ww.ww.w.w.w.ww",
  ],
  woodbird: [
    ".wwwwwwwwwwwwwwww.",
    ".rwrwrrwrrwrrwrrw.",
    ".rrrwrrwrrwrrwrrw.",
    "wwwwwwwwwwwwwwwwww",
    "wrrwrrwrrwwrwwrwrw",
    "wrwwrwwrwwrwrwrrrw",
    "wrrwrrwrrwrrrwrrrw",
    "wwrwrwwwrwrwrwrwrw",
    "wrrwrrwrrwrwrwrwrw",
    "wwwwwwwwwwwwwwwwww",
    ".rrrwrwrwrrrwrwrr.",
    ".rwrwrrrwwrwwrrwr.",
    ".rrrwrwrwrrrwrwrr.",
  ],
};
