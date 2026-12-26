// Draws an avatar as pixel art, back to front.
import { avatarOptions, longSleevedTops, printableTops, type AvatarConfig, type AvatarPart } from "./avatar";
import {
  any,
  avatarViews,
  createCanvas,
  ellipse,
  gold,
  hash,
  height,
  hexToRgb,
  ink,
  logos,
  lowered,
  luminance,
  middle,
  mirrored,
  mix,
  noise,
  polygon,
  ramp,
  rough,
  width,
  within,
  without,
  type AvatarView,
  type Canvas,
  type Point,
  type Rgb,
  type Shape,
  type Tone,
} from "./avatar-canvas";
import { drawBackpack, drawBag, drawEars, drawGlasses, drawHeadwear, drawNeck, hatLines } from "./avatar-extras";
import { cap, coily, face, hairStyles } from "./avatar-hair";
import { drawHands, poseOf } from "./avatar-items";

const headShapes: Record<string, Point[]> = {
  oval: [[0, 18.5], [5, 19], [8.5, 21.5], [10.6, 26], [11, 33], [10.7, 40], [9.4, 45], [6.6, 49.2], [3.6, 51.6], [0, 52]],
  round: [[0, 18.5], [5, 19], [9, 21.5], [11.2, 26], [11.7, 33], [11.8, 40], [10.7, 45.5], [8, 49.4], [4.4, 51.4], [0, 51.7]],
  square: [[0, 18.5], [5, 19], [9, 21.5], [11, 26], [11.2, 33], [11.1, 41], [10.4, 46.5], [8, 50.2], [5, 52], [0, 52.2]],
  narrow: [[0, 18.5], [5, 19], [8.2, 21.5], [10, 26], [10.2, 33], [9.7, 40], [8.2, 45.5], [5.4, 49.8], [2.6, 52.2], [0, 52.6]],
};

/** How much wider than normal the body is at the shoulders, waist and hips. */
const builds: Record<string, [number, number, number]> = {
  regular: [1, 1, 1],
  slim: [0.92, 0.9, 0.93],
  curvy: [0.92, 0.88, 1.02],
  broad: [1.09, 1.03, 1],
  heavy: [1.05, 1.13, 1.08],
};
const womanBuild = [0.89, 0.92, 0.96];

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

  const woman = config.body === "woman";
  const [shoulders, waist, hips] = builds[config.build].map((size, i) => (woman ? size * womanBuild[i] : size));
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
  const upper = lowered(canvas);
  if (showsHead) drawHairBehind(upper, config, hair);
  if (area.y + area.height > 100) drawLegs(canvas, config, body, skin, color);
  if (config.bag === "backpack") drawBackpack(canvas, ramp(color("bagColor")));
  drawTorso(canvas, config, body, skin, color);
  drawNeck(canvas, config, skin);
  drawApron(canvas, config, body, color);
  drawBag(canvas, config, color("bagColor"), body, stretch);
  if (showsHead) {
    drawHead(upper, config, skin, hair, color);
    drawHair(upper, config, skin, hair);
    drawGlasses(canvas, config);
    drawHeadwear(upper, config, color, hair);
    drawEars(upper, config);
  }
  drawHands(canvas, config, skin, longSleevedTops.includes(config.top) ? ramp(color("topColor")) : null, stretch);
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

