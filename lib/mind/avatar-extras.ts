// Hats, glasses, jewellery, bags and pins.
import type { AvatarConfig, AvatarPart } from "./avatar";
import {
  any,
  ellipse,
  gold,
  height,
  ink,
  limb,
  logos,
  luminance,
  middle,
  mirrored,
  mix,
  noise,
  polygon,
  ramp,
  rough,
  within,
  without,
  type Canvas,
  type Point,
  type Rgb,
  type Shape,
  type Tone,
} from "./avatar-canvas";
import { coily, swept } from "./avatar-hair";
import { behindHand, poseOf } from "./avatar-items";

/** The lowest row a hat covers. Hair above it is hidden. */
export const hatLines: Record<string, number> = {
  bucketHat: 30,
  ribbedHat: 30,
  cap: 28.5,
  capBack: 27,
  beanie: 30,
  beret: 23,
  strawHat: 28,
  cowboyHat: 27,
  bandana: 26,
  chefHat: 27,
  turban: 28,
  santa: 29,
  hijab: height,
};

export function drawNeck(
  { paint, sprite }: Canvas,
  config: AvatarConfig,
  skin: Rgb[],
) {
  const silver = ramp([196, 200, 208]);
  const pearl = ramp([238, 232, 222]);
  const hanging = (depth: number): Shape =>
    without(ellipse(middle, 50, 9.2, depth), ellipse(middle, 50, 8.2, depth - 1.2), (x, y) => y < 52);
  if (config.neck === "chain") paint(hanging(13), gold, { edge: 0.4, grain: 2.5 });
  if (config.neck === "silver") paint(hanging(13), silver, { edge: 0.4, grain: 2.5 });
  if (config.neck === "layers") {
    paint(hanging(9.4), gold, { edge: 0.4, grain: 2.5 });
    paint(hanging(13.4), silver, { edge: 0.4, grain: 2 });
    paint(hanging(18), gold, { edge: 0.4, grain: 1.5 });
    paint(ellipse(middle, 69, 1.7, 1.7), gold, { edge: 0.6 });
  }
  if (config.neck === "choker") {
    paint(mirrored([[0, 53], [6.8, 51], [7, 53], [0, 55.2]]), ramp([34, 32, 36]), { edge: 0.3 });
    paint(ellipse(middle, 55.6, 1.2, 1.2), silver, { edge: 0.4 });
  }
  if (config.neck === "tie") {
    const silk = ramp([150, 30, 44]);
    paint(polygon([[30.6, 58], [33.4, 58], [35.4, 82], [32, 87], [28.6, 82]]), silk, {
      shadow: 1,
      tone: (x, y) => (Math.floor(x + y) % 6 === 0 ? 2 : 0),
    });
    paint(polygon([[29.4, 54.4], [34.6, 54.4], [33.6, 59], [30.4, 59]]), silk, { tone: () => 0.4 });
  }
  if (config.neck === "medal") {
    paint(mirrored([[8, 53], [9.8, 53], [1.4, 78], [0, 78], [0, 75]]), ramp([200, 44, 48]), {
      edge: 0.4,
      shadow: 1,
      tone: (x) => (x > middle ? -0.6 : 0.4),
    });
    paint(ellipse(middle, 81, 4.6, 4.6), gold, { shadow: 1 });
    sprite([".w.", "ww.", ".w.", ".w.", "www"], 31, 79, { w: gold[0] });
  }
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
}

