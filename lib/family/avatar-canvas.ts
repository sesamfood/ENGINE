// The drawing tools behind the avatar. A sprite is a full-size picture where the palette position
// says what a pixel is: something tinted, skin, a fixed color or a shadow. That way one picture
// works in every color.

export const width = 256;
export const height = 640;
/** The figure is symmetric around this column. The wall shadow falls to the right of it. */
export const middle = 118;

export const avatarViews = {
  full: { x: 0, y: 0, width, height },
  bust: { x: 44, y: 82, width: 164, height: 164 },
  head: { x: 46, y: 72, width: 160, height: 160 },
  face: { x: 81, y: 126, width: 90, height: 90 },
  top: { x: 14, y: 196, width: 224, height: 224 },
  ears: { x: 64, y: 118, width: 124, height: 124 },
  bottom: { x: 14, y: 400, width: 224, height: 224 },
  shoes: { x: 72, y: 526, width: 108, height: 108 },
  hand: { x: 12, y: 196, width: 228, height: 228 },
  arms: { x: 12, y: 222, width: 228, height: 228 },
};

export type AvatarView = keyof typeof avatarViews;
export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export const mix = (from: Rgb, to: Rgb, amount: number) =>
  from.map((value, i) => value + (to[i] - value) * amount) as Rgb;

export const luminance = ([r, g, b]: Rgb) => (r * 0.299 + g * 0.587 + b * 0.114) / 255;

export type Sprite = {
  pixels: Uint8Array;
  palette: Uint8Array;
  /** The first row with something in it, and the row after the last. */
  top: number;
  bottom: number;
};

/** Reads the unfiltered indexed PNG files in assets/avatar. */
export async function readSprite(file: Uint8Array<ArrayBuffer>): Promise<Sprite> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let palette = new Uint8Array(768);
  let data = new Uint8Array();
  for (let at = 8; at < file.length;) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
    if (type === "PLTE") palette = file.slice(at + 8, at + 8 + size);
    if (type === "IDAT") data = file.slice(at + 8, at + 8 + size);
    at += size + 12;
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const pixels = new Uint8Array(width * height);
  let top = height;
  let bottom = 0;
  for (let y = 0; y < height; y++) {
    const row = raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1));
    pixels.set(row, y * width);
    if (row.some((index) => index)) {
      top = Math.min(top, y);
      bottom = y + 1;
    }
  }
  return { pixels, palette, top, bottom };
}

// Palette positions: 0 empty, 1-40 the tint, 41-80 skin, 81-104 a second tint, 105-120 the tint
// from faint to solid, 121-136 shadow from faint to solid, and 137-255 colors that never change.
export const isSkin = (index: number) => index > 40 && index < 81;
const isSoft = (index: number) => index > 104 && index < 137;

export type Paint = { tint?: Rgb; second?: Rgb; skin?: Rgb; hair?: boolean };

const power = (color: Rgb, tone: number, powers: Rgb) =>
  color.map((value, i) => value * tone ** powers[i]) as Rgb;

/** A color in a brightness, where 1 is the color itself. */
function shadeCloth(color: Rgb, brightness: number): Rgb {
  const light = luminance(color);
  const tone = 1 + (brightness - 1) * (light > 0.75 ? 0.62 : 1);
  // Folds in dark clothes would otherwise disappear.
  const lift = (tone - 1) * 44 * Math.max(0, 1 - light * 3);
  if (tone < 1)
    // Shadows on white cloth are warm, not grey.
    return power(color, tone, light > 0.75 ? [0.82, 1, 1.26] : [0.94, 1, 1.04]).map(
      (value) => value + lift * 0.4,
    ) as Rgb;
  return color.map(
    (value, i) =>
      value * (1 + (tone - 1) * 0.6) +
      ([255, 236, 204][i] - value) * (tone - 1) * 0.27 +
      lift * [1.15, 1, 0.85][i],
  ) as Rgb;
}