const paper: Rgb = [238, 234, 224];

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
  const woman = config.body === "woman";
  const neckline = mirrored(
    woman
      ? [[0, 45], [5.8, 45], [6, 51], [9.5, 55], [9.5, 64], [0, 64]]
      : [[0, 45], [7, 45], [7.2, 52], [9.5, 55], [9.5, 64], [0, 64]],
  );
  // Below the elbow, bent arms are drawn with what they hold.
  const pose = poseOf(config);
  const forearms = body([[16.9, 89], [40, 89], [40, 120], [16.9, 120]]);
  const bends = (x: number) => pose === "both" || (pose === "raise" && x > middle);
  const bent: Shape = (x, y) => bends(x) && forearms(x, y);
  // A sliver of light between a woman's waist and arms.
  const gap = body([[17, 88], [17, 102], [16.2, 102], [15.3, 95]]);
  const open: Shape = (x, y) => bent(x, y) || (woman && gap(x, y));
  const arms = without(body([[6, 52.4], [13.6, 55], [18.6, 57.6], [21.6, 62], [23.4, 72], [25.2, 80], [25.6, 90], [24.8, 99], [24.8, 106], [24.4, 113.6], [22.4, 117.8], [19, 118.8], [17.2, 115.6], [16.6, 108], [16.6, 100], [15.6, 86], [13, 70], [0, 70], [0, 54]]), open, (x, y) => bends(x) && y > 95);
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
  const contrast = luminance(base) > 0.55 ? ink : paper;
  const short = kind === "tee" || kind === "polo" || woodbird;
  const outline = kind === "tank" ? sleeveless : short ? shortSleeves : longSleeves;
  const necks: Record<string, Shape> = {
    tank: ellipse(middle, 51, 8.4, 12),
    polo: mirrored([[0, 50], [7.4, 50], [6, 55], [1.2, 60], [0, 60]]),
    chef: mirrored([[0, 50], [6, 50], [4.4, 54], [0, 54]]),
  };
  const neck = necks[kind] ?? ellipse(middle, 50.5, 8.6, 6.6);

  const garment = without(body(outline), neck, open);

  const ribbed = kind === "sweatshirt" || kind === "hoodie";
  const folds: Tone = (x, y) => {
    const h = Math.abs(x - middle);
    let value = (noise(x / 4.5, y / 15) - 0.5) * 1.5;
    // The seam between sleeve and body, and the creases that pull towards the armpit.
    if (kind !== "tank" && y > 66 && Math.abs(h - 17) < 0.9) value -= 1.5;
    if (kind !== "tank" && y > 60 && y < 72 && Math.abs(h - 16 + (y - 60) * 0.18) < 0.8) value -= 0.7;
    if (woman) {
      // Light on the bust and a soft shadow under it.
      const away = Math.hypot(h - 7.4, (y - 70) * 0.9);
      if (h > 1.5 && y > 70 && Math.abs(away - 7) < 1.1) value -= 0.9;
      else if (away < 4) value += 0.45;
    }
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
  } else if (config.apron !== "bib") {
    // The bib covers most of these logos and has its own.
    if (!printableTops.includes(kind) || config.print === "small") {
      // Below the hood's strings, and clear of the tank top's narrow side.
      sprite(logos.small, kind === "tank" ? 29 : 32, kind === "hoodie" ? 77 : 65, { w: contrast });
    } else if (woman && kind === "tank") {
      sprite(logos.medium, 21, 72, { w: contrast });
    } else {
      sprite(logos.large, 19, kind === "hoodie" ? 74 : 72, { "#": contrast });
    }
  }
}

function drawApron(
  { paint, sprite }: Canvas,
  config: AvatarConfig,
  body: (points: Point[]) => Shape,
  color: (part: AvatarPart) => Rgb,
) {
  if (config.apron !== "none") {
    const apron = ramp(color("apronColor"));
    const waistTie = body([[0, 91], [17, 91], [17, 93.6], [0, 93.6]]);
    paint(waistTie, apron, { edge: 0.6 });
    const bib: Point[] = [[0, 68], [9.6, 68], [10.4, 78], [15.4, 91], [17.4, 104], [17.8, 137], [0, 138]];
    const waistApron: Point[] = [[0, 94], [16.4, 94], [17.6, 106], [18, 130], [0, 131]];
    if (config.apron === "bib") {
      paint(mirrored([[7.8, 53], [9.4, 53], [9.6, 70], [8, 70]]), apron, { edge: 0.8 });
    }
    paint(body(config.apron === "bib" ? bib : waistApron), apron, {
      shadow: 2,
      tone: (x, y) => (noise(x / 5, y / 18) - 0.5) * 1.4 + (config.apron === "bib" && y > 69 && y < 70.4 ? 0.9 : 0),
    });
    paint(mirrored([[0, 104], [10.6, 104], [10.6, 117], [0, 117]]), apron, {
      tone: (x, y) => (y < 106 ? 0.8 : 0) + (Math.abs(x - middle) < 0.6 ? -1 : 0),
    });
    if (config.apron === "bib") {
      const mark = luminance(color("apronColor")) > 0.55 ? ink : paper;
      if (config.body === "woman") sprite(logos.small, 24, 80, { w: mark });
      else sprite(logos.medium, 21, 80, { w: mark });
    }
  }
}

