// What the avatar holds, and the arms that hold it. The food, drinks and packaging are drawn
// after the product pictures in ENGINE, so their colors are fixed.
import type { AvatarConfig } from "./avatar";
import {
  any,
  ellipse,
  gold,
  hash,
  ink,
  limb,
  logos,
  middle,
  mix,
  noise,
  polygon,
  ramp,
  width,
  within,
  without,
  type Canvas,
  type Point,
  type Rgb,
  type Shape,
  type Tone,
} from "./avatar-canvas";

const white: Rgb = [246, 245, 240];
const cream: Rgb = [240, 214, 168];
const sesamBlue: Rgb = [11, 91, 224];
const cupBlue: Rgb = [37, 72, 164];
const pink: Rgb = [214, 32, 122];
const edamame: Rgb = [136, 194, 62];
const leaf: Rgb = [52, 120, 44];
const cucumber: Rgb = [92, 150, 66];
const yellow: Rgb = [246, 186, 28];
const seeds: Rgb = [150, 16, 40];
const almond: Rgb = [170, 88, 36];
const chicken: Rgb = [226, 160, 88];

/** A topping: where it lies in the bowl, its size and color. */
type Topping = [x: number, y: number, rx: number, ry: number, color: Rgb];

const bowls: Record<string, { toppings: Topping[]; dots: Rgb[]; lime?: Point }> = {
  salmonBowl: {
    toppings: [
      [32, 90, 14, 8, [112, 160, 64]],
      [26, 88, 9, 4, leaf],
      [36, 86, 4, 3, [240, 128, 116]],
      [41, 89, 5, 4, cucumber],
      [21, 92, 6, 4, [226, 120, 62]],
      [43, 93, 5, 3, yellow],
      [33, 95, 8, 3, edamame],
      [31, 90, 4.4, 2.8, pink],
    ],
    dots: [cream, ink, almond, leaf],
  },
  chickenBowl: {
    toppings: [
      [31, 87, 11, 4, chicken],
      [42, 91, 5, 5, cucumber],
      [22, 92, 6, 4, edamame],
      [34, 95, 6, 2.4, yellow],
      [32, 90.6, 5, 3.2, pink],
    ],
    dots: [seeds, ink, cream, almond],
  },
  greenBowl: {
    toppings: [
      [33, 87, 9, 4, [204, 160, 104]],
      [42, 91, 5, 5, cucumber],
      [22, 91, 6, 4, edamame],
      [33, 95, 9, 2.8, [172, 200, 116]],
      [31, 89, 5, 3, pink],
    ],
    dots: [seeds, almond, ink, cream],
  },
  pulledBowl: {
    toppings: [
      [24, 88, 8, 4, leaf],
      [40, 88, 7, 4.6, [238, 134, 34]],
      [22, 93, 5, 3, yellow],
      [34, 94, 9, 3.4, [190, 116, 60]],
      [32, 89.6, 4.4, 2.6, pink],
    ],
    dots: [seeds, [180, 208, 96], almond, ink],
  },
  gyozaBowl: {
    toppings: [
      [32, 90, 14, 8, [236, 224, 204]],
      [24, 92.6, 5, 2.8, [232, 180, 112]],
      [32, 94, 5, 2.8, [238, 190, 124]],
      [40, 92.6, 5, 2.8, [226, 170, 100]],
      [32, 90.6, 5, 2.4, [240, 194, 130]],
    ],
    dots: [[120, 42, 22], cream, leaf],
    lime: [36, 85],
  },
  bowl: {
    toppings: [
      [32, 90, 14, 8, [112, 160, 64]],
      [27, 86, 6, 3.4, [58, 150, 40]],
      [36, 86, 4.4, 3, [246, 140, 134]],
      [43, 90, 4.6, 4, edamame],
      [22, 91, 6, 3.4, [110, 36, 112]],
      [23, 95, 5, 2.6, cucumber],
      [36, 94, 7, 3, [236, 182, 116]],
    ],
    dots: [almond, cream, ink, [110, 40, 20]],
    lime: [18, 86],
  },
};