export function drawGlasses({ paint, sprite, set }: Canvas, config: AvatarConfig) {
  if (config.glasses === "none") return;
  const metal: Rgb = [176, 138, 64];
  const styles: Record<string, { rows: string[]; frame: Rgb; lens?: Rgb; alpha?: number }> = {
    round: { rows: ["..fff...", ".f...f..", "f.....f.", "f.....f.", ".f...f..", "..fff..."], frame: ink },
    square: { rows: ["ffffffff", "f......f", "f......f", "f......f", ".ffffff."], frame: ink },
    thin: { rows: [".ffffff.", "f......f", "f......f", ".ffffff."], frame: metal },
    cat: { rows: ["......ff", "fffffff.", "f.....f.", "f....f..", ".ffff..."], frame: [128, 30, 48] },
    sun: { rows: ["ffffffff", "f......f", "f......f", "f......f", ".ffffff."], frame: ink, lens: [28, 28, 36], alpha: 0.92 },
    big: { rows: [".ffffff.", "f......f", "f......f", "f......f", "f......f", "f......f", ".ffffff."], frame: [96, 58, 32] },
    heart: { rows: [".ff..ff.", "f..ff..f", "f......f", ".f....f.", "..f..f..", "...ff..."], frame: [196, 30, 70], lens: [236, 84, 120], alpha: 0.7 },
    sport: { rows: ["ffffffff", "f......f", ".f.....f", "..fffff."], frame: [40, 42, 48], lens: [232, 104, 40], alpha: 0.9 },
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

export function drawHeadwear(
  { paint, sprite, set }: Canvas,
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
  if (kind === "ribbedHat") {
    // The hat the SESAM figure wears.
    const ribs: Tone = (x, y) => {
      const rib = (x - middle) / (1 + (y - 10) * 0.016);
      return Math.abs(rib - Math.round(rib / 4) * 4) < 0.6 ? -1.5 : 0.2;
    };
    paint(mirrored([[0, 9.6], [9.4, 9.8], [11.4, 11.6], [13, 25], [0, 25.6]]), cloth, { tone: ribs });
    paint(polygon([[28, 16], [36, 16], [36, 18], [28, 18]]), cloth, { tone: () => -2, edge: 0 });
    paint(mirrored([[0, 23], [12.6, 22.6], [18.8, 29.6], [18.6, 32.4], [12, 32.4], [0, 31.4]]), cloth, {
      shadow: 3,
      tone: (x, y) => ribs(middle + (x - middle) * 0.8, y, 0) + (y < 24.4 ? -0.8 : 0),
    });
  }
  if (kind === "visor") {
    paint(mirrored([[0, 18], [11.4, 18.8], [12.8, 20.4], [13, 28.4], [0, 27.6]]), cloth, { shadow: 1 });
    sprite(logos.small, 24, 19.4, { w: contrast });
    paint(mirrored([[0, 26.6], [9, 27], [15, 30], [15.4, 33], [12, 33.6], [7, 32.2], [0, 31.8]]), cloth, {
      shadow: 3,
      tone: (x, y) => (y < 28.8 ? 0.7 : -0.4),
    });
  }
  if (kind === "beret") {
    paint(polygon([[17.4, 18], [20, 12.4], [27, 9.4], [37, 9.6], [45.4, 13], [49.6, 19], [48, 23.4], [43, 24.6], [20, 24]]), cloth, {
      tone: (x, y) => soft(x, y, 0) + (y > 20 ? -0.6 : 0),
      shadow: 2,
    });
    paint(mirrored([[0, 22], [11.4, 22], [12, 25], [0, 24.6]]), cloth, { tone: () => -0.8, edge: 0.6 });
    paint(polygon([[33, 7], [34.6, 7], [34.6, 10], [33, 10]]), cloth, { edge: 0.6 });
  }
  if (kind === "strawHat" || kind === "cowboyHat") {
    const straw = kind === "strawHat";
    // The straw hat has a colored ribbon, the cowboy hat is colored all over.
    const tones = straw ? ramp([222, 186, 112]) : cloth;
    const weave: Tone = (x, y) => (straw ? ((Math.floor(x) + Math.floor(y)) % 2 ? -0.7 : 0.5) : soft(x, y, 0));
    const crown: Point[] = straw
      ? [[0, 8.4], [8, 8.8], [10.8, 11.4], [12, 25], [0, 25]]
      : [[0, 9.6], [3, 7.2], [8, 7.6], [10.6, 12], [12, 25], [0, 25]];
    paint(mirrored(crown), tones, { tone: (x, y) => weave(x, y, 0) - (!straw && Math.abs(x - middle) < 1.4 && y < 15 ? 1.4 : 0) });
    paint(mirrored([[0, 19.6], [11.4, 19.6], [12, 23.4], [0, 23.4]]), straw ? cloth : ramp([44, 30, 24]), { edge: 0.5 });
    paint(
      mirrored(
        straw
          ? [[0, 23], [13, 23.4], [21, 26.8], [21, 28.8], [12, 29.4], [0, 29]]
          : [[0, 23.4], [12, 23.4], [18, 21.6], [22.6, 17.4], [24, 19], [20.6, 25], [13, 28.6], [0, 29.4]],
      ),
      tones,
      { shadow: 3, tone: weave },
    );
  }
  if (kind === "hairnet") {
    for (let y = 13; y < 27; y++) {
      for (let x = 17; x < 48; x++) {
        const inside = ellipse(middle, 27, 14.4, 14)(x + 0.5, y + 0.5);
        if (inside && ((x + y) % 4 === 0 || (x - y + 64) % 4 === 0)) set(x, y, [232, 234, 240], 0.55);
      }
    }
    paint(mirrored([[0, 24.8], [12.4, 25.4], [13, 28], [0, 27]]), ramp([226, 230, 238]), { edge: 0.4, shadow: 1 });
  }
  if (kind === "bow") {
    paint(polygon([[38, 15], [32, 9.4], [30.6, 17], [33, 20.6]]), cloth, { tone: soft, shadow: 1 });
    paint(polygon([[39.6, 15], [47, 11.4], [48, 19], [44, 22]]), cloth, { tone: soft, shadow: 1 });
    paint(ellipse(39, 15.4, 2.3, 2.6), cloth, { tone: () => 0.5 });
  }
  if (kind === "flowerCrown") {
    const petals: Rgb[] = [base, [244, 238, 230], [240, 186, 64], [232, 120, 140]];
    paint(mirrored([[0, 20.4], [12, 23], [12.6, 26], [0, 23.4]]), ramp([66, 122, 62]), { grain: 3 });
    for (let i = 0; i < 7; i++) {
      const x = middle + (i - 3) * 4;
      const y = 21 + Math.abs(i - 3) * 0.9;
      paint(ellipse(x, y, 2.7, 2.6), ramp(petals[i % 4]), { edge: 0.9, shadow: 1 });
      set(Math.floor(x), Math.floor(y), i % 4 === 2 ? [150, 80, 30] : [250, 206, 70]);
    }
  }
  if (kind === "catEars") {
    paint(without(ellipse(middle, 27, 14.4, 13.6), ellipse(middle, 28, 13, 12.6), (x, y) => y > 28), ramp([34, 32, 36]), { edge: 0.4 });
    paint(mirrored([[4.6, 16], [9.4, 6.4], [13.8, 20]]), cloth, { shadow: 1 });
    paint(mirrored([[6.8, 15.4], [9.4, 10], [11.8, 17.4]]), ramp([240, 160, 176]), { edge: 0.3 });
  }
  if (kind === "crown") {
    paint(mirrored([[0, 9], [2.6, 14.4], [6.4, 10], [8.4, 15], [12.4, 10.6], [12, 23.6], [0, 22.4]]), gold, { shadow: 2, grain: 1 });
    paint(mirrored([[0, 19.4], [12, 20.6], [12, 23.6], [0, 22.4]]), gold, { tone: () => -0.7, edge: 0.4 });
    for (const x of [23, 31, 39]) sprite(["cc", "cc"], x, x === 31 ? 16 : 17, { c: base });
  }
  if (kind === "partyHat") {
    paint(polygon([[32, 1.6], [40, 20], [32, 21.6], [24, 20]]), cloth, {
      shadow: 1,
      tone: (x, y) => (Math.floor((x + y * 1.4) / 3) % 2 ? 1.8 : -0.4),
    });
    paint(rough(ellipse(middle, 2.6, 3, 2.6), 1.5, 1.4), ramp([244, 206, 80]), { tone: coily });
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

export function drawEars({ paint, sprite, set }: Canvas, config: AvatarConfig) {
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
  const silver = { g: [196, 202, 212] as Rgb, d: [112, 118, 132] as Rgb };
  if (kind === "hoops" || kind === "silverHoops") {
    const metal = kind === "hoops" ? { g: gold[4], d: gold[2] } : silver;
    for (const x of [17, 43]) sprite([".gg.", "g..g", "g..g", "d..d", ".dd."], x, 41, metal);
  }
  if (kind === "smallHoops") {
    for (const x of [18, 43]) sprite(["ggg", "g.d", "ddd"], x, 41, { g: gold[4], d: gold[2] });
  }
  if (kind === "drops") {
    for (const x of [18, 43]) sprite([".g.", ".g.", ".b.", "bwb", "bbb", ".b."], x, 41, { g: gold[4], b: [38, 118, 150], w: [150, 214, 230] });
  }
  if (kind === "helix") {
    for (const [inset, y] of [[0, 35], [0, 38], [1, 41]]) {
      sprite(["gd"], 18 + inset, y, silver);
      sprite(["gd"], 44 - inset, y, silver);
    }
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

/** The part of the backpack that shows behind the shoulders. drawBag draws its straps. */
export function drawBackpack({ paint }: Canvas, cloth: Rgb[]) {
  paint(mirrored([[0, 50], [11, 50], [14, 51.4], [15.6, 54], [16.4, 62], [0, 62]]), cloth, { tone: () => -0.8 });
}

export function drawBag(
  canvas: Canvas,
  config: AvatarConfig,
  color: Rgb,
  body: (points: Point[]) => Shape,
  stretch: (y: number) => number,
) {
  const { paint, sprite, set } = canvas;
  const kind = config.bag;
  const cloth = ramp(color);
  const metal = ramp([190, 184, 168]);
  // Stitches show on both light and dark cloth.
  const stitch = mix(color, luminance(color) > 0.5 ? ink : [255, 255, 255], 0.3);
  if (kind === "backpack") {
    // Padded straps run over the shoulders and back under the arms.
    const strap = body([[9.6, 52.4], [13.4, 53.8], [15.8, 60], [17, 68], [17.6, 76], [17.4, 81], [15.8, 77], [13.8, 69], [12, 60.6]]);
    paint(strap, cloth, { shadow: 1, light: 0.4 });
    for (let y = 55; y < 72; y += 2) {
      const h = 11.6 + (y - 54) * 0.2;
      set(Math.floor(middle + h * stretch(y)), y, stitch);
      set(Math.floor(middle - h * stretch(y)), y, stitch);
    }
    paint(body([[12.2, 63.4], [16.6, 63.4], [16.8, 65.4], [12.6, 65.4]]), metal, { edge: 0.3 });
  }
  if (kind === "crossbody") {
    // The strap goes to the near corner, and back behind the hip from the far one.
    paint(limb([21.6, 54], 1, [35.4, 95], 1), cloth, { shadow: 1, edge: 0.6 });
    paint(within(limb([46.6, 95], 1, [51, 88], 1), body([[0, 80], [17, 80], [17, 100], [0, 100]])), cloth, { edge: 0.6 });
    paint(polygon([[34.4, 95.6], [47.6, 95.6], [48.6, 97], [48.8, 107], [47, 109], [35, 109], [33.2, 107], [33.4, 97]]), cloth, { shadow: 2 });
    paint(polygon([[33.4, 95], [48.6, 95], [49, 100], [47, 103], [43, 104.4], [39, 104.4], [35, 103], [33, 100]]), cloth, {
      shadow: 1,
      tone: (x, y) => (y < 97 ? 0.9 : 0.3),
    });
    for (let x = 35; x < 47; x += 2) set(x, 101 + (x > 38 && x < 44 ? 1 : 0), stitch);
    sprite(["mm", "mm", "dd"], 40, 102, { m: metal[4], d: metal[1] });
    for (const x of [35, 46]) sprite(["m", "d"], x, 94, { m: metal[5], d: metal[2] });
  }
  if (kind === "beltBag") {
    // Worn at the waist, with the belt all the way round.
    paint(body([[0, 97.6], [17, 97.6], [17, 100.4], [0, 100.4]]), cloth, { shadow: 1, edge: 0.7 });
    paint(polygon([[25, 95.6], [39, 95.6], [41.6, 98], [41, 103], [38.4, 106.6], [35, 107.6], [29, 107.6], [25.6, 106.6], [23, 103], [22.4, 98]]), cloth, {
      shadow: 2,
      tone: (_, y) => (y < 98 ? 0.8 : y > 104 ? -0.4 : 0),
    });
    for (let x = 25; x < 39; x++) set(x, 99, x % 2 ? metal[2] : cloth[0]);
    sprite(["m", "m", "d"], 39, 99, { m: metal[5], d: metal[2] });
    paint(polygon([[43.4, 97], [46.4, 97], [46.4, 101], [43.4, 101]]), metal, { edge: 0.8 });
  }
  if (kind === "tote") {
    // Carried in the hand, or in the crook of the arm when the hands are full.
    const held = poseOf(config) === "both";
    const x = Math.round(middle - 20.6 * stretch(held ? 88 : 112));
    const top = held ? 104 : 122;
    const grip = held ? 91 : 112;
    const bag: Shape = polygon([[x - 9.4, top], [x + 9.4, top], [x + 9.8, top + 22], [x + 8.6, top + 24], [x - 8.6, top + 24], [x - 9.8, top + 22]]);
    const draw = () => {
      paint(any(limb([x - 1, grip], 0.8, [x - 5, top + 2], 0.8), limb([x + 1, grip], 0.8, [x + 5, top + 2], 0.8)), cloth, { edge: 0.4 });
      paint(bag, cloth, {
        shadow: 2,
        tone: (px, py) =>
          (noise(px / 3.4, py / 9) - 0.5) * 2 + (py < top + 2 ? 0.8 : py < top + 3 ? -0.9 : 0) - (py > top + 21 ? 0.6 : 0),
      });
      for (const px of [x - 6, x + 4]) sprite(["ss", "ss"], px, top + 1, { s: stitch });
      sprite(logos.small, x - 8, top + 10, { w: luminance(color) > 0.55 ? ink : [240, 236, 226] });
    };
    if (held) draw();
    else behindHand(canvas, -1, stretch, draw);
  }
}