function drawHead(
  { paint, sprite, set }: Canvas,
  config: AvatarConfig,
  skin: Rgb[],
  hair: Rgb[],
  color: (part: AvatarPart) => Rgb,
) {
  const woman = config.body === "woman";
  const head = mirrored(headShapes[config.face].map(([x, y]) => [woman ? x * (y > 37 ? 0.97 - (y - 37) * 0.009 : 0.97) : x, y]));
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
      if (h > 8 && y > 38) value -= woman ? 0.2 : 0.6;
      if (y > 49.5) value -= 0.7;
      return value;
    },
  });

  if (config.detail === "vitiligo") {
    const pale = ramp(mix(skin[3], [250, 226, 208], 0.72), [74, 18, 12]);
    paint(within(head, (x, y) => noise(x / 4 + 3, y / 4) > 0.6 && y > 27), pale, { edge: 0, light: 0.6 });
  }
  if (woman) {
    for (const cx of [middle - 7, middle + 7]) {
      for (let y = 40; y < 42; y++) {
        for (let x = Math.floor(cx - 1.5); x < cx + 1.5; x++) set(x, y, [222, 84, 84], 0.16);
      }
    }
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

  // A woman's lashes turn up at the outer corners.
  if (woman) {
    for (const x of config.eyes === "wink" ? [middle + 6] : [middle + 6, middle - 7]) set(x, top, ink);
  }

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
  // A woman has the same shapes, only finer.
  const fineBrows: Record<string, string[]> = {
    natural: ["...bb.", ".bbbbb"],
    thick: ["..bbbb", ".bbbbb"],
    straight: ["......", ".bbbbbb"],
    bold: ["....bb", ".bbb.."],
    slit: ["......", ".bbb.bb"],
  };
  const brow = { b: woman ? mix(hair[1], hair[2], 0.4) : mix(hair[1], ink, 0.15) };
  const browRows = (woman && fineBrows[config.brows]) || brows[config.brows];
  sprite(browRows, middle + 1, 31, brow);
  browRows.forEach((row, y) => sprite([row], middle - 1 - row.length, 31 + y, brow, true));

  // s and d are shadows, l is the light on the ridge.
  const noses: Record<string, [string[], number]> = {
    regular: [["..l.s.", "..l.s.", ".lll.s", ".dssd."], 37],
    small: [["......", "......", "..ll..", "..dd.."], 37],
    wide: [["..l.s...", "..l.s...", ".lllll.s", "sdssssds"], 37],
    long: [["..l.s.", "..l.s.", "..l.s.", "..l.s.", ".lll.s", ".dssd."], 36],
    round: [["......", ".llls.", "lllsss", "lllsss", ".dssd."], 37],
  };
  if (woman) {
    noses.regular = [["..l...", "..l...", ".dlld."], 38];
    noses.long = [["..l...", "..l...", "..l...", "..l.s.", ".dlld."], 36];
    noses.round = [["......", "..ll..", ".lllls", ".dssd."], 37];
  }
  const [noseRows, noseTop] = noses[config.nose];
  sprite(noseRows, middle - noseRows[0].length / 2, noseTop, { l: skin[5], s: mix(skin[2], skin[1], 0.4), d: skin[1] });

  if (config.beard !== "none") drawBeard(paint, config, head, hair);

  const lipsticks: Record<string, Rgb> = {
    red: [188, 28, 40],
    glam: [188, 28, 40],
    pink: [224, 92, 128],
    plum: [108, 30, 58],
  };
  const lipstick = lipsticks[makeup];
  const lip = lipstick ?? mix(skin[3], [196, 66, 72], woman ? 0.5 : 0.24);
  const line = lipstick ? mix(lipstick, [60, 12, 16], 0.5) : mix(skin[1], [84, 24, 24], 0.5);
  const teeth: Rgb = mix([246, 240, 228], skin[4], 0.1);
  // Shaded like the skin instead of outlined, with s, c and v softening the corners.
  const mouths: Record<string, string[]> = {
    grin: ["c.ssssss.c", ".dvwwwwvd.", "..svwwvs..", "...llll..."],
    smile: ["c......c", ".cddddc.", "..llll.."],
    laugh: ["c.ssssss.c", ".dvwwwwvd.", ".dmmmmmmd.", "..dmrrmd..", "...llll..."],
    smirk: [".....c", "sdddd.", ".lll.."],
    calm: ["......", "sdddds", ".llll."],
    full: ["..uuuu..", "sdddddds", ".llllll.", "..llll.."],
    surprised: [".uu.", "dmmd", "dmmd", ".ll."],
    tongue: ["s......s", ".dddddd.", "..trrt..", "..rrrr..", "...rr..."],
  };
  if (woman) {
    mouths.smile = ["c......c", ".duuuud.", "..dddd..", "..llll.."];
    mouths.smirk = [".uuu.c", "sdddd.", ".lll.."];
    mouths.calm = ["..uuuu..", "sdddddds", "..llll.."];
  }
  const mouth = mouths[config.mouth];
  sprite(mouth, middle - mouth[0].length / 2, 44, {
    d: line,
    s: mix(skin[2], line, 0.35),
    c: mix(skin[2], line, 0.65),
    l: lip,
    u: mix(lip, line, 0.25),
    w: teeth,
    v: mix(teeth, line, 0.35),
    m: [84, 26, 28],
    r: [214, 100, 98],
    t: [176, 70, 72],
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
  const moustache = mirrored([[0, 41.4], [3, 41.8], [6.4, 43.8], [7, 46], [4.6, 45.4], [0, 44.6]]);
  const jaw = mirrored([[12, 37], [9.6, 37], [8.8, 42.8], [6.8, 45], [6, 48.4], [0, 49.4], [0, 54], [12, 54]]);
  const chin = mirrored([[0, 49.2], [3.6, 49.2], [3.4, 52.8], [0, 53.6]]);
  if (kind === "stubble") {
    const full = within(head, any(moustache, jaw));
    paint(full, hair, { edge: 0, alpha: 0.36, tone: (x, y) => (hash(x, y) - 0.5) * 3 - 0.6 });
    return;
  }
  const shapes: Record<string, Shape> = {
    short: within(head, any(moustache, jaw)),
    full: rough(any(within(head, any(moustache, jaw)), mirrored([[0, 49.4], [7, 48.2], [10.6, 41], [10.8, 47], [8.6, 52.4], [4, 55.6], [0, 56]])), 2, 1),
    long: rough(any(within(head, any(moustache, jaw)), mirrored([[0, 49.4], [7, 48.2], [10.6, 41], [11, 49], [10, 57], [6, 65], [2, 69], [0, 69.4]])), 2.2, 1.4),
    moustache,
    handlebar: any(moustache, mirrored([[5, 44], [8, 45.6], [9.4, 43], [10, 44], [8.4, 47.4], [5, 46]])),
    goatee: chin,
    circle: any(moustache, chin, mirrored([[5.6, 44], [7, 44.6], [6.4, 49.6], [3, 52.4], [2.6, 50.2], [5.4, 48.6]])),
    chinstrap: within(head, without(mirrored([[12, 34], [9.4, 34], [8.6, 45], [6, 48.6], [0, 50.2], [0, 54], [12, 54]]))),
  };
  paint(shapes[kind], hair, { tone: bristle, edge: 0.7, shadow: kind === "long" || kind === "full" ? 2 : 0 });
}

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