const bread: Rgb = [206, 134, 56];
/** The rows between the two pieces of bread, from the top. */
const sandwiches: Record<string, Rgb[][]> = {
  chickenSandwich: [
    [yellow, [250, 176, 60]],
    [chicken, pink, chicken, cream],
    [chicken, [196, 126, 62], cream],
  ],
  porkSandwich: [
    [[174, 204, 100], [174, 204, 100], yellow],
    [pink, yellow, [150, 74, 40], [150, 74, 40]],
    [[150, 74, 40], [174, 204, 100], [186, 100, 54]],
  ],
  truffleSandwich: [
    [white, [150, 56, 36], white],
    [[150, 56, 36], [206, 84, 40], leaf],
    [leaf, [150, 56, 36], [88, 156, 52]],
  ],
  groundedSandwich: [
    [pink, [232, 150, 52], pink],
    [[226, 140, 44], pink, leaf, leaf],
    [leaf, [88, 156, 52], leaf],
  ],
};

/** Cold drinks in the clear cup, from the top of the cup to the bottom. */
const coldDrinks: Record<string, { liquid: Rgb[]; ice?: boolean }> = {
  icedLatte: { liquid: [[150, 82, 36], [186, 122, 70], [226, 190, 146], [236, 208, 170]], ice: true },
  breeze: { liquid: [[214, 42, 92]] },
  cuera: { liquid: [[242, 140, 20]], ice: true },
  detox: { liquid: [[250, 194, 16]], ice: true },
  greenPlus: { liquid: [[46, 128, 30]] },
  peakHour: { liquid: [[206, 128, 92]] },
  redPixel: { liquid: [[156, 12, 62]], ice: true },
  wellness: { liquid: [[140, 190, 40]] },
  cooler: { liquid: [[20, 152, 244]], ice: true },
};

type Pose = "both" | "raise" | "hang";

/** How the arms carry the thing. The arm to the right in the picture is the one in use. */
export function poseOf({ hand }: AvatarConfig): Pose | null {
  if (hand === "none") return null;
  if (hand in bowls || hand in sandwiches || ["coffeeBag", "twoCoffees", "laptop", "slimLaptop"].includes(hand)) return "both";
  return hand === "bag" || hand === "skateboard" ? "hang" : "raise";
}

/** The SESAM figure from the to go bag. */
const mascot = {
  rows: [
    "..kkkk..",
    ".kgggdk.",
    ".kgkkdk.",
    "kggggddk",
    "kkkkkkkk",
    ".skssks.",
    "..srrs..",
    ".kgggdk.",
    "kggggddk",
    "kgkkkgdk",
    "sgggddds",
    ".kggddk.",
    ".kgkkdk.",
    ".kgkkdk.",
    ".kkkkkk.",
  ],
  colors: {
    k: [26, 27, 34],
    g: [84, 86, 98],
    d: [62, 64, 76],
    s: [236, 196, 152],
    r: [214, 70, 70],
  } satisfies Record<string, Rgb>,
};

/** The figure's head as a sticker. */
const mascotHead = {
  rows: [".wwwwww.", "wwkkkkww", "wkggggkw", "wkkkkkkw", "wwssssww", ".wksskw.", ".wwrrww."],
  colors: { ...mascot.colors, w: white },
};