function shadeSkin(color: Rgb, brightness: number): Rgb {
  // Shadows are warm on light skin and neutral on dark skin. Very pale skin has softer ones.
  const dark = Math.max(0, Math.min(1, (0.5 - luminance(color)) / 0.15));
  const pale = Math.max(0, luminance(color) - 0.8);
  const powers = mix([0.74, 1.06, 1.5], [1, 1, 1.05], dark);
  if (brightness < 1) return power(color, brightness ** (1 - pale * 4), powers);
  return power(color, brightness, powers);
}

/** The hair is drawn dark, which has much stronger highlights than light hair. */
export function shadeHair(color: Rgb, brightness: number): Rgb {
  const light = luminance(color);
  const tone = 1 + (brightness - 1) * (brightness > 1 ? 0.75 - light * 0.45 : 1 - light * 0.35);
  // Shadows in hair are warm, but not in grey hair.
  const warm = light > 0.4 ? Math.min(1, (Math.max(...color) - Math.min(...color)) / 30) : 1;
  if (tone < 1)
    return power(color, tone, [1 - 0.2 * warm, 1 + 0.05 * warm, 1 + (0.15 + light * 0.4) * warm]);
  // The highlights keep some of the color.
  const strongest = Math.max(1, ...color);
  const tinted = Math.min(1, (1 - Math.min(...color) / strongest) * (1.05 - light));
  return color.map((value) => {
    const highlight = 235 * (1 - tinted + (tinted * value) / strongest);
    return value * (1 + (tone - 1) * 0.75) + (highlight - value * 0.6) * (tone - 1) * 0.18;
  }) as Rgb;
}

/** Skin has finer steps than cloth, around its own color at 29. */
const skinTone = (step: number) => 1 + (step - 29) * 0.0275;

function colorTable(
  palette: Uint8Array,
  { tint = [150, 150, 150], second = [232, 224, 206], skin = [224, 165, 113], hair }: Paint,
) {
  const table = new Float32Array(256 * 4);
  const set = (index: number, color: ArrayLike<number>, alpha = 1) => {
    for (let c = 0; c < 3; c++) table[index * 4 + c] = Math.max(0, Math.min(255, color[c]));
    table[index * 4 + 3] = alpha;
  };
  const shadeTint = hair ? shadeHair : shadeCloth;
  for (let i = 0; i < 40; i++) {
    set(1 + i, shadeTint(tint, (i + 0.5) / 20));
    set(41 + i, shadeSkin(skin, skinTone(i)));
  }
  for (let i = 0; i < 24; i++) set(81 + i, shadeCloth(second, (i + 0.5) / 12));
  for (let i = 0; i < 16; i++) {
    set(105 + i, shadeTint(tint, hair ? 0.85 : 1), (i + 1) / 16);
    set(121 + i, [22, 16, 18], (i + 1) / 16);
  }
  for (let i = 137; i < 256; i++) set(i, palette.subarray(i * 3, i * 3 + 3));
  return table;
}

export type DrawOptions = Paint & {
  /** How much wider than drawn a row is. */
  stretch?: (y: number) => number;
  /** The column that follows the stretch when the sprite itself keeps its shape. */
  rigid?: number;
  /** How much lower than drawn a row is, or null for a row that is left out. */
  drop?: (y: number) => number | null;
  /** Whether the outline goes back on its blocks after the stretch. */
  settle?: boolean;
  /** Darkens what is already there around the sprite. */
  shadow?: number;
  /** Only draws where this says so. */
  where?: (x: number, y: number) => boolean;
  /** Only draws on bare skin. */
  onSkin?: boolean;
  /** Its skin is only light and shade on the skin that is already there. */
  relief?: boolean;
  /** Where bare skin, such as a hand, stays in front. */
  behindSkin?: (x: number, y: number) => boolean;
};

/** The column of the drawing that a stretched row shows in column x. */
export const drawnColumn = (x: number, scale: number) =>
  Math.floor((x + 0.5 - middle) / scale + middle);

