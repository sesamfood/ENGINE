import { avatarOptions, printableTops, type AvatarConfig, type AvatarPart } from "./avatar";

// Draws an avatar as pixel art: a standing figure lit from the upper left. Shapes are polygons
// in canvas pixels. Most are symmetric and give x as the distance from the middle line.

export const avatarViews = {
  full: { x: 0, y: 0, width: 72, height: 180 },
  bust: { x: 8, y: 8, width: 48, height: 48 },
  head: { x: 4, y: 0, width: 56, height: 56 },
  face: { x: 18, y: 24, width: 28, height: 28 },
  top: { x: 0, y: 48, width: 64, height: 64 },
  ears: { x: 8, y: 20, width: 48, height: 48 },
  bottom: { x: 0, y: 106, width: 72, height: 72 },
  shoes: { x: 8, y: 138, width: 48, height: 40 },
  hand: { x: 8, y: 94, width: 64, height: 64 },
  arms: { x: 0, y: 46, width: 72, height: 72 },
};

export type AvatarView = keyof typeof avatarViews;

type Rgb = [number, number, number];
type Point = [number, number];
type Shape = (x: number, y: number) => boolean;
type Tone = (x: number, y: number, side: number) => number;

const width = avatarViews.full.width;
const height = avatarViews.full.height;
const middle = 32;

const ink: Rgb = [24, 18, 18];

export function hexToRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * amount)) as Rgb;
}

function luminance([r, g, b]: Rgb) {
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
}