/** Draws the bent forearms, what is on the wrists, and the thing with the fingers around it. */
export function drawHands(
  canvas: Canvas,
  config: AvatarConfig,
  skin: Rgb[],
  /** The color of a sleeve that reaches the wrist. */
  sleeve: Rgb[] | null,
  stretch: (y: number) => number,
) {
  const { paint, set } = canvas;
  const pose = poseOf(config);
  const onWrist = (side: 1 | -1) => (side === -1 ? config.wrist : config.otherWrist);
  // Side is -1 for the arm to the left in the picture.
  const arm = (side: 1 | -1) => {
    const size = stretch(88);
    // What is in a raised hand covers the end of the arm, so the wrist sits further down.
    const cuffAt = (sleeve ? 0.76 : 0.6) - (pose === "raise" ? 0.18 : 0);
    const elbow: Point = [middle + side * 20.6 * size, 88.6];
    const palm: Point =
      pose === "raise" ? [64.4, 80] : [middle + side * palmAt(config.hand), config.hand in bowls ? 101.5 : 99];
    const direction: Point = [palm[0] - elbow[0], palm[1] - elbow[1]];
    const along = (t: number): Point => [elbow[0] + direction[0] * t, elbow[1] + direction[1] * t];
    const progress = (x: number, y: number) =>
      ((x - elbow[0]) * direction[0] + (y - elbow[1]) * direction[1]) / Math.hypot(...direction) ** 2;
    // The forearm grows out of the upper arm, which is already drawn down to the elbow. It starts
    // with the same light: the arm to the right is in the shade.
    const upper: Shape = (x, y) => {
      const h = ((x - middle) * side) / stretch(y);
      return y > 76 && y < 89 && (sleeve ? h > 16.8 && h < 27 : h > 15.4 && h < 25.8);
    };
    const shade: Tone = (x, y) => (side === 1 ? -1.1 : 0.3) * (1 - Math.max(0, Math.min(1, progress(x, y))));
    const lower = (from: number, to: number): Shape =>
      without(limb(elbow, from * size, palm, to), (x, y) => y < 86 && upper(x, y));
    paint(lower(5, 3.4), skin, { shadow: 1, light: 0, tone: shade, joins: upper });
    drawForearmTattoo(canvas, config, side, lower(4.6, 3), skin, along(0.5));
    if (sleeve) {
      paint(within(lower(5.8, 4.4), (x, y) => progress(x, y) < cuffAt - 0.04), sleeve, {
        shadow: 1,
        light: 0,
        joins: upper,
        tone: (x, y) => shade(x, y, 0) + (noise(x / 3, y / 3) - 0.5) * 1.2 - (Math.abs(progress(x, y) - cuffAt + 0.2) < 0.05 ? 0.8 : 0),
      });
    }
    const cuff = along(cuffAt);
    const length = Math.hypot(...direction);
    drawWrist(canvas, onWrist(side), cuff, (x, y) => ((x - cuff[0]) * direction[0] + (y - cuff[1]) * direction[1]) / length, pose === "raise" ? 4 : 5);
  };
  const hanging = (side: 1 | -1) => {
    const row = sleeve ? 108.5 : 102.5;
    drawWrist(canvas, onWrist(side), [middle + side * 20.6 * stretch(row), row], (_, y) => y - row, 4.4 * stretch(row));
  };

  if (pose === "both") arm(-1);
  else hanging(-1);
  if (pose === "both" || pose === "raise") arm(1);
  else hanging(1);

  const kind = config.hand;
  if (pose === "hang") behindHand(canvas, 1, stretch, () => drawThing(canvas, kind));
  else drawThing(canvas, kind);

  // Four fingers, one above the other, with the light on top of each.
  const finger = (left: number, top: number, side: 1 | -1, length: number) => {
    for (let i = 0; i < 4; i++) {
      const reach = length - (i === 0 || i === 3 ? 1 : 0);
      for (let x = 0; x < reach; x++) {
        const at = side === 1 ? left - x : left + x;
        const tip = x === reach - 1;
        set(at, top + i * 2, tip ? skin[3] : skin[i === 0 ? 5 : 4]);
        set(at, top + i * 2 + 1, tip ? skin[1] : skin[2]);
      }
    }
  };
  if (pose === "both") {
    const h = palmAt(kind);
    const top = kind in bowls ? 99 : 96;
    finger(Math.round(middle - h - 2), top, -1, 5);
    finger(Math.round(middle + h + 1), top, 1, 5);
  }
  if (pose === "raise") finger(67, 76, 1, 6);
}