/** The outlines are drawn in blocks of this size. */
const step = 3;
/** An edge moves sideways in smaller steps, so a slope is not a stair. */
const jog = 2;

/**
 * Stretching moves an outline off its blocks. This gives how far the left and right edge of each
 * row must move to be back on them. An edge stays on a block until it is clearly off.
 */
function edgeMoves({ pixels, top, bottom }: Sprite, stretch: (y: number) => number) {
  const edges = new Map<number, [left: number, right: number]>();
  for (let y = top; y < bottom; y++) {
    const row = pixels.subarray(y * width, (y + 1) * width);
    const drawn = (index: number) => index > 0 && !isSoft(index);
    if (!row.some(drawn)) continue;
    const scale = stretch(y);
    // As drawn, so it is on its blocks already.
    if (scale === 1) continue;
    const [left, right] = [row.findIndex(drawn), row.findLastIndex(drawn) + 1].map((column) =>
      Math.ceil((column - middle) * scale - 0.5),
    );
    edges.set(y, [left, right]);
  }
  const settle = (side: 0 | 1) => {
    const settled: number[] = [];
    for (let y = top - (top % step); y < bottom; y += step) {
      const edge = (edges.get(y) ?? edges.get(y + 1) ?? edges.get(y + 2))?.[side];
      const last = settled.at(-1);
      const off = edge === undefined || last === undefined ? Infinity : edge - last;
      if (edge === undefined) settled.push(last ?? 0);
      else if (last !== undefined && Math.abs(off) <= jog * 0.68) settled.push(last);
      // One block at a time, except where the drawing itself jumps.
      else if (last !== undefined && Math.abs(off) < jog * 1.9)
        settled.push(last + Math.sign(off) * jog);
      else settled.push(Math.round(edge / jog) * jog);
    }
    // A single block that sticks out looks like a knob.
    return settled.map((edge, i) =>
      Math.abs(edge - settled[i - 1]) === jog && settled[i - 1] === settled[i + 1]
        ? settled[i - 1]
        : edge,
    );
  };
  const [lefts, rights] = [settle(0), settle(1)];
  const moves = new Map<number, [left: number, from: number, right: number, to: number]>();
  for (const [y, [left, right]] of edges) {
    const block = Math.floor(y / step) - Math.floor(top / step);
    // A row that differs a lot from the rest of its block keeps its own edge.
    const [from, to] = [
      [left, lefts[block]],
      [right, rights[block]],
    ].map(([own, settled]) => (Math.abs(own - settled) < step * 2 ? settled : own));
    moves.set(y, [left - from, from + middle, right - to, to + middle]);
  }
  return moves;
}

const around = [1, -1, width, -width, width + 1, width - 1, 1 - width, -1 - width];

/** Averages over the closest pixels. The rows outside `from` and `to` repeat the outermost one. */
function blur(solid: Uint8Array, from: number, to: number) {
  const across = new Float32Array(solid.length);
  for (let at = from * width; at < to * width; at++) {
    across[at] = (solid[at - 1] + 2 * solid[at] + solid[at + 1]) / 4;
  }
  const result = new Float32Array(solid.length);
  for (let at = from * width; at < to * width; at++) {
    const above = at < (from + 1) * width ? at : at - width;
    const below = at >= (to - 1) * width ? at : at + width;
    result[at] = (across[above] + 2 * across[at] + across[below]) / 4;
  }
  return result;
}

/**
 * How much of an edge pixel is covered: less on a straight edge, and least on a corner, which
 * rounds it. `solid` is 1 where something is drawn.
 */
function edgeCover(solid: Uint8Array, at: number) {
  const beside = solid[at - 1] + solid[at + 1] + solid[at - width] + solid[at + width];
  if (beside === 4) {
    const corners =
      solid[at - width - 1] + solid[at - width + 1] + solid[at + width - 1] + solid[at + width + 1];
    return corners === 4 ? 1 : 0.9;
  }
  return [0.3, 0.3, 0.38, 0.68][beside];
}