/** Seven tones from shadow to highlight, with the color itself at 3. */
function ramp(base: Rgb, shadow: Rgb = [16, 12, 24], light: Rgb = [255, 246, 226]): Rgb[] {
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

function hash(x: number, y: number) {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** Smooth noise from 0 to 1. */
function noise(x: number, y: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const fx = ease(x - x0);
  const fy = ease(y - y0);
  const top = hash(x0, y0) * (1 - fx) + hash(x0 + 1, y0) * fx;
  const bottom = hash(x0, y0 + 1) * (1 - fx) + hash(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

function polygon(points: Point[]): Shape {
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
function mirrored(points: Point[]): Shape {
  const half = polygon(points);
  return (x, y) => half(Math.abs(x - middle), y);
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Shape {
  return (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}

const any =
  (...shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.some((shape) => shape(x, y));
const without =
  (shape: Shape, ...holes: Shape[]): Shape =>
  (x, y) =>
    shape(x, y) && !holes.some((hole) => hole(x, y));
const within =
  (...shapes: Shape[]): Shape =>
  (x, y) =>
    shapes.every((shape) => shape(x, y));
/** Moves the edge in and out, for curls and knitwear. */
const rough =
  (shape: Shape, size: number, amount: number): Shape =>
  (x, y) =>
    shape(
      x + (noise(x / size, y / size) - 0.5) * amount,
      y + (noise(x / size + 40, y / size + 9) - 0.5) * amount,
    );

function createCanvas(firstRow: number, lastRow: number) {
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
      { tone, edge = 1.3, light = 1, grain = 0.5, alpha = 1, shadow = 0 }: {
        tone?: Tone;
        edge?: number;
        light?: number;
        grain?: number;
        alpha?: number;
        /** Rows of shadow the shape casts on what is below it. */
        shadow?: number;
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
        x >= 0 && x < width && (y < from || y >= to || mask[y * width + x] === 1);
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

type Canvas = ReturnType<typeof createCanvas>;

const headShapes: Record<string, Point[]> = {
  oval: [[0, 18.5], [5, 19], [8.5, 21.5], [10.6, 26], [11, 33], [10.7, 40], [9.4, 45], [6.6, 49.2], [3.6, 51.6], [0, 52]],
  round: [[0, 18.5], [5, 19], [9, 21.5], [11.2, 26], [11.7, 33], [11.8, 40], [10.7, 45.5], [8, 49.4], [4.4, 51.4], [0, 51.7]],
  square: [[0, 18.5], [5, 19], [9, 21.5], [11, 26], [11.2, 33], [11.1, 41], [10.4, 46.5], [8, 50.2], [5, 52], [0, 52.2]],
  narrow: [[0, 18.5], [5, 19], [8.2, 21.5], [10, 26], [10.2, 33], [9.7, 40], [8.2, 45.5], [5.4, 49.8], [2.6, 52.2], [0, 52.6]],
};

const forehead: Point[] = [[0, 25.5], [5.5, 25.8], [8.4, 28], [9.4, 32], [9.8, 36], [9.8, 60], [0, 60]];

/** How much wider than normal the body is at the shoulders, waist and hips. */
const builds: Record<string, [number, number, number]> = {
  regular: [1, 1, 1],
  slim: [0.92, 0.9, 0.93],
  curvy: [0.92, 0.88, 1.02],
  broad: [1.09, 1.03, 1],
  heavy: [1.05, 1.13, 1.08],
};

const logos = {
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

function colorOf(config: AvatarConfig, part: AvatarPart, brand: Rgb): Rgb {
  const options: { id: string; color?: string }[] = avatarOptions[part];
  const color = options.find((option) => option.id === config[part])?.color;
  return !color || color === "brand" ? brand : hexToRgb(color);
}

/** Returns the full canvas as RGBA. Only the rows of the given view are certain to be drawn. */
export function drawAvatar(config: AvatarConfig, view: AvatarView, brand: Rgb) {
  const area = avatarViews[view];
  const canvas = createCanvas(area.y, area.y + area.height);
  const color = (part: AvatarPart) => colorOf(config, part, brand);
  const skinBase = color("skin");
  const skin = ramp(skinBase, [74, 18, 12], [255, 226, 178]);
  const hair = ramp(color("hairColor"), [26, 10, 8], [255, 224, 160]);

  const [shoulders, waist, hips] = builds[config.build];
  const stretch = (y: number) => {
    if (y < 80) return shoulders;
    if (y < 98) return shoulders + ((waist - shoulders) * (y - 80)) / 18;
    if (y < 114) return waist + ((hips - waist) * (y - 98)) / 16;
    return y < 150 ? hips : hips + ((1 - hips) * Math.min(20, y - 150)) / 20;
  };
  const body = (points: Point[]): Shape => {
    const half = polygon(points);
    return (x, y) => half(Math.abs(x - middle) / stretch(y), y);
  };

  // Long hair and beards end above row 84, and trousers start at row 106.
  const showsHead = area.y < 84;
  if (showsHead) drawHairBehind(canvas, config, hair);
  if (area.y + area.height > 100) drawLegs(canvas, config, body, skin, color);
  drawTorso(canvas, config, body, skin, color);
  if (showsHead) {
    drawHead(canvas, config, skin, hair, color);
    drawHair(canvas, config, skin, hair);
    drawGlasses(canvas, config);
    drawHeadwear(canvas, config, color, hair);
    drawEars(canvas, config);
  }
  drawHand(canvas, config, skin, brand);
  drawDropShadow(canvas.pixels);
  return canvas.pixels;
}

/** The soft shadow on the wall to the right of the figure. */
function drawDropShadow(pixels: Uint8ClampedArray) {
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 7; x--) {
      const i = (y * width + x) * 4;
      if (!pixels[i + 3] && pixels[i - 7 * 4 + 3] === 255) pixels[i + 3] = 22;
    }
  }
}

function drawLegs(
  { paint, set }: Canvas,
  config: AvatarConfig,
  body: (points: Point[]) => Shape,
  skin: Rgb[],
  color: (part: AvatarPart) => Rgb,
) {
  const kind = config.bottom;
  const bare = kind === "shorts" || kind === "skirt" || kind === "longSkirt";
  if (bare) {
    paint(
      mirrored([[2, 110], [16, 110], [16.5, 130], [15, 143], [15.8, 152], [13.5, 165], [13.5, 172], [6, 172], [6, 165], [4.4, 152], [4, 143], [2.4, 130]]),
      skin,
      { tone: (x, y) => (Math.abs(y - 144) < 1.2 && Math.abs(Math.abs(x - middle) - 9.5) < 3 ? -0.8 : 0) },
    );
  }

  const shoe = color("shoeColor");
  const leather = ramp(shoe);
  const sole = ramp(luminance(shoe) > 0.75 ? [150, 132, 108] : [232, 226, 212]);
  const rubber = ramp([38, 32, 30]);
  const foot: Point[] = [[7, 163], [15, 163], [18.4, 167.4], [20.6, 170.6], [21.6, 174], [21, 177], [6.4, 177], [5.2, 174], [5.4, 170]];
  const laces: Tone = (x, y) => {
    const h = Math.abs(x - middle);
    return h > 9.5 && h < 14.5 && y < 172 && Math.floor(y) % 2 ? 1.6 : 0;
  };
  const strip = (y0: number, y1: number): Shape => mirrored([[5.2, y0], [21.6, y0], [21, y1], [6, y1]]);
  if (config.shoes === "sandals") {
    paint(mirrored(foot), skin, {
      tone: (x, y) => (y > 173 && Math.floor(x) % 3 === 0 ? -1.2 : 0),
    });
    paint(within(mirrored(foot), (x, y) => (y > 165 && y < 167.5) || (y > 170 && y < 173)), leather);
    paint(strip(175.5, 178), rubber, { grain: 0 });
  } else if (config.shoes === "clogs") {
    paint(mirrored([[6, 162], [15, 162], [19.5, 166], [22, 171], [21.6, 176], [6, 176], [4.6, 171]]), leather, {
      tone: (x, y) => (Math.floor(x) % 3 === 0 && Math.floor(y) % 3 === 0 && y > 167 && y < 173 ? -2.4 : 0.2),
    });
    paint(strip(175, 178), ramp([176, 128, 78]), { grain: 0 });
  } else if (config.shoes === "boots") {
    paint(any(mirrored(foot), mirrored([[6, 150], [15.5, 150], [16, 165], [6, 165]])), leather, { tone: laces });
    paint(strip(174.5, 178), rubber, { grain: 0 });
  } else if (config.shoes === "highTops") {
    paint(any(mirrored(foot), mirrored([[6.4, 153], [15, 153], [15.6, 165], [6.4, 165]])), leather);
    paint(within(mirrored(foot), (x, y) => y > 170.5 && Math.abs(x - middle) > 9), sole, { grain: 0 });
    paint(mirrored([[9, 154], [13, 154], [14.5, 170], [10, 170]]), leather, { tone: laces, edge: 0 });
    paint(strip(174.5, 178), sole, { grain: 0 });
  } else if (config.shoes === "sneakers") {
    paint(mirrored(foot), leather, { tone: laces });
    paint(mirrored([[16.6, 167], [18, 167], [19.4, 173], [17.4, 173]]), sole, { edge: 0 });
    paint(strip(174, 178), sole, { grain: 0 });
  } else {
    paint(mirrored(foot), leather, {
      grain: 0.8,
      tone: (x, y) => {
        const h = Math.abs(x - middle);
        if (config.shoes === "loafers") return y > 170 && y < 172.4 && h > 7 && h < 18 ? 1.8 : y > 176 ? -2 : 0;
        return (y > 172 && y < 173 && h > 7 && h < 19 ? -1 : 0.4) - (y > 176 ? 2 : 0);
      },
    });
  }

  const cloth = color("bottomColor");
  const legs: Record<string, Point[]> = {
    baggy: [[0, 106], [19, 106], [20.4, 114], [21, 135], [22.6, 150], [22.4, 160], [20, 169.4], [5, 170], [2.8, 162], [1.2, 143], [0.7, 128], [0, 128]],
    straight: [[0, 106], [18, 106], [18.6, 130], [18.4, 150], [18.2, 168.4], [5.6, 168.4], [2.4, 145], [0.7, 126], [0, 126]],
    slim: [[0, 106], [17, 106], [17.6, 118], [16.2, 140], [15, 168], [6.4, 168], [4.2, 145], [0.8, 123], [0, 123]],
    joggers: [[0, 106], [18, 106], [19.4, 130], [18.8, 150], [15.4, 164], [15.4, 168], [6, 168], [5.6, 164], [2.4, 145], [0.7, 126], [0, 126]],
    shorts: [[0, 106], [18, 106], [20.2, 128], [20.4, 141], [2.8, 141], [0.8, 126], [0, 126]],
    skirt: [[0, 106], [17, 106], [20, 124], [22.5, 141], [12, 142.5], [0, 143]],
    longSkirt: [[0, 106], [17, 106], [20, 132], [22, 162], [12, 163.5], [0, 164]],
  };
  const cargo = kind === "cargo";
  const denim = kind === "baggy";
  const shape = body(legs[kind === "chef" ? "straight" : cargo ? "baggy" : kind]);
  paint(shape, ramp(cloth), {
    shadow: 2,
    tone: (x, y) => {
      const h = Math.abs(x - middle);
      if (kind === "skirt" || kind === "longSkirt") return Math.sin(x * 1.1 + Math.sin(y / 14)) * 0.9;
      // Folds hang from the crotch and gather above the shoe.
      let value = (noise(x / 5, y / 13) - 0.5) * 1.8;
      if (y > 152 && kind !== "shorts") value += Math.sin(y * 0.9 + h * 0.35) * 0.7;
      if (h < 1 && y < 128) value -= 1.2;
      if (y > 117 && y < 128) value -= Math.max(0, 1 - Math.abs(h - (y - 117)) / 1.4);
      if (denim && Math.abs(h - 18.4) < 0.6 && y > 112) value += 0.9;
      if (denim && y > 110 && y < 118 && Math.abs(h - 12 - (118 - y) * 0.45) < 0.6) value += 1;
      if (kind === "joggers" && y > 163) value += Math.floor(x) % 2 ? -0.9 : 0.4;
      return value;
    },
  });
  if (cargo) {
    paint(body([[14, 130], [22, 130], [22.6, 145], [14, 145]]), ramp(cloth), {
      tone: (x, y) => (y < 133.5 ? 0.8 : y < 134.5 ? -1.4 : 0),
    });
  }
  if (kind === "chef") {
    const check = luminance(cloth) > 0.4 ? ink : ([236, 232, 222] as Rgb);
    for (let y = 106; y < 170; y++) {
      for (let x = 0; x < width; x++) {
        if ((x >> 1) % 2 === (y >> 1) % 2 && shape(x + 0.5, y + 0.5)) set(x, y, check, 0.38);
      }
    }
  }
  if (kind === "joggers") {
    paint(any(polygon([[29, 108], [30.2, 108], [29.6, 120], [28.4, 120]]), polygon([[33.6, 108], [34.8, 108], [35.4, 118], [34.2, 118]])), ramp([232, 226, 214]), { edge: 0 });
  }
}

const sleeveless: Point[] = [[0, 53], [9, 52], [13, 53], [14.4, 60], [15.4, 70], [16.4, 84], [16.6, 107], [15, 110.5], [0, 111]];
const shortSleeves: Point[] = [[0, 53], [7, 51.6], [9.5, 52.2], [14, 54.6], [19, 56.8], [22, 60.4], [24, 65.5], [26.2, 72.5], [28.4, 79], [27.4, 81.4], [17.6, 84.8], [16.8, 84.8], [17, 107], [15.4, 110.6], [0, 111.2]];
const longSleeves: Point[] = [[0, 53], [7, 51.6], [9.5, 52.2], [14, 54.6], [19, 56.8], [22.4, 60.4], [24.6, 68], [26.6, 80], [27, 92], [26.2, 105], [25.6, 108.6], [16.4, 108.6], [16.6, 110], [15.4, 111.2], [0, 111.6]];

function drawTorso(
  { paint, sprite, set }: Canvas,
  config: AvatarConfig,
  body: (points: Point[]) => Shape,
  skin: Rgb[],
  color: (part: AvatarPart) => Rgb,
) {
  // Neck, shoulders and arms.
  const neckline = mirrored([[0, 45], [7, 45], [7.2, 52], [9.5, 55], [9.5, 64], [0, 64]]);
  const arms = body([[6, 52.4], [13.6, 55], [18.6, 57.6], [21.6, 62], [23.4, 72], [25.2, 80], [25.6, 90], [24.8, 99], [24.8, 106], [24.4, 113.6], [22.4, 117.8], [19, 118.8], [17.2, 115.6], [16.6, 108], [16.6, 100], [15.6, 86], [13, 70], [0, 70], [0, 54]]);
  paint(any(arms, neckline), skin, {
    shadow: 2,
    tone: (x, y) => {
      const h = Math.abs(x - middle);
      if (y > 109 && h > 16) return Math.floor(h) % 3 === 0 ? -1.3 : 0.3;
      if (y < 56 && h < 8) return y < 53.5 ? -1.1 : -0.3;
      if (y > 60 && y < 62 && h > 2 && h < 12) return -0.7;
      return 0;
    },
  });
  const tattoo = config.tattoo;
  if (tattoo !== "none") {
    const inked: Shape = (x, y) => {
      const h = Math.abs(x - middle);
      if (tattoo === "neck") {
        return y > 49.5 && y < 56 && x > 34 && x < 39.5 && noise(x / 1.4, y / 1.4) > 0.5;
      }
      if (h < 16 || y > 107) return false;
      if (tattoo === "bands") return (y > 88 && y < 90.4) || (y > 92 && y < 93.4);
      if (tattoo === "small") {
        return x < middle
          ? ellipse(12, 93, 2.6, 2.6)(x, y) && !ellipse(12, 93, 1.2, 1.2)(x, y)
          : Math.abs(x - 52.5) + Math.abs(y - 95) < 3 && Math.floor(x + y) % 2 === 0;
      }
      if (tattoo === "sleeve" && x > middle) return false;
      return noise(x / 2.1, y / 2.4 + (x > middle ? 7 : 0)) > 0.53;
    };
    const mark = mix(skin[1], [22, 26, 34], 0.72);
    for (let y = 48; y < 108; y++) {
      for (let x = 0; x < width; x++) {
        if (inked(x + 0.5, y + 0.5) && (arms(x + 0.5, y + 0.5) || neckline(x + 0.5, y + 0.5))) {
          set(x, y, mark, 0.8);
        }
      }
    }
  }

  const kind = config.top;
  const woodbird = kind === "woodbird";
  const base = color(woodbird ? "woodbirdColor" : "topColor");
  const cloth = ramp(base);
  const paper: Rgb = [238, 234, 224];
  const contrast = luminance(base) > 0.55 ? ink : paper;
  const short = kind === "tee" || kind === "polo" || woodbird;
  const outline = kind === "tank" ? sleeveless : short ? shortSleeves : longSleeves;
  const necks: Record<string, Shape> = {
    tank: ellipse(middle, 51, 8.4, 12),
    polo: mirrored([[0, 50], [7.4, 50], [6, 55], [1.2, 60], [0, 60]]),
    chef: mirrored([[0, 50], [6, 50], [4.4, 54], [0, 54]]),
  };
  const neck = necks[kind] ?? ellipse(middle, 50.5, 8.6, 6.6);

  const garment = without(body(outline), neck);

  const ribbed = kind === "sweatshirt" || kind === "hoodie";
  const folds: Tone = (x, y) => {
    const h = Math.abs(x - middle);
    let value = (noise(x / 4.5, y / 15) - 0.5) * 1.5;
    // The seam between sleeve and body, and the creases that pull towards the armpit.
    if (kind !== "tank" && y > 66 && Math.abs(h - 17) < 0.9) value -= 1.5;
    if (kind !== "tank" && y > 60 && y < 72 && Math.abs(h - 16 + (y - 60) * 0.18) < 0.8) value -= 0.7;
    if (y > 98 && h < 16) value += Math.sin(y * 0.8 + x * 0.25) * 0.45;
    if (ribbed && ((y > 106.5 && h < 17) || (y > 104.5 && h > 17))) value += Math.floor(x) % 2 ? -1 : 0.3;
    if (short && h > 17 && y > 79 - (h - 17) * 0.1 && y < 80.4 - (h - 17) * 0.1) value -= 0.6;
    return value;
  };
  paint(garment, cloth, { tone: folds, shadow: 2 });

  // Collars, plackets and seams.
  const collar = without(ellipse(middle, 50.8, 10.2, 8.2), ellipse(middle, 50.5, 8.6, 6.6), (x, y) => y < 51.5);
  if (["tee", "woodbird", "longSleeve", "sweatshirt"].includes(kind)) {
    paint(within(collar, body(outline)), cloth, { tone: () => 0.6, edge: 0.9, light: 0.5 });
  }
  if (kind === "polo") {
    paint(polygon([[31, 58], [33, 58], [33, 70], [31, 70]]), cloth, { tone: () => 0.5, edge: 0.8 });
    for (let y = 61; y < 70; y += 4) set(32, y, contrast);
    paint(mirrored([[7, 49], [8.8, 50.4], [10.4, 54.4], [5, 60.4], [1.4, 58.4], [6.2, 53.4]]), cloth, { tone: () => 0.7, shadow: 1 });
  }
  if (kind === "chef") {
    paint(mirrored([[0, 53], [6, 48.6], [8.6, 50.4], [8.6, 54.4], [2, 57], [0, 56]]), cloth, { tone: () => 0.5, shadow: 1 });
    for (let y = 58; y < 111; y++) set(30 + Math.max(0, Math.floor((64 - y) / 2)), y, cloth[1]);
    for (let y = 63; y < 104; y += 9) {
      sprite(["kk", "kk"], 18, y, { k: contrast });
      sprite(["kk", "kk"], 26, y, { k: contrast });
    }
  }
  if (kind === "hoodie") {
    paint(without(mirrored([[0, 47.6], [9, 47.6], [13, 52], [12.4, 57.4], [5, 63], [0, 64]]), ellipse(middle, 50, 7.6, 8.6)), cloth, {
      tone: (x, y) => (y > 58 ? 0.6 : 0),
      shadow: 2,
    });
    paint(body([[0, 90], [9, 90], [13, 97], [13, 104.6], [0, 104.6]]), cloth, { tone: (x, y) => (y < 91.4 ? 0.8 : 0) });
    paint(any(polygon([[27, 61], [28.2, 61], [28.4, 73], [27.2, 73]]), polygon([[35.8, 61], [37, 61], [36.8, 71], [35.6, 71]])), ramp(contrast), { edge: 0 });
  }

  if (woodbird) {
    // The blue tee has a red and white print, the white and black ones a blue and yellow.
    const blueTee = config.woodbirdColor === "blue";
    sprite(logos.woodbird, 31, 62, {
      r: blueTee ? [208, 52, 44] : [58, 84, 170],
      w: blueTee ? [240, 236, 226] : [232, 238, 172],
    });
  } else if (printableTops.includes(kind) && config.print === "large") {
    // A bib covers all but the ends of the logo, and has its own.
    if (config.apron !== "bib") sprite(logos.large, 19, kind === "hoodie" ? 74 : 72, { "#": contrast });
  } else {
    // Below the hood's strings, and clear of the tank top's narrow side.
    sprite(logos.small, kind === "tank" ? 29 : 32, kind === "hoodie" ? 77 : 65, { w: contrast });
  }

  drawNeckAndWrist({ paint, sprite, set }, config, skin, outline === longSleeves);

  if (config.apron !== "none") {
    const apron = ramp(color("apronColor"));
    const waistTie = body([[0, 91], [17, 91], [17, 93.6], [0, 93.6]]);
    paint(waistTie, apron, { edge: 0.6 });
    const bib: Point[] = [[0, 68], [9.6, 68], [10.4, 78], [15.4, 91], [17.4, 104], [17.8, 137], [0, 138]];
    const waistApron: Point[] = [[0, 94], [16.4, 94], [17.6, 106], [18, 130], [0, 131]];
    if (config.apron === "bib") {
      paint(mirrored([[7.8, 53], [9.4, 53], [9.6, 70], [8, 70]]), apron, { edge: 0.8 });
    }
    paint(mirrored(config.apron === "bib" ? bib : waistApron), apron, {
      shadow: 2,
      tone: (x, y) => (noise(x / 5, y / 18) - 0.5) * 1.4 + (config.apron === "bib" && y > 69 && y < 70.4 ? 0.9 : 0),
    });
    paint(mirrored([[0, 104], [10.6, 104], [10.6, 117], [0, 117]]), apron, {
      tone: (x, y) => (y < 106 ? 0.8 : 0) + (Math.abs(x - middle) < 0.6 ? -1 : 0),
    });
    if (config.apron === "bib") {
      const mark = luminance(color("apronColor")) > 0.55 ? ink : paper;
      sprite(logos.medium, 21, 80, { w: mark });
    }
  }
}

const gold = ramp([222, 172, 66], [80, 40, 10]);

function drawNeckAndWrist(
  { paint, sprite, set }: Pick<Canvas, "paint" | "sprite" | "set">,
  config: AvatarConfig,
  skin: Rgb[],
  longSleeved: boolean,
) {
  const pearl = ramp([238, 232, 222]);
  const hanging = (depth: number): Shape =>
    without(ellipse(middle, 50, 9.2, depth), ellipse(middle, 50, 8.2, depth - 1.2), (x, y) => y < 52);
  if (config.neck === "chain") paint(hanging(13), gold, { edge: 0.4, grain: 2.5 });
  if (config.neck === "pendant") {
    paint(hanging(16), gold, { edge: 0.4, grain: 1.5 });
    paint(ellipse(middle, 67.5, 2.2, 2.6), gold, { edge: 0.8 });
  }
  if (config.neck === "pearls") {
    for (let i = 0; i <= 10; i++) {
      const angle = Math.PI * (0.06 + (i / 10) * 0.88);
      paint(ellipse(middle + Math.cos(angle) * 9, 51 + Math.sin(angle) * 8.4, 1.3, 1.3), pearl, { edge: 0.6 });
    }
  }
  if (config.neck === "neckerchief") {
    const red = ramp([190, 44, 40]);
    const dots: Tone = (x, y) => (Math.floor(x) % 4 === 0 && Math.floor(y) % 4 === 0 ? 3 : 0);
    paint(mirrored([[0, 50], [8.4, 48.6], [10, 52], [6, 57], [0, 64]]), red, { shadow: 2, tone: dots });
    paint(mirrored([[0, 49.6], [8.4, 48.2], [9.4, 51.4], [0, 54.2]]), red, { shadow: 1, tone: dots });
  }
  if (config.neck === "scarf") {
    const wool = ramp([172, 60, 48]);
    const knit: Tone = (x, y) => (Math.floor(y) % 3 === 0 ? -0.8 : 0.2);
    paint(polygon([[35, 56], [42, 55], [43.5, 86], [36, 86]]), wool, {
      shadow: 2,
      tone: (x, y) => (y > 82 ? (Math.floor(x) % 2 ? -1.6 : 0.4) : knit(x, y, 0)),
    });
    paint(mirrored([[0, 48], [9, 46.6], [11.6, 51], [10, 57.4], [0, 59.6]]), wool, { shadow: 2, tone: knit });
  }
  if (config.neck === "bowTie") {
    paint(mirrored([[0, 55.4], [6, 52.6], [6.6, 60.4], [0, 57.8]]), ramp([150, 30, 44]), { shadow: 1 });
    paint(polygon([[30.6, 54.6], [33.4, 54.6], [33.4, 58.4], [30.6, 58.4]]), ramp([124, 22, 36]));
  }
  if (config.neck === "lanyard") {
    const strap = ramp([30, 84, 190]);
    paint(mirrored([[8.4, 53], [9.8, 53], [1, 84], [0, 84], [0, 82]]), strap, { edge: 0.4, shadow: 1 });
    sprite([".kk..", "wwwww", "wbbww", "wbbww", "wwwww", "wkkkw", "wwwww"], 30, 83, {
      k: ink,
      w: [240, 238, 230],
      b: skin[3],
    });
  }

  // The wrist to the left in the picture. Below a long sleeve it sits at the cuff.
  const top = longSleeved ? 107 : 101;
  const band: Shape = (x, y) => x > 7 && x < 15.8 && y > top && y < top + 3;
  if (config.wrist === "watch") {
    paint(band, ramp([34, 32, 34]), { edge: 0.6 });
    sprite([".ggg.", "gwwwg", "gwkkg", "gwwwg", ".ggg."], 9, top - 1, { g: gold[3], w: [240, 240, 234], k: ink });
  }
  if (config.wrist === "gold") paint(within(band, (x, y) => y < top + 2), gold, { edge: 0.4, grain: 2 });
  if (config.wrist === "beads") {
    for (let x = 7; x < 16; x++) {
      set(x, top + 1, x % 2 ? [196, 66, 52] : [60, 122, 128]);
      set(x, top + 2, x % 2 ? [120, 34, 28] : [34, 78, 84]);
    }
  }
  if (config.wrist === "sweatband") {
    paint((x, y) => x > 7 && x < 15.8 && y > top - (longSleeved ? 0 : 3) && y < top + 3, ramp([232, 228, 220]), {
      tone: (x) => (Math.floor(x) % 2 ? -0.5 : 0.2),
    });
  }
}

function drawHead(
  { paint, sprite, set }: Canvas,
  config: AvatarConfig,
  skin: Rgb[],
  hair: Rgb[],
  color: (part: AvatarPart) => Rgb,
) {
  const head = mirrored(headShapes[config.face]);
  if (config.headwear !== "hijab") {
    paint(any(ellipse(middle - 11.6, 38.4, 2.3, 4), ellipse(middle + 11.6, 38.4, 2.3, 4)), skin, {
      tone: (x) => (Math.abs(Math.abs(x - middle) - 11.6) < 0.8 ? -0.9 : -0.1),
    });
  }
  paint(head, skin, {
    shadow: 3,
    edge: 1,
    grain: 0.8,
    tone: (x, y) => {
      const h = Math.abs(x - middle);
      let value = 0;
      if (h < 3 && y > 22 && y < 32) value += 0.5;
      if (h > 4 && h < 8 && y > 38.5 && y < 41.6) value += 0.7;
      if (h > 8 && y > 38) value -= 0.6;
      if (y > 49.5) value -= 0.7;
      return value;
    },
  });

  if (config.detail === "vitiligo") {
    const pale = ramp(mix(skin[3], [250, 226, 208], 0.72), [74, 18, 12]);
    paint(within(head, (x, y) => noise(x / 4 + 3, y / 4) > 0.6 && y > 27), pale, { edge: 0, light: 0.6 });
  }
  if (config.detail === "blush") {
    for (const cx of [middle - 7, middle + 7]) {
      for (let y = 39; y < 43; y++) {
        for (let x = Math.floor(cx - 2.5); x < cx + 2.5; x++) set(x, y, [226, 78, 78], 0.3);
      }
    }
  }
  const mark = mix(skin[1], [92, 34, 14], 0.4);
  if (config.detail === "freckles") {
    for (const [x, y] of [[5, 39], [7, 40], [4, 41], [6, 42], [8, 38], [2, 39]]) {
      set(middle - 1 - x, y, mark, 0.6);
      set(middle + x, y - (x % 2), mark, 0.6);
    }
  }

  // Eyes, mirrored. The first column is closest to the nose.
  const iris = color("eyeColor");
  const eyeColors = {
    k: ink,
    d: mix(skin[1], ink, 0.35),
    w: mix([244, 238, 230], skin[3], 0.12),
    i: iris,
    j: mix(iris, [255, 255, 255], 0.35),
    p: mix(iris, ink, 0.75),
    s: skin[2],
    c: skin[1],
  };
  const eyes: Record<string, string[]> = {
    normal: [".ckkc.", ".wipw.", ".wiiw.", "..ss.."],
    big: [".ckkc.", ".wipiw", ".wppiw", ".wiijw", "..sss."],
    almond: ["....ck", ".ckkk.", ".wipw.", "..cc.."],
    lashes: ["..kkkk", ".kipwk", ".wiiw.", "..ss.."],
    narrow: ["......", ".kkkkk", ".wpiw.", "..ss.."],
    sleepy: [".cccc.", ".kkkk.", ".wpiw.", "..ss.."],
    happy: ["..kkk.", ".k...k", "......"],
    closed: ["......", ".k...k", "..kkk."],
  };
  const top = config.eyes === "big" ? 34 : 35;
  sprite(eyes[config.eyes] ?? eyes.normal, middle + 1, top, eyeColors);
  sprite(eyes[config.eyes === "wink" ? "happy" : config.eyes] ?? eyes.normal, middle - 7, top, eyeColors, true);

  const makeup = config.makeup;
  if (makeup === "shadow" || makeup === "glam") {
    const lid: Rgb = makeup === "glam" ? [214, 164, 78] : [128, 84, 160];
    for (let x = 2; x < 7; x++) {
      set(middle + x, top - 1, lid, 0.65);
      set(middle - 1 - x, top - 1, lid, 0.65);
    }
  }
  if (makeup === "eyeliner" || makeup === "glam") {
    for (const [x, y] of [[6, 0], [7, -1]]) {
      set(middle + x, top + y, ink);
      set(middle - 1 - x, top + y, ink);
    }
  }

  const brows: Record<string, string[]> = {
    natural: ["..bbbb", ".bbbbb"],
    thick: [".bbbbbb", ".bbbbbb", ".bb...."],
    thin: ["......", ".bbbbb"],
    arched: ["...bbb.", ".bbb..b"],
    straight: [".bbbbbb", ".bbbbbb"],
    bold: [".....bb", "..bbbb.", ".bbb..."],
    slit: ["..bb.bb", ".bbb.bb"],
    none: [],
  };
  const brow = { b: mix(hair[1], ink, 0.15) };
  sprite(brows[config.brows], middle + 1, 31, brow);
  sprite(brows[config.brows], middle - 1 - (brows[config.brows][0]?.length ?? 0), 31, brow, true);

  // s and d are shadows, l is the light on the ridge.
  const noses: Record<string, [string[], number]> = {
    regular: [["..l.s.", "..l.s.", ".lll.s", ".dssd."], 37],
    small: [["......", "......", "..ll..", "..dd.."], 37],
    wide: [["..l.s...", "..l.s...", ".lllll.s", "sdssssds"], 37],
    long: [["..l.s.", "..l.s.", "..l.s.", "..l.s.", ".lll.s", ".dssd."], 36],
    round: [["......", ".llls.", "lllsss", "lllsss", ".dssd."], 37],
  };
  const [noseRows, noseTop] = noses[config.nose];
  sprite(noseRows, middle - noseRows[0].length / 2, noseTop, { l: skin[5], s: mix(skin[2], skin[1], 0.4), d: skin[1] });

  if (config.beard !== "none") drawBeard(paint, config, head, hair);

  const lipsticks: Record<string, Rgb> = {
    red: [188, 28, 40],
    glam: [188, 28, 40],
    pink: [224, 92, 128],
    plum: [108, 30, 58],
  };
  const lip = lipsticks[makeup] ?? mix(skin[2], [178, 62, 58], 0.45);
  const lipDark = mix(lip, [60, 12, 16], 0.5);
  const mouths: Record<string, string[]> = {
    grin: ["d........d", ".dwwwwwwd.", "..wwwwww..", "...llll..."],
    smile: ["d......d", ".dddddd.", "..llll.."],
    laugh: ["dddddddddd", ".wwwwwwww.", ".mmmmmmmm.", "..mrrrrm..", "...llll..."],
    smirk: [".......d", "ddddddd.", "..llll.."],
    calm: [".dddddd.", "..llll.."],
    full: ["..ll.ll..", ".lllllll.", "ddddddddd", ".lpplll..", "..lllll.."],
    surprised: [".llll.", "lmmmml", "lmmmml", ".llll."],
    tongue: ["d........d", ".dddddddd.", "..wrrrrw..", "...rrrr...", "...rrrr..."],
  };
  const mouth = mouths[config.mouth];
  sprite(mouth, Math.round(middle - mouth[0].length / 2), config.mouth === "surprised" ? 43 : 44, {
    d: lipDark,
    l: lip,
    p: mix(lip, [255, 235, 225], 0.4),
    w: [246, 240, 228],
    m: [72, 16, 20],
    r: [214, 92, 92],
  });

  if (config.detail === "mole") set(38, 43, [58, 28, 18]);
  if (config.detail === "dimples") {
    for (const x of [25, 38]) {
      set(x, 43, skin[1]);
      set(x, 44, skin[1]);
    }
  }
  if (config.detail === "lines") {
    for (const [x, y] of [[9, 35], [9, 37], [6, 42], [6, 43]]) {
      set(middle + x, y, skin[1]);
      set(middle - 1 - x, y, skin[1]);
    }
    for (let x = 28; x < 36; x++) set(x, 28, skin[2]);
  }
  if (config.detail === "scar") {
    for (let i = 0; i < 6; i++) set(24 + (i >> 1), 38 + i, mix(skin[5], [240, 170, 150], 0.6));
  }
  if (config.detail === "noseRing") sprite(["g..g", ".gg."], 30, 41, { g: gold[4] });
  if (config.detail === "browRing") sprite(["g", ".", "g"], 39, 30, { g: [226, 226, 230] });
  if (config.detail === "plaster") {
    sprite(["ppppppp", "ppwpwpp", "ppppppp"], 29, 37, { p: [226, 178, 132], w: [250, 226, 196] });
  }
}

function drawBeard(paint: Canvas["paint"], config: AvatarConfig, head: Shape, hair: Rgb[]) {
  const kind = config.beard;
  const bristle: Tone = (x, y) => (noise(x / 1.5, y / 1.9) - 0.5) * 3 + (Math.abs(x - middle) < 5 ? 0.5 : -0.7);
  const moustache = mirrored([[0, 41], [3, 41.4], [6.4, 43], [7, 45], [4.6, 44.4], [0, 43.6]]);
  const jaw = mirrored([[12, 37], [9.6, 37], [8.8, 42.4], [6.8, 44], [6, 47.6], [0, 48.6], [0, 54], [12, 54]]);
  const chin = mirrored([[0, 48.2], [3.6, 48.2], [3.4, 52.6], [0, 53.4]]);
  if (kind === "stubble") {
    const full = within(head, any(moustache, jaw));
    paint(full, hair, { edge: 0, alpha: 0.36, tone: (x, y) => (hash(x, y) - 0.5) * 3 - 0.6 });
    return;
  }
  const shapes: Record<string, Shape> = {
    short: within(head, any(moustache, jaw)),
    full: rough(any(within(head, any(moustache, jaw)), mirrored([[0, 48.6], [7, 47.4], [10.6, 41], [10.8, 47], [8.6, 52.4], [4, 55.6], [0, 56]])), 2, 1),
    long: rough(any(within(head, any(moustache, jaw)), mirrored([[0, 48.6], [7, 47.4], [10.6, 41], [11, 49], [10, 57], [6, 65], [2, 69], [0, 69.4]])), 2.2, 1.4),
    moustache,
    handlebar: any(moustache, mirrored([[5, 43], [8, 44.6], [9.4, 42], [10, 43], [8.4, 46.4], [5, 45]])),
    goatee: chin,
    circle: any(moustache, chin, mirrored([[5.6, 43], [7, 43.6], [6.4, 49], [3, 52], [2.6, 49.4], [5.4, 47.6]])),
    chinstrap: within(head, without(mirrored([[12, 34], [9.4, 34], [8.6, 45], [6, 48.6], [0, 50.2], [0, 54], [12, 54]]))),
  };
  paint(shapes[kind], hair, { tone: bristle, edge: 0.7, shadow: kind === "long" || kind === "full" ? 2 : 0 });
}

type HairStyle = {
  /** The hair on the head, before the face opening is cut out. */
  shape: Shape;
  opening?: Shape;
  texture: Tone;
  behind?: Shape;
  /** Closely cropped sides, drawn as hair thinly covering the skin. */
  cropped?: boolean;
  /** Without hair on top the hair casts no shadow on the forehead. */
  flat?: boolean;
};

const strands: Tone = (x, y) =>
  (noise(x / 1.5 + Math.sin(y / 9) * 0.8, y / 11) - 0.5) * 3.6 + (y > 21 && y < 24.5 ? 0.7 : 0);
const combedBack: Tone = (x, y) =>
  (noise(x / 1.4 + (x - middle) * (30 - y) * 0.012, y / 14) - 0.5) * 3.4 + (y > 19 && y < 22 ? 0.8 : 0);
const swept: Tone = (x, y) => (noise((x + y * 1.3) / 2, (y - x * 0.4) / 7) - 0.5) * 3.8;
const waves: Tone = (x, y) => (noise((x + Math.sin(y / 3.2) * 2) / 1.7, y / 9) - 0.5) * 3.8;
const curly: Tone = (x, y) =>
  (noise((x + y * 0.5) / 1.8, (y - x * 0.5) / 2.3) - 0.45) * 4.6 - Math.max(0, y - 30) * 0.07;
const coily: Tone = (x, y) => (noise(x / 1.25, y / 1.25) - 0.45) * 4 - Math.max(0, y - 32) * 0.05;
const locks: Tone = (x, y) => {
  const column = Math.abs(Math.round(x - middle)) % 3;
  return (column === 0 ? -1.9 : column === 1 ? 0.5 : 0) + ((Math.floor(y) + column) % 3 === 0 ? -0.8 : 0.3);
};
const plait: Tone = (x, y) => {
  const h = Math.abs(x - middle);
  if (y < 44) return strands(x, y, 0);
  return (Math.floor(y + Math.abs(h - 13.4) * 1.2) % 4 === 0 ? -2 : 0.4) + (h < 13.4 ? 0.3 : 0);
};

const cap: Point[] = [[0, 17], [6, 17.4], [9.8, 20.4], [11.8, 26], [12.2, 32], [11.6, 37], [9.6, 37], [0, 37]];
const crop: Point[] = [[0, 15], [6.5, 15.2], [10.8, 18], [13, 23.6], [13, 31], [11.8, 36.4], [9.8, 36.4], [0, 36]];
const curtain: Point[] = [[0, 15], [7, 15.4], [11.6, 18.8], [14, 25], [14.8, 34]];
const face = mirrored(forehead);
const middlePart = mirrored([[0, 23], [2, 25], [6.6, 28.6], [9, 33], [9.6, 40], [9.8, 90], [0, 90]]);
const sidePart = polygon([[37, 23.4], [40.4, 27], [41.8, 33], [41.8, 90], [22.2, 90], [22.2, 32], [25, 29.4], [31, 28]]);

const hairStyles: Record<string, HairStyle> = {
  buzz: { shape: mirrored(cap), opening: face, texture: coily, cropped: true },
  short: {
    shape: rough(mirrored(crop), 2.4, 1.2),
    opening: polygon([[22.4, 60], [22.4, 31], [24, 28.6], [27, 29.4], [29, 27.6], [33, 28.8], [36, 27], [40, 28.4], [41.6, 31.4], [41.6, 60]]),
    texture: swept,
  },
  sidePart: {
    shape: polygon([[20, 36], [18.6, 30], [19, 22], [22.6, 16.4], [29, 13.4], [37, 14.4], [42.4, 18], [44.6, 24], [44.4, 32], [43.4, 36.4], [41.8, 36.4], [22, 36]]),
    opening: sidePart,
    texture: (x, y, side) => swept(x, y, side) - (Math.abs(x - 37.4 - (y - 18) * 0.05) < 0.8 && y < 25 ? 2.2 : 0),
  },
  quiff: {
    shape: rough(any(polygon([[21, 27], [20.2, 19], [23, 12.6], [30, 10], [38.6, 10.4], [43.4, 15], [43.6, 24], [42, 28]]), mirrored(cap)), 2.4, 1.4),
    opening: mirrored([[0, 24.4], [6, 24.8], [9, 27.6], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: (x, y) => (noise((x - y * 0.5) / 1.7, y / 8) - 0.5) * 4 + (y < 14 ? 0.5 : 0),
  },
  slick: { shape: mirrored(cap), opening: mirrored([[0, 23.6], [4, 24], [7.8, 26.6], [9.6, 31], [9.8, 60], [0, 60]]), texture: combedBack },
  messy: {
    shape: rough(mirrored([[0, 12.6], [7, 13], [12, 16.6], [14.6, 23], [14, 30], [12.2, 37], [9.6, 37], [0, 36]]), 2, 5),
    opening: rough(mirrored([[0, 29.4], [6, 28.6], [9.4, 31], [9.8, 60], [0, 60]]), 2, 4),
    texture: (x, y) => (noise((x - y * 0.7) / 1.8, (y + x * 0.4) / 5) - 0.5) * 4.4,
  },
  undercut: {
    shape: rough(polygon([[21.6, 26.4], [20.8, 19], [25, 12.6], [33, 10.6], [41, 13], [43.8, 18.6], [43.4, 27], [41, 29.6]]), 2.4, 1.2),
    opening: polygon([[22, 60], [22, 27.4], [30, 26.4], [37, 28], [41.6, 31], [41.6, 60]]),
    texture: swept,
    cropped: true,
  },
  receding: {
    shape: mirrored(cap),
    opening: mirrored([[0, 24.4], [2.4, 24], [4, 20.6], [7.4, 21.4], [9, 27], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: combedBack,
  },
  crown: {
    shape: rough(mirrored([[13.2, 26], [13.4, 34], [11.6, 39], [9.8, 39], [10, 28], [10.6, 24.6]]), 2, 1.2),
    texture: curly,
    flat: true,
  },
  curls: {
    shape: rough(mirrored([[0, 13.6], [6, 14], [11, 17], [14.6, 22], [15.6, 28], [14.8, 34], [12.6, 37], [9.8, 37], [0, 36]]), 1.7, 3.6),
    opening: rough(mirrored([[0, 30], [4, 29.4], [8, 29.6], [9.8, 33], [9.9, 60], [0, 60]]), 2.4, 2.4),
    texture: curly,
  },
  coils: {
    shape: rough(mirrored([[0, 12.4], [8, 12.6], [11.8, 15.6], [13, 22], [12.8, 31], [11.8, 36.4], [9.8, 36.4], [0, 36]]), 1.4, 1.6),
    opening: rough(face, 1.4, 1),
    texture: coily,
  },
  afro: {
    shape: rough(ellipse(middle, 26, 20.6, 19.6), 1.8, 2.6),
    opening: rough(mirrored([[0, 26.6], [6, 27], [9, 30], [10, 36], [10.6, 60], [0, 60]]), 1.6, 1.4),
    texture: (x, y) => coily(x, y, 0) - Math.max(0, Math.hypot(x - 28, y - 20) - 15) * 0.12,
  },
  cornrows: {
    shape: mirrored(cap),
    opening: face,
    texture: (x, y) => {
      const row = Math.abs(x - middle) / (1 + Math.max(0, y - 17) * 0.035);
      return (Math.floor(row) % 3 === 0 ? -2.2 : 0.5) + (Math.floor(y) % 2 ? 0.5 : -0.3);
    },
  },
  dreads: {
    shape: any(mirrored([...curtain, [15.4, 48], [14.4, 62], [10.6, 62], [10, 40], [0, 36]])),
    opening: middlePart,
    texture: locks,
    behind: mirrored([[0, 30], [14, 30], [16, 48], [15, 65], [0, 66]]),
  },
  mohawk: {
    shape: rough(mirrored([[0, 7.4], [3, 8.2], [5.2, 13], [5.4, 20], [4.2, 27], [0, 28.4]]), 1.8, 2),
    texture: (x, y) => (noise(x / 1.4, y / 9) - 0.5) * 3.8,
    cropped: true,
  },
  mullet: {
    shape: rough(mirrored(crop), 2.2, 1.8),
    opening: polygon([[22.4, 60], [22.4, 31], [25, 28.6], [29, 29.6], [33, 28], [37, 29.6], [41.6, 31.4], [41.6, 60]]),
    texture: strands,
    behind: rough(mirrored([[0, 30], [12, 30], [13.4, 42], [14.4, 56], [12, 63], [0, 64]]), 2, 2.4),
  },
  pixie: {
    shape: rough(mirrored([[0, 14.4], [7, 14.8], [11.6, 18.4], [13.8, 24.6], [13.6, 34], [11.6, 41.4], [9.6, 41.4], [0, 38]]), 2.4, 1.4),
    opening: polygon([[22.4, 60], [22.4, 35.4], [26, 33.4], [33, 30.6], [39, 26.4], [41.2, 30], [41.8, 60]]),
    texture: swept,
  },
  bob: {
    shape: mirrored([...curtain, [15.2, 44], [14, 50.6], [10, 50.6], [9.6, 40], [0, 36]]),
    opening: sidePart,
    texture: strands,
    behind: mirrored([[0, 30], [13.6, 30], [14.4, 49], [0, 50.4]]),
  },
  bangs: {
    shape: mirrored([...curtain, [15.4, 44], [14.4, 51], [10, 51], [9.6, 40], [0, 36]]),
    opening: mirrored([[0, 31.4], [9.4, 31.4], [9.8, 60], [0, 60]]),
    texture: strands,
    behind: mirrored([[0, 30], [13.6, 30], [14.4, 49], [0, 50.4]]),
  },
  long: {
    shape: mirrored([...curtain, [15.8, 50], [16.4, 66], [14.8, 79], [10.6, 80], [10.2, 56], [9.6, 42], [0, 36]]),
    opening: middlePart,
    texture: strands,
    behind: mirrored([[0, 30], [14.4, 30], [16, 50], [16, 66], [0, 66]]),
  },
  wavy: {
    shape: rough(mirrored([...curtain, [16.6, 48], [18, 62], [16.6, 76], [11.4, 78.6], [9.8, 58], [9.6, 42], [0, 36]]), 4, 3.4),
    opening: sidePart,
    texture: waves,
    behind: mirrored([[0, 30], [14.4, 30], [16.4, 50], [17, 64], [0, 64]]),
  },
  longCurls: {
    shape: rough(mirrored([[0, 12.6], [8, 13.4], [14, 18], [17.6, 26], [18.6, 40], [20, 54], [18.6, 68], [12.4, 72], [9.8, 56], [9.6, 42], [0, 36]]), 2.8, 5),
    opening: rough(middlePart, 2.6, 1.8),
    texture: curly,
    behind: mirrored([[0, 28], [16, 28], [18, 50], [17, 64], [0, 64]]),
  },
  ponytail: {
    shape: mirrored(cap),
    opening: mirrored([[0, 24], [5, 24.6], [8.4, 28], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: combedBack,
    behind: rough(polygon([[36, 14], [43, 12.6], [48.4, 17], [50.6, 28], [50, 44], [46.6, 58], [44.8, 58], [44.6, 42], [42, 28], [38, 21]]), 3, 1.6),
  },
  bun: {
    shape: any(mirrored(cap), rough(ellipse(middle, 12, 6.6, 6), 2, 1.2)),
    opening: mirrored([[0, 24], [5, 24.6], [8.4, 28], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: (x, y, side) => (y < 17.4 ? swept(x, y, side) - (y > 16 ? 1.6 : 0) : combedBack(x, y, side)),
  },
  spaceBuns: {
    shape: any(mirrored(cap), rough(mirrored([[4.4, 14], [6.4, 10.8], [10.4, 10], [14, 12.8], [15, 17.4], [13, 21.4], [8, 21.4], [4.8, 18.6]]), 2, 1)),
    opening: middlePart,
    texture: (x, y, side) => (Math.abs(x - middle) > 5 && y < 19 ? swept(x, y, side) : combedBack(x, y, side)),
  },
  braids: {
    shape: any(
      mirrored([[0, 16.4], [7, 16.8], [11.4, 20], [13.4, 26], [13.8, 38], [15.2, 46], [15.6, 64], [14, 76], [12.6, 80], [11.4, 76], [10.8, 60], [10.8, 44], [9.8, 38], [0, 36]]),
    ),
    opening: middlePart,
    texture: plait,
  },
};

/** The lowest row a hat covers. Hair above it is hidden. */
const hatLines: Record<string, number> = {
  bucketHat: 30,
  cap: 28.5,
  capBack: 27,
  beanie: 30,
  bandana: 26,
  chefHat: 27,
  turban: 28,
  santa: 29,
  hijab: height,
};

function drawHairBehind({ paint }: Canvas, config: AvatarConfig, hair: Rgb[]) {
  const behind = hairStyles[config.hair]?.behind;
  if (!behind || config.headwear === "hijab") return;
  const line = hatLines[config.headwear] ?? 0;
  const { texture } = hairStyles[config.hair];
  paint((x, y) => y > line && behind(x, y), hair, { tone: (x, y, side) => texture(x, y, side) - 0.9 });
}

function drawHair({ paint }: Canvas, config: AvatarConfig, skin: Rgb[], hair: Rgb[]) {
  const style = hairStyles[config.hair];
  if (!style) return;
  const line = hatLines[config.headwear] ?? 0;
  const below: Shape = (x, y) => y > line;
  if (style.cropped) {
    const stubble = hair.map((tone) => mix(tone, skin[2], 0.3));
    paint(within(below, without(mirrored(cap), face)), stubble, { tone: coily, edge: 0.4 });
    if (config.hair === "buzz") return;
  }
  const shape = style.opening ? without(style.shape, style.opening) : style.shape;
  paint(within(below, shape), hair, { tone: style.texture, edge: 1.1, shadow: style.flat || line ? 0 : 2 });
}

function drawGlasses({ paint, sprite, set }: Canvas, config: AvatarConfig) {
  if (config.glasses === "none") return;
  const metal: Rgb = [176, 138, 64];
  const styles: Record<string, { rows: string[]; frame: Rgb; lens?: Rgb; alpha?: number }> = {
    round: { rows: ["..fff...", ".f...f..", "f.....f.", "f.....f.", ".f...f..", "..fff..."], frame: ink },
    square: { rows: ["ffffffff", "f......f", "f......f", "f......f", ".ffffff."], frame: ink },
    thin: { rows: [".ffffff.", "f......f", "f......f", ".ffffff."], frame: metal },
    cat: { rows: ["......ff", "fffffff.", "f.....f.", "f....f..", ".ffff..."], frame: [128, 30, 48] },
    sun: { rows: ["ffffffff", "f......f", "f......f", "f......f", ".ffffff."], frame: ink, lens: [28, 28, 36], alpha: 0.92 },
    aviator: { rows: ["fffffff.", "f......f", "f......f", ".f....f.", "..ffff.."], frame: metal, lens: [70, 62, 44], alpha: 0.75 },
    blue: { rows: ["..fff...", ".f...f..", "f.....f.", "f.....f.", ".f...f..", "..fff..."], frame: ink, lens: [66, 132, 214], alpha: 0.55 },
  };
  const { rows, frame, lens, alpha } = styles[config.glasses];
  const top = 34;
  if (lens) {
    rows.forEach((row, y) => {
      const first = row.indexOf("f");
      const last = row.lastIndexOf("f");
      for (let x = first; x <= last; x++) {
        const glint = x - y === 2 && y > 0 ? mix(lens, [255, 255, 255], 0.45) : lens;
        set(middle + 1 + x, top + y, glint, alpha);
        set(middle - 2 - x, top + y, x + y === 5 ? mix(lens, [255, 255, 255], 0.45) : lens, alpha);
      }
    });
  }
  sprite(rows, middle + 1, top, { f: frame });
  sprite(rows, middle - 9, top, { f: frame }, true);
  // Bridge and arms.
  paint(any(polygon([[31, 35], [33, 35], [33, 36], [31, 36]]), mirrored([[8.6, 35], [12, 35], [12, 36], [8.6, 36]])), ramp(frame), { edge: 0, grain: 0, light: 0 });
}

function drawHeadwear(
  { paint, sprite }: Canvas,
  config: AvatarConfig,
  color: (part: AvatarPart) => Rgb,
  hair: Rgb[],
) {
  const kind = config.headwear;
  if (kind === "none") return;
  const base = color("headwearColor");
  const cloth = ramp(base);
  const contrast = luminance(base) > 0.55 ? ink : ([240, 236, 226] as Rgb);
  const dome = (top: number, bottom: number): Shape =>
    mirrored([[0, top], [6, top + 0.4], [10.4, top + 3.6], [12.8, top + 9], [13.2, bottom], [0, bottom]]);
  const soft: Tone = (x, y) => (noise(x / 4, y / 5) - 0.5) * 1.4;

  if (kind === "bucketHat") {
    paint(mirrored([[0, 12.4], [8.6, 12.8], [11, 15.4], [13.2, 26.4], [0, 27]]), cloth, {
      tone: (x, y) => soft(x, y, 0) + (Math.abs(Math.abs(x - middle) - 6 - (y - 13) * 0.16) < 0.5 ? -0.9 : 0),
    });
    paint(mirrored([[0, 24.6], [13, 24], [18.2, 31], [17.6, 33.6], [11, 32], [0, 31.2]]), cloth, {
      shadow: 3,
      tone: (x, y) => {
        const row = Math.floor(y - Math.abs(x - middle) * 0.08);
        return (row === 24 ? -1.6 : row % 2 ? 0.3 : -0.35) + 0.2;
      },
    });
    sprite(["wwwwww", "w.w.ww"], 29, 19, { w: contrast });
  }
  if (kind === "cap" || kind === "capBack") {
    paint(dome(13, kind === "cap" ? 28 : 27.4), cloth, {
      shadow: 2,
      tone: (x, y) => soft(x, y, 0) + (Math.abs(x - middle) < 0.6 ? -0.8 : Math.abs(Math.abs(x - middle) - 5 - (y - 13) * 0.2) < 0.5 ? -0.7 : 0),
    });
    paint(ellipse(middle, 13, 1.6, 1), cloth, { tone: () => -0.6 });
    if (kind === "cap") {
      sprite(logos.medium, 21, 19, { w: contrast });
      paint(mirrored([[0, 26], [9, 26.6], [14.4, 29.6], [14.8, 33], [12, 33.4], [7, 32], [0, 31.6]]), cloth, {
        shadow: 3,
        tone: (x, y) => (y < 28.6 ? 0.7 : -0.4),
      });
    } else {
      paint(mirrored([[0, 22.4], [3.4, 23.4], [4.6, 26], [0, 26]]), hair, { tone: swept });
      paint(mirrored([[0, 25.4], [13, 25.4], [13.2, 27.8], [0, 27.8]]), cloth, { tone: () => -0.5 });
    }
  }
  if (kind === "beanie") {
    paint(rough(dome(11, 26), 3, 1), cloth, { tone: (x) => (Math.floor(x) % 3 === 0 ? -1 : 0.2) });
    paint(mirrored([[0, 22.4], [13, 22.4], [13.6, 24], [13.4, 30], [0, 30.4]]), cloth, {
      shadow: 2,
      tone: (x) => (Math.floor(x) % 2 ? -0.7 : 0.7),
    });
    sprite(["wwwww", "wkwkw", "wwwww"], 34, 25, { w: [240, 236, 226], k: ink });
  }
  if (kind === "headband") {
    paint(mirrored([[0, 24], [12, 24.8], [13.8, 26], [13.8, 30.6], [12, 29.8], [0, 28.8]]), cloth, { shadow: 2 });
  }
  if (kind === "bandana") {
    const dots: Tone = (x, y) => (Math.floor(x) % 5 === 2 && Math.floor(y) % 4 === 1 ? 4 : soft(x, y, 0));
    paint(polygon([[43, 24], [49, 21], [50, 24.6], [46, 27], [49.4, 32], [46, 33.6], [43, 28]]), cloth, { tone: () => -0.4 });
    paint(any(dome(16, 25), mirrored([[0, 22], [12.6, 22], [12.8, 28.6], [6, 26.6], [0, 26]])), cloth, { shadow: 2, tone: dots });
  }
  if (kind === "chefHat") {
    const white = ramp([244, 242, 236]);
    paint(rough(mirrored([[0, 1.4], [7, 1], [13, 2.6], [16.4, 7], [15.6, 12.4], [12.6, 16], [12, 20], [0, 20]]), 4, 2), white, {
      tone: (x, y) => (Math.sin(x * 1.1) > 0.75 && y > 6 ? -1.1 : 0),
    });
    paint(mirrored([[0, 16.4], [12, 16.4], [12.6, 28.4], [0, 28.8]]), white, { shadow: 2 });
    paint(mirrored([[0, 25], [12.5, 25], [12.6, 28.4], [0, 28.8]]), cloth, { edge: 0.5 });
  }
  if (kind === "hijab") {
    const opening = mirrored([[0, 26], [5.6, 26.6], [8.8, 30], [9.8, 37], [9, 44], [6.4, 49.4], [0, 51.4]]);
    const wrap = mirrored([[0, 13], [7, 13.6], [12, 17.4], [14.6, 25], [15, 38], [13.6, 47], [15, 53], [20.4, 58.4], [18, 68], [9, 75], [0, 77]]);
    paint(without(wrap, opening), cloth, {
      shadow: 3,
      edge: 1.2,
      tone: (x, y) => {
        const value = soft(x, y, 0);
        if (y > 50) return value + Math.sin(y * 0.95 + (x - middle) * 0.42) * 1.2;
        return value + (Math.abs(Math.abs(x - middle) - 12 + Math.abs(y - 34) * 0.08) < 0.6 ? -0.9 : 0.2);
      },
    });
    paint(within(opening, without(mirrored([[0, 25], [12, 25], [12, 29], [0, 29]]), mirrored([[0, 27.8], [5, 28.2], [8, 31], [0, 31]]))), cloth, { tone: () => -1.4 });
  }
  if (kind === "turban") {
    paint(rough(mirrored([[0, 7.6], [8, 8.4], [14, 12.4], [16.6, 19.6], [15, 26.6], [12, 31.4], [7.6, 27], [0, 22.6]]), 5, 1.4), cloth, {
      shadow: 2,
      tone: (x, y) => {
        const h = Math.abs(x - middle);
        return Math.sin((y + h * 0.55 * (x < middle ? 1 : 0.8)) * 1.5) * 1.3;
      },
    });
  }
  if (kind === "santa") {
    const fur = ramp([242, 240, 234]);
    paint(polygon([[19, 27], [20, 18], [26, 10], [34, 7], [42, 10], [48, 18], [51, 30], [47, 31], [44.6, 24], [44, 28]]), cloth, { tone: (x, y) => soft(x, y, 0) * 1.4 });
    paint(rough(mirrored([[0, 22.6], [13, 23], [14.6, 26], [13.8, 30.4], [0, 29.8]]), 1.6, 1.6), fur, { shadow: 2, tone: coily });
    paint(rough(ellipse(49.4, 33, 3.6, 3.6), 1.6, 1.4), fur, { tone: coily });
  }
}

function drawEars({ paint, sprite, set }: Canvas, config: AvatarConfig) {
  const kind = config.ears;
  const dark = ramp([40, 40, 44]);
  if (kind === "headphones") {
    paint(without(ellipse(middle, 30, 15.6, 18.6), ellipse(middle, 31, 13.6, 16.8), (x, y) => y > 34), dark, { edge: 0.6 });
    paint(mirrored([[11, 32.4], [14.4, 31.6], [16.6, 34], [16.6, 42], [14.4, 44.4], [11, 43.6]]), dark, {
      tone: (x) => (Math.abs(x - middle) > 14 ? 1.2 : -0.4),
    });
  }
  if (config.headwear === "hijab") return;
  if (kind === "studs") {
    for (const x of [19, 44]) sprite(["gg", "gd"], x, 41, { g: gold[5], d: gold[2] });
  }
  if (kind === "hoops") {
    for (const x of [17, 43]) sprite([".gg.", "g..g", "g..g", "d..d", ".dd."], x, 41, { g: gold[4], d: gold[2] });
  }
  if (kind === "pearls") {
    for (const x of [19, 44]) {
      set(x, 41, gold[3]);
      sprite(["ww", "wd"], x, 42, { w: [246, 242, 234], d: [196, 186, 176] });
    }
  }
  if (kind === "earbuds") {
    for (const x of [20, 42]) sprite(["ww", "ww", "wd", "wd"], x, 38, { w: [248, 248, 250], d: [196, 198, 206] });
  }
}

/** Things held in the hand to the right in the picture. */
function drawHand({ paint, sprite, set }: Canvas, config: AvatarConfig, skin: Rgb[], brand: Rgb) {
  const kind = config.hand;
  if (kind === "none") return;
  const paper = ramp([236, 230, 216]);
  const steel = ramp([186, 190, 198]);
  const wood = ramp([146, 96, 52]);
  const label = luminance(brand) > 0.55 ? ink : ([244, 240, 232] as Rgb);
  let fingers = 112;
  if (kind === "bowl") {
    paint(ellipse(56, 104.4, 9.6, 3), paper, { edge: 0.6 });
    paint(within(ellipse(56, 103.6, 8.4, 2.6), (x, y) => y < 105), ramp([92, 140, 62]), { grain: 3 });
    for (const [x, y, c] of [[51, 102, 0], [54, 102, 1], [57, 103, 2], [60, 102, 0], [53, 104, 2], [59, 104, 1], [56, 101, 1], [62, 103, 3], [49, 103, 3]]) {
      sprite(["aa", "ab"], x, y, { a: ([[232, 132, 92], [206, 152, 84], [118, 52, 124], [214, 214, 90]] as Rgb[])[c], b: ([[190, 90, 60], [160, 106, 52], [80, 32, 90], [160, 164, 60]] as Rgb[])[c] });
    }
    paint(polygon([[46.6, 105.4], [65.4, 105.4], [62.6, 116.4], [49.4, 116.4]]), ramp(brand), { shadow: 1 });
    sprite(logos.small, 48, 108, { w: label });
    fingers = 113;
  }
  if (kind === "coffee") {
    paint(polygon([[50, 103], [59, 103], [57.6, 119], [51.4, 119]]), paper);
    paint(polygon([[50.3, 107], [58.7, 107], [58, 114.6], [51, 114.6]]), wood, { grain: 1 });
    paint(polygon([[49.4, 100.6], [59.6, 100.6], [59.6, 103.4], [49.4, 103.4]]), ramp([48, 40, 38]));
  }
  if (kind === "bag") {
    paint(any(polygon([[50, 112], [51.4, 112], [49.4, 123], [48, 123]]), polygon([[57, 112], [58.4, 112], [61, 123], [59.6, 123]])), wood, { edge: 0.4 });
    paint(polygon([[44.6, 122], [64.4, 122], [64.4, 147], [44.6, 147]]), ramp([200, 158, 104]), {
      tone: (x, y) => (Math.abs(x - 61) < 0.6 ? -1 : 0) + (y < 124 ? 0.6 : 0),
      shadow: 1,
    });
    sprite(logos.small, 46, 131, { w: ink });
  }
  if (kind === "spatula") {
    paint(polygon([[53.2, 106], [55.4, 106], [55.6, 124], [53.4, 124]]), ramp([44, 40, 40]));
    paint(polygon([[53.8, 124], [55.2, 124], [55.2, 131], [53.8, 131]]), steel, { edge: 0.4 });
    paint(polygon([[50.4, 131], [58.6, 131], [59.4, 145], [49.8, 145]]), steel, {
      tone: (x, y) => (y > 133.5 && y < 142 && Math.floor(x) % 3 === 0 ? -2.6 : 0.3),
    });
  }
  if (kind === "ladle") {
    paint(polygon([[53.8, 104], [55.4, 104], [55.4, 138], [53.8, 138]]), steel, { edge: 0.5 });
    paint(polygon([[48.6, 137], [60.6, 137], [59, 143], [55.6, 145.4], [53.2, 145.4], [50, 143]]), steel);
    paint(ellipse(54.6, 137.4, 5.4, 1.4), ramp([190, 92, 40]), { edge: 0.4 });
  }
  if (kind === "phone") {
    paint(polygon([[50.4, 102], [58.6, 102], [58.6, 118], [50.4, 118]]), ramp([30, 30, 34]));
    paint(polygon([[51.4, 103.4], [57.6, 103.4], [57.6, 116.6], [51.4, 116.6]]), ramp([112, 176, 226]), { edge: 0, light: 1.4 });
  }
  if (kind === "skateboard") {
    paint(polygon([[56, 98], [60, 94], [64, 98], [64.6, 150], [60.4, 155], [56, 150]]), ramp([196, 72, 48]), {
      tone: (x, y) => (Math.floor((x + y) / 5) % 3 === 0 ? 1.6 : 0),
    });
    for (const y of [104, 142]) {
      paint(polygon([[53.6, y], [57, y], [57, y + 5], [53.6, y + 5]]), paper);
      paint(polygon([[63.6, y], [67, y], [67, y + 5], [63.6, y + 5]]), paper);
    }
  }
  if (kind === "flowers") {
    paint(polygon([[49, 100], [61, 100], [56.4, 124], [53.4, 124]]), paper, { tone: (x) => (Math.floor(x) % 4 === 0 ? -0.8 : 0) });
    const petals: Rgb[] = [[226, 96, 120], [240, 190, 70], [236, 232, 240], [214, 78, 60]];
    [[50, 98], [55, 95], [60, 98], [53, 100], [58, 101]].forEach(([x, y], i) => {
      paint(ellipse(x, y, 3, 3), ramp(petals[i % 4]));
      set(x, y, [120, 70, 30]);
    });
    paint(any(ellipse(47.4, 101.6, 1.8, 1.4), ellipse(62.6, 101.6, 1.8, 1.4)), ramp([70, 130, 72]));
  }
  // Fingers close around it.
  const covering = ["coffee", "phone", "bowl"].includes(kind);
  sprite(
    covering ? ["hhhhd", "ddddd", "hhhhd", "ddddd", ".hhhd"] : ["hhhhhhd", "hdhdhdd", "hdhdhdd", ".d.d.d."],
    covering ? 48 : 51,
    fingers - (covering ? 2 : 0),
    { h: skin[3], d: skin[1] },
  );
}