/** Draws something held in a hanging hand, which is already drawn, and keeps the hand in front. */
export function behindHand({ pixels }: Canvas, side: 1 | -1, stretch: (y: number) => number, draw: () => void) {
  const before = pixels.slice();
  draw();
  const hand = polygon([[16.4, 96], [27.4, 96], [27.4, 108], [24.8, 109], [24.4, 113.6], [22.4, 117.8], [19, 118.8], [17.2, 115.6], [16.4, 108]]);
  for (let y = 96; y < 120; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (before[i + 3] && hand(((x + 0.5 - middle) * side) / stretch(y + 0.5), y + 0.5)) {
        pixels.set(before.subarray(i, i + 4), i);
      }
    }
  }
}

function drawThing(canvas: Canvas, kind: string) {
  if (kind in bowls) drawBowl(canvas, kind);
  else if (kind in sandwiches) drawSandwich(canvas, kind);
  else if (kind in coldDrinks) drawColdDrink(canvas, kind);
  else if (kind === "coffee" || kind === "tea") drawPaperCup(canvas, 59, 62, kind);
  else if (kind === "twoCoffees") {
    drawPaperCup(canvas, 24.5, 83, "lid");
    drawPaperCup(canvas, 39.5, 83, "lid");
    canvas.paint(polygon([[15, 98], [49, 98], [47, 107], [43, 108], [36, 106], [28, 106], [21, 108], [17, 107]]), ramp([176, 176, 174]), {
      tone: (x, y) => (y < 99.4 ? 1 : 0) + (Math.abs(x - middle) < 1 ? -1 : 0),
      shadow: 1,
    });
  } else if (kind === "kombucha") drawKombucha(canvas);
  else if (kind === "coffeeBag") drawCoffeeBag(canvas);
  else if (kind === "phone") drawPhone(canvas);
  else if (kind === "bag") drawToGoBag(canvas);
  else if (kind === "skateboard") drawSkateboard(canvas);
  else if (kind === "laptop") drawLaptop(canvas);
  else if (kind === "slimLaptop") drawSlimLaptop(canvas);
}

/** How far from the middle the palms are when both hands hold something. */
function palmAt(kind: string) {
  if (kind === "coffeeBag") return 11;
  return kind in bowls ? 14 : 15;
}

function drawForearmTattoo(
  { set }: Canvas,
  { tattoo }: AvatarConfig,
  side: 1 | -1,
  forearm: Shape,
  skin: Rgb[],
  [cx, cy]: Point,
) {
  if (tattoo === "none" || tattoo === "neck" || (tattoo === "sleeve" && side === 1)) return;
  const mark = mix(skin[1], [22, 26, 34], 0.72);
  for (let y = 66; y < 108; y++) {
    for (let x = 0; x < 72; x++) {
      if (!forearm(x + 0.5, y + 0.5)) continue;
      const away = Math.abs(x + 0.5 - cx);
      const inked =
        tattoo === "bands"
          ? away < 1 || (away > 2 && away < 3)
          : tattoo === "small"
            ? away + Math.abs(y + 0.5 - cy) < 2.6 && (x + y) % 2 === 0
            : noise(x / 2.1, y / 2.4 + (side === 1 ? 7 : 0)) > 0.53;
      if (inked) set(x, y, mark, 0.8);
    }
  }
}