export class Picture {
  pixels = new Uint8ClampedArray(width * height * 4);
  private skin = new Uint8Array(width * height);
  private hair = new Uint8Array(width * height);

  /** Only the rows between `from` and `to` are drawn. */
  constructor(
    private from: number,
    private to: number,
  ) {}

  private each(
    sprite: Sprite,
    { stretch, rigid, drop, settle }: DrawOptions,
    dy: number,
    put: (x: number, y: number, index: number) => void,
  ) {
    const moves = settle && stretch ? edgeMoves(sprite, stretch) : undefined;
    for (let y = sprite.top; y < sprite.bottom; y++) {
      const lower = drop ? drop(y) : 0;
      const row = y + dy + (lower ?? 0);
      if (lower === null || row < this.from || row >= this.to) continue;
      const scale = stretch?.(y) ?? 1;
      const [left, from, right, to] = moves?.get(y) ?? [0, 0, 0, width];
      for (let x = from; x < to; x++) {
        // Only the outermost columns move with the edge.
        const moved = x + (x < from + 8 ? left : x >= to - 8 ? right : 0);
        const source = rigid
          ? x - Math.round((rigid - middle) * (scale - 1))
          : drawnColumn(moved, scale);
        const index = source < 0 || source >= width ? 0 : sprite.pixels[y * width + source];
        if (index) put(x, row, index);
      }
    }
  }

  draw(sprite: Sprite, options: DrawOptions = {}) {
    const { pixels, skin } = this;
    const { shadow, onSkin, behindSkin } = options;
    const bare = behindSkin && skin.slice();
    const where = bare
      ? (x: number, y: number) => !(bare[y * width + x] && behindSkin(x, y))
      : options.where;
    if (shadow) {
      const shaded = new Uint8Array(width * height);
      for (const [dx, dy] of [
        [2, 4],
        [-2, 2],
      ]) {
        this.each(sprite, options, dy, (x, y, index) => {
          const at = y * width + x + dx;
          if (isSoft(index) || x + dx < 0 || x + dx >= width) return;
          if (where && !where(x, y - dy)) return;
          // Skin on skin is one arm or one hand, without an edge between.
          if (!skin[at] || !isSkin(index)) shaded[at] = 1;
        });
      }
      const soft = blur(shaded, this.from, this.to);
      for (let at = this.from * width; at < this.to * width; at++) {
        if (!soft[at]) continue;
        // Weaker and warmer on light cloth, where a grey line would look drawn.
        const light = pixels[at * 4 + 1] / 255;
        for (let c = 0; c < 3; c++)
          pixels[at * 4 + c] *= 1 - shadow * soft[at] * (1 - light * (0.65 - c * 0.2));
      }
    }
    const table = colorTable(sprite.palette, options);
    // What lies on top of something else has a soft edge against it.
    const solid = shadow ? new Uint8Array(width * height) : null;
    if (solid) {
      this.each(sprite, options, 0, (x, y, index) => {
        if (!isSoft(index) && (!where || where(x, y))) solid[y * width + x] = 1;
      });
      this.extend(solid);
    }
    this.each(sprite, options, 0, (x, y, index) => {
      const at = y * width + x;
      if ((onSkin && !skin[at]) || (where && !where(x, y))) return;
      const soft = isSoft(index);
      if (soft && !pixels[at * 4 + 3]) return;
      if (options.relief && isSkin(index)) {
        for (let c = 0; c < 3; c++) pixels[at * 4 + c] *= table[index * 4 + c] / table[70 * 4 + c];
        return;
      }
      const alpha =
        solid && !soft && pixels[at * 4 + 3] ? edgeCover(solid, at) : table[index * 4 + 3];
      for (let c = 0; c < 3; c++) {
        pixels[at * 4 + c] = pixels[at * 4 + c] * (1 - alpha) + table[index * 4 + c] * alpha;
      }
      pixels[at * 4 + 3] = 255;
      if (soft) return;
      skin[at] = isSkin(index) ? 1 : 0;
      this.hair[at] = options.hair ? 1 : 0;
    });
  }