/** Along is the distance up or down the arm from the middle of the wrist. */
function drawWrist(
  { paint, sprite, set }: Canvas,
  wrist: string,
  [cx, cy]: Point,
  along: (x: number, y: number) => number,
  half: number,
) {
  if (wrist === "none") return;
  const silver = ramp([196, 200, 208]);
  const band =
    (from: number, to: number): Shape =>
    (x, y) => {
      const a = along(x, y);
      return a >= from && a < to && Math.hypot(x - cx, y - cy) ** 2 - a * a <= half * half;
    };
  const left = Math.round(cx - 2.5);
  const top = Math.round(cy - 2.5);
  if (wrist === "watch") {
    paint(band(-1.5, 1.5), ramp([34, 32, 34]), { edge: 0.6 });
    sprite([".ggg.", "gwwwg", "gwkkg", "gwwwg", ".ggg."], left, top, { g: gold[3], w: [240, 240, 234], k: ink });
  }
  if (wrist === "smartwatch") {
    paint(band(-1.5, 1.5), ramp([40, 42, 48]), { edge: 0.6 });
    sprite(["kkkkk", "kbbwk", "kbwbk", "kgggk", "kkkkk"], left, top, {
      k: [22, 22, 26],
      b: [40, 70, 130],
      w: white,
      g: [96, 210, 120],
    });
  }
  if (wrist === "gold") paint(band(-1, 1), gold, { edge: 0.4, grain: 2 });
  if (wrist === "silver") paint(band(-1, 1), silver, { edge: 0.4, grain: 2 });
  if (wrist === "bangles") {
    for (const from of [-3, -1, 1]) paint(band(from, from + 1), from === -1 ? silver : gold, { edge: 0, grain: 1.5 });
  }
  if (wrist === "beads" || wrist === "festival") {
    const beads: Rgb[] = [[196, 66, 52], [60, 122, 128]];
    const woven: Rgb[] = [[236, 92, 60], [250, 200, 60], [60, 170, 120], [70, 110, 220]];
    const covered = wrist === "beads" ? band(-1, 1) : band(-2, 2);
    for (let y = top - 4; y < top + 9; y++) {
      for (let x = left - 5; x < left + 10; x++) {
        if (!covered(x + 0.5, y + 0.5)) continue;
        const colors = wrist === "beads" ? beads : woven;
        set(x, y, colors[(wrist === "beads" ? x + y : y + (x >> 1)) % colors.length]);
      }
    }
  }
  if (wrist === "sweatband") {
    paint(band(-2.5, 2.5), ramp([232, 228, 220]), { tone: (x) => (Math.floor(x) % 2 ? -0.5 : 0.2) });
  }
}

function drawBowl({ paint, sprite, set }: Canvas, kind: string) {
  const { toppings, dots, lime } = bowls[kind];
  const side = any(polygon([[17.4, 92], [46.6, 92], [43.8, 106], [20.2, 106]]), ellipse(middle, 105.6, 11.8, 2.6));
  paint(side, ramp(sesamBlue, [6, 22, 84], [120, 190, 255]), { shadow: 2, edge: 0.8 });
  paint(ellipse(middle, 92, 15.4, 5), ramp(white), { edge: 0.7 });
  const food = any(ellipse(middle, 91.8, 13.8, 3.9), ellipse(middle, 89.4, 12, 5.6));
  for (const [x, y, rx, ry, color] of toppings) {
    paint(within(food, ellipse(x, y, rx, ry)), ramp(color), {
      grain: 0.8,
      edge: 0.5,
      tone: (px, py) => (noise(px / 1.6 + x, py / 1.4) - 0.5) * 3.4,
    });
  }
  // Seeds, nuts and dressing over it all.
  for (let y = 84; y < 96; y++) {
    for (let x = 18; x < 46; x++) {
      if (food(x + 0.5, y + 0.5) && hash(x * 1.7, y * 2.3) > 0.86) {
        set(x, y, dots[Math.floor(hash(x + 5, y + 3) * dots.length)]);
      }
    }
  }
  if (lime) {
    sprite([".gggg..", "gyyyyg.", "gyylyyg", ".gyyyg.", "..ggg.."], lime[0], lime[1], {
      g: [122, 172, 44],
      y: [214, 226, 110],
      l: white,
    });
  }
  sprite(logos.small, 24, 99, { w: white });
}

function drawSandwich({ paint, sprite, set }: Canvas, kind: string) {
  const crumb = ramp([232, 190, 118]);
  paint(polygon([[17.4, 96], [46.6, 96], [46, 102], [18, 102]]), crumb, { grain: 1.6, shadow: 1 });
  const crust: Tone = (x, y) => (noise(x / 2.4, y / 1.8) - 0.5) * 3.4 + (y > 89.6 ? 1.4 : 0);
  paint(polygon([[18, 85.4], [22, 83.6], [31, 84.4], [42, 83.4], [46.6, 85.6], [47.4, 91.4], [16.8, 91.4]]), ramp(bread), {
    tone: crust,
    grain: 1.2,
    shadow: 1,
  });
  sandwiches[kind].forEach((colors, row) => {
    for (let x = 16; x < 48; x++) {
      const ends = row === 1 ? 0 : 1;
      if (x < 16 + ends || x >= 48 - ends) continue;
      const color = colors[Math.floor(noise(x / 1.7 + row * 9, row * 3.1) * colors.length * 0.999)];
      for (const y of row === 2 ? [95] : [91 + row * 2, 92 + row * 2]) {
        set(x, y, mix(color, ink, hash(x, y) * 0.28 + (row === 2 ? 0.1 : 0)));
      }
    }
  });
  // The lower half is wrapped in white paper with SESAM. printed all over.
  paint(polygon([[16, 97.6], [24, 99], [32, 97.8], [40, 99], [48, 97.6], [46.4, 108], [17.6, 108]]), ramp(white), { shadow: 1 });
  sprite(
    [
      "...kk....kk....kk....kk",
      ".kk....kk....kk....kk..",
      ".......................",
      "kk....kk....kk....kk...",
    ],
    21,
    101,
    { k: ink },
  );
}

/** The clear cup is wider at the top, with ribs under the rim and at the bottom. */
function drawColdDrink({ paint, sprite, set }: Canvas, kind: string) {
  const { liquid, ice } = coldDrinks[kind];
  const cup = polygon([[52.6, 61], [66.4, 61], [64, 83], [55, 83]]);
  liquid.forEach((color, i) => {
    const from = 61 + i * 5;
    paint(
      within(cup, (x, y) => y >= from + (i ? (noise(x / 2, i) - 0.5) * 4 : 0)),
      ramp(color, mix(color, [40, 10, 30], 0.8), [255, 255, 255]),
      {
        shadow: i ? 0 : 1,
        edge: i ? 0.4 : 1,
        tone: (x, y) => (y > 64 && y < 65 ? 1.6 : y > 67 && y < 68 ? 1.2 : y > 80 && y < 81 ? 1.4 : 0) + (x > 55.4 && x < 57 && y > 68 && y < 80 ? 1.6 : 0),
      },
    );
  });
  paint(ellipse(59.5, 60.6, 7.6, 2.6), ramp([222, 228, 232]), { edge: 0.5 });
  paint(ellipse(59.5, 60.5, 6.4, 1.8), ramp(mix(liquid[0], [255, 255, 255], 0.12)), { edge: 0.3 });
  if (ice) {
    const cube = mix(liquid[0], [255, 255, 255], 0.6);
    const colors = { w: mix(cube, [255, 255, 255], 0.5), c: cube, d: mix(liquid[0], [255, 255, 255], 0.25) };
    sprite([".ww..", "wccd.", "cccd."], 54, 58, colors);
    sprite(["..ww.", ".wccd", ".cccd"], 59, kind === "cooler" ? 57 : 58, colors);
    set(57, 71, cube);
    set(61, 69, cube);
  }
}

/** The blue paper cup with white doodles. */
function drawPaperCup({ paint, sprite, set }: Canvas, cx: number, top: number, kind: "coffee" | "tea" | "lid") {
  const at = (points: Point[]): Shape => polygon(points.map(([x, y]) => [cx + x, top + y]));
  paint(at([[-6.8, 1], [6.8, 1], [4.8, 22], [-4.8, 22]]), ramp(cupBlue, [8, 14, 60], [130, 170, 255]), { shadow: 1 });
  const left = Math.round(cx - 5);
  sprite(
    [
      ".ww..w.ww.",
      "w..w....w.",
      ".ww..ww..w",
      "...w.w.w..",
      ".w...ww.w.",
      "www.w...w.",
      ".w..ww.w..",
      "...w...ww.",
      ".ww..w....",
      ".w..www...",
      "..w..w.w..",
      "..ww..ww..",
    ],
    left,
    top + 6,
    { w: [196, 210, 246] },
  );
  if (kind === "lid") {
    paint(at([[-7.4, -0.4], [-6, -3], [6, -3], [7.4, -0.4], [7.4, 2.4], [-7.4, 2.4]]), ramp(white), {
      tone: (_, y) => (y > top && y < top + 1 ? -1 : 0),
    });
    return;
  }
  paint(ellipse(cx, top + 1, 7.4, 2.8), ramp(white), { edge: 0.6 });
  paint(ellipse(cx, top + 1, 6, 1.9), ramp(kind === "tea" ? [190, 128, 50] : [186, 116, 60]), { edge: 0.4 });
  if (kind === "coffee") {
    sprite(["ww.ww", ".www."], Math.round(cx - 2.5), top, { w: [252, 238, 214] });
  } else {
    for (let y = 1; y < 9; y++) set(Math.round(cx - 8), top + y, white);
    sprite(["wwww", "wggw", "wwww"], Math.round(cx - 10), top + 9, { w: white, g: leaf });
  }
}