  /** Repeats the first and last row, so that the edge of the view is not an edge of the figure. */
  private extend(solid: Uint8Array) {
    const { from, to } = this;
    if (from > 0) solid.copyWithin((from - 1) * width, from * width, (from + 1) * width);
    if (to < height) solid.copyWithin(to * width, (to - 1) * width, to * width);
  }

  /** Rounds the figure off against the wall, and shades the blocks along its edge. */
  softenOutline() {
    const { pixels, from, to } = this;
    const solid = new Uint8Array(width * height);
    for (let at = from * width; at < to * width; at++) solid[at] = pixels[at * 4 + 3] ? 1 : 0;
    this.extend(solid);
    // How far a pixel is from the wall, up to the size of a block.
    const reach = 4;
    const depth = new Uint8Array(width * height).fill(reach);
    for (let at = from * width; at < to * width; at++) {
      if (!solid[at]) depth[at] = 0;
      else
        depth[at] = Math.min(reach, depth[at - 1] + 1, at >= width ? depth[at - width] + 1 : reach);
    }
    for (let at = to * width - 1; at >= from * width; at--) {
      depth[at] = Math.min(depth[at], depth[at + 1] + 1, depth[at + width] + 1);
    }
    const colors = pixels.slice();
    const near = blur(solid, from, to);
    for (let at = from * width; at < to * width; at++) {
      if (!near[at] || depth[at] === reach) continue;
      // Just outside the figure the closest color continues.
      const source = solid[at] ? at : around.map((by) => at + by).find((next) => solid[next]);
      if (source === undefined) continue;
      // The blocks are not equally dark. Along hair only some of them are, or it looks like a line.
      const [column, row] = [Math.floor((at % width) / 4), Math.floor(at / width / 6)];
      const uneven = ((column * 7 + row * 13) % 5) / 5;
      const [r, g, b] = colors.subarray(source * 4, source * 4 + 3);
      // Hair and skin have a darker edge than cloth.
      const warm = Math.max(0, r - b) / 255;
      // Light falls on a bare scalp from above.
      const lit = !solid[at - reach * width];
      const varied = this.skin[source]
        ? lit
          ? 0.1
          : // The edge of a face is softer than the edge of a hand.
            row < 36
            ? 0.15 + uneven * 0.5
            : 0.15 + uneven * 0.4
        : this.hair[source]
          ? Math.max(0.1, uneven * 3 - 1.4)
          : // Light cloth has a tan edge, close to its own color.
            (0.6 + uneven * 0.8) * (1 - 0.5 * Math.min(1, Math.max(0, (g - 140) / 80)));
      const dark = (0.16 + warm * 0.3) * (depth[at] === reach - 1 ? 0.6 : 1) * varied;
      pixels[at * 4] = r * (1 - dark * 0.7);
      pixels[at * 4 + 1] = g * (1 - dark);
      pixels[at * 4 + 2] = b * (1 - dark * 1.25);
      pixels[at * 4 + 3] = 255 * Math.max(0, Math.min(1, (near[at] - 0.5) * 1.5 + 0.5));
    }
  }