/** Folk kombucha: a brown bottle with a blue label and a blue strip over the cap. */
function drawKombucha({ paint, sprite }: Canvas) {
  const glass = ramp([104, 60, 28], [18, 8, 6], [240, 180, 120]);
  const blue = ramp(sesamBlue, [6, 22, 84], [120, 190, 255]);
  paint(
    polygon([[56.4, 50], [61.6, 50], [61.6, 55], [64, 57.4], [65.8, 60.6], [66, 82], [64.4, 84.4], [53.6, 84.4], [52, 82], [52.2, 60.6], [54, 57.4], [56.4, 55]]),
    glass,
    { shadow: 1, tone: (x, y) => (x > 53.4 && x < 55 && y > 59 ? 1.8 : 0) },
  );
  paint(polygon([[55.2, 46], [62.8, 46], [62.8, 51], [55.2, 51]]), ramp([150, 154, 164]), {
    tone: (x, y) => (y < 47 ? 1 : Math.floor(x) % 2 ? -0.7 : 0.8),
  });
  paint(polygon([[58, 46], [60, 46], [60, 58], [58, 58]]), blue, { edge: 0.2 });
  paint(polygon([[52, 65], [66, 65], [66, 78], [52, 78]]), blue, { edge: 0.3 });
  sprite(["www....w.w..", "w...w..w.w.w", "ww.w.w.w.ww.", "w..w.w.w.ww.", "w...w..w.w.w"], 53, 68, { w: white });
}

/** The silver bag of SESAM. coffee beans. */
function drawCoffeeBag({ paint, sprite, set }: Canvas) {
  const foil = ramp([188, 190, 196], [50, 52, 62], [255, 255, 255]);
  paint(polygon([[21.6, 79], [42.4, 79], [42, 84], [43, 104], [41.4, 106.6], [22.6, 106.6], [21, 104], [22, 84]]), foil, {
    shadow: 2,
    tone: (x, y) => (noise(x / 2.6, y / 7) - 0.5) * 4.4 + (y > 81 && y < 82 ? -1.8 : 0),
  });
  set(32, 85, foil[1]);
  sprite(logos.small, 24, 88, { w: ink });
  sprite(["wwwwwwwwwwwww", "wkkwkwwkkkwkw", "wkkwkwwkwwkkw", "wwwwwwwwwwwww", "wkkkkwwwkkkww"], 26, 95, { w: white, k: ink });
}

/** Seen from the back, with a sticker of the SESAM figure. */
function drawPhone({ paint, sprite }: Canvas) {
  paint(polygon([[54.4, 60], [64.6, 60], [65, 61], [65, 80], [64, 81], [55, 81], [54, 80], [54, 61]]), ramp([48, 50, 58]), { shadow: 1, grain: 0 });
  sprite(["ccccc", "cwclc", "ccccc", "cwccc", "ccccc"], 55, 61, { c: [26, 27, 32], w: [120, 140, 170], l: white });
  sprite(mascotHead.rows, 55, 66, mascotHead.colors);
}

const aluminium = ramp([206, 208, 213], [70, 72, 84], [255, 255, 255]);

/** An open laptop seen from the back, with SESAM. stickers on the lid. */
function drawLaptop({ paint, sprite }: Canvas) {
  paint(polygon([[17, 81], [18, 80], [46, 80], [47, 81], [47, 101], [17, 101]]), aluminium, {
    shadow: 2,
    grain: 0,
    light: 0,
    edge: 0.9,
    tone: (x, y) => (x + y * 0.8 < 107 ? 0.8 : 0),
  });
  paint(polygon([[15, 101], [49, 101], [49, 103], [47.4, 104], [16.6, 104], [15, 103]]), aluminium, { tone: () => -1.2, grain: 0, light: 0, edge: 0.6, shadow: 1 });
  sprite(logos.small, 21, 84, { w: ink });
  sprite(mascotHead.rows, 36, 91, mascotHead.colors);
  sprite([".bbb.", "bwwbb", "bbwwb", ".bbb."], 21, 94, { b: sesamBlue, w: white });
}

/** A thin aluminium laptop with rounded corners and only a small mark on the lid. */
function drawSlimLaptop({ paint, sprite }: Canvas) {
  paint(polygon([[17, 83], [17.6, 81.6], [19, 81], [45, 81], [46.4, 81.6], [47, 83], [47, 101.4], [17, 101.4]]), aluminium, {
    shadow: 2,
    grain: 0,
    light: 0,
    edge: 0.9,
    // One soft reflection across the lid.
    tone: (x, y) => (x + y * 0.8 < 107 ? 0.8 : 0),
  });
  paint(polygon([[16, 101], [48, 101], [48, 102], [46.6, 103], [17.4, 103], [16, 102]]), aluminium, { tone: () => -1.2, grain: 0, light: 0, edge: 0.6, shadow: 1 });
  sprite([".mm.", "mmmm", "mmmm", ".mm."], 30, 89, { m: aluminium[1] });
}

/** The square blue to go bag with the SESAM figure. */
function drawToGoBag({ paint, sprite }: Canvas) {
  paint(polygon([[42.6, 113], [66.2, 112.6], [66.8, 139.6], [42.2, 140]]), ramp([14, 80, 206], [4, 20, 84], [110, 170, 255]), {
    shadow: 2,
    tone: (x, y) => (noise(x / 6, y / 5) - 0.5) * 1.5 + (y > 115 && y < 116 ? -1 : 0),
  });
  sprite(mascot.rows, 50, 121, mascot.colors);
}

/** A SESAM. board standing on its tail, with the trucks and wheels facing out. */
function drawSkateboard({ paint, sprite }: Canvas) {
  const wood = ramp([206, 156, 96]);
  const metal = ramp([158, 162, 172]);
  const deck = (inset: number): Shape =>
    any(
      ellipse(55, 118, 6.4 - inset, 7.4 - inset),
      ellipse(55, 169.6, 6.4 - inset, 7.4 - inset),
      polygon([[48.6 + inset, 118], [61.4 - inset, 118], [61.4 - inset, 169.6], [48.6 + inset, 169.6]]),
    );
  paint(deck(0), wood, { shadow: 1 });
  paint(deck(1), ramp(sesamBlue, [6, 22, 84], [120, 190, 255]), {
    edge: 0.3,
    // The nose and the tail bend towards the viewer.
    tone: (_, y) => (y < 119 || y > 170 ? 0.9 : Math.abs(y - 120) < 1 || Math.abs(y - 169) < 1 ? -0.8 : 0),
  });
  for (const y of [126, 163]) {
    paint(polygon([[52, y - 3], [58, y - 3], [58, y + 3], [52, y + 3]]), metal, { shadow: 1 });
    paint(polygon([[47, y - 1], [63, y - 1], [63, y + 1], [47, y + 1]]), metal, { edge: 0.6 });
    for (const x of [48, 62]) {
      paint(polygon([[x - 2, y - 3], [x + 2, y - 3], [x + 2, y + 3], [x - 2, y + 3]]), ramp([240, 236, 224]), { shadow: 1 });
    }
  }
  const letters = ["www", "w..", "www", "..w", "www", "...", "www", "w..", "ww.", "w..", "www", "...", "www", "w..", "www", "..w", "www", "...", ".w.", "w.w", "www", "w.w", "w.w", "...", "w.w", "www", "www", "w.w", "w.w"];
  sprite(letters, 54, 130, { w: white });
}