  /** Removes what is drawn so far where `where` says so. */
  erase(where: (x: number, y: number) => boolean) {
    for (let y = this.from; y < this.to; y++) {
      for (let x = 0; x < width; x++) {
        if (where(x, y)) this.pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 4);
      }
    }
  }

  /** Colors small holes between two rows. Without strands they get the color just above them. */
  fillGaps(from: number, to: number, largest: number, strands?: Rgb[]) {
    const { pixels } = this;
    const [first, last] = [Math.max(this.from, from), Math.min(this.to, to)];
    const seen = new Uint8Array(width * height);
    for (let start = first * width; start < last * width; start++) {
      if (seen[start] || pixels[start * 4 + 3]) continue;
      seen[start] = 1;
      const hole = [start];
      let open = false;
      for (const at of hole) {
        const [x, y] = [at % width, Math.floor(at / width)];
        if (x === 0 || x === width - 1 || y === first || y === last - 1) {
          open = true;
          continue;
        }
        for (const next of [at - 1, at + 1, at - width, at + width]) {
          if (seen[next] || pixels[next * 4 + 3]) continue;
          seen[next] = 1;
          hole.push(next);
        }
      }
      if (open || hole.length > largest) continue;
      // The wall shows through a small loop at the edge of the hair.
      const wall = (away: number) =>
        !pixels[(start - away) * 4 + 3] || !pixels[(start + away) * 4 + 3];
      const outer = Math.abs((start % width) - middle) > 34;
      if (strands && outer && hole.length <= 21 && [5, 6, 7].some(wall)) continue;
      const above = (start - width) * 4;
      const fill = pixels.slice(above, above + 4);
      for (const at of hole) {
        const strand = Math.floor((at % width) / step) * 2 + Math.floor(at / width / 12);
        pixels.set(strands ? [...strands[strand % strands.length], 255] : fill, at * 4);
      }
    }
  }

  /** Moves everything to the right, as the drawings are to the left of the middle. */
  center() {
    this.pixels.copyWithin((width / 2 - middle - 2) * 4, 0);
  }

  /**
   * The soft shadow on the wall behind the figure. It is made of whole blocks and has no holes, so
   * that thin things, such as earrings and loose hairs, have no shadow of their own.
   */
  wallShadow() {
    const { pixels } = this;
    const block = 4;
    const [right, down] = [6, 1];
    const columns = width / block;
    const solid = Array.from({ length: height / block }, (_, row) =>
      Array.from({ length: columns }, (_, column) => {
        let count = 0;
        for (let y = row * block; y < (row + 1) * block; y++) {
          for (let x = column * block; x < (column + 1) * block; x++) {
            if (y >= this.from && y < this.to && pixels[(y * width + x) * 4 + 3] > 127) count++;
          }
        }
        return count > 8;
      }),
    );
    // A gap between the hair and the neck is too narrow to let light through.
    for (const cells of solid) {
      for (let column = 1; column < columns; column++) {
        if (cells[column] || !cells[column - 1]) continue;
        const next = cells.indexOf(true, column);
        if (next > 0 && next - column < 6) cells.fill(true, column, next);
      }
    }
    // A loose lock or the tip of a party hat is too thin to have a shadow.
    const [first, last] = [Math.ceil(this.from / block), Math.floor(this.to / block) - 1];
    const near = (row: number, column: number, cells: boolean[][]) =>
      [row - 1, row, row + 1].flatMap((other) =>
        cells[Math.max(first, Math.min(last, other))].slice(Math.max(0, column - 1), column + 2),
      );
    const thick = solid.map((cells, row) =>
      cells.map((_, column) => near(row, column, solid).every(Boolean)),
    );
    const casts = solid.map((cells, row) =>
      cells.map((_, column) => near(row, column, thick).some(Boolean)),
    );
    const shade = new Uint8Array(width * height);
    for (let y = this.from; y < this.to; y++) {
      const cells = casts[Math.floor(y / block) - down];
      for (let x = right * block; x < width; x++) {
        if (cells?.[Math.floor(x / block) - right]) shade[y * width + x] = 1;
      }
    }
    const soft = blur(shade, this.from, this.to);
    for (let at = this.from * width; at < this.to * width; at++) {
      const cover = pixels[at * 4 + 3] / 255;
      if (!soft[at] || cover === 1) continue;
      const total = cover + (1 - cover) * soft[at] * 0.067;
      for (let c = 0; c < 3; c++) pixels[at * 4 + c] *= cover / total;
      pixels[at * 4 + 3] = total * 255;
    }
  }
}
