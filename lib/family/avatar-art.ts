import { avatarOptions, type AvatarConfig, type AvatarPart } from "@/lib/family/avatar";
import {
  avatarViews,
  hexToRgb,
  luminance,
  middle,
  mix,
  Picture,
  drawnColumn,
  isSkin,
  shadeHair,
  width,
  type AvatarView,
  type DrawOptions,
  type Rgb,
  type Sprite,
} from "@/lib/family/avatar-canvas";

type Layer = DrawOptions & {
  sprite: string;
  part: "head" | "body" | "legs";
  /** A hat that hides the hair and the head above its brim. */
  hat?: "closed" | "open at the back";
};

// How wide the shoulders, waist and hips are, compared with the drawings.
const builds: Record<string, Rgb> = {
  regular: [1, 1, 1],
  slim: [0.86, 0.82, 0.85],
  curvy: [1, 1.04, 1.13],
  broad: [1.16, 1.09, 1],
  heavy: [1.2, 1.23, 1.22],
};
const womanBuild: Rgb = [0.86, 0.9, 0.94];

// How much wider the cheeks and the jaw are on some builds.
const buildFaces: Record<string, [number, number]> = {
  slim: [0.97, 0.96],
  broad: [1, 1.03],
  heavy: [1.02, 1.08],
};

const lipsticks: Record<string, Rgb> = {
  red: [184, 34, 44],
  pink: [216, 98, 126],
  plum: [104, 32, 58],
  glam: [170, 44, 50],
};
const makeups: Record<string, Rgb> = {
  eyeliner: [84, 54, 44],
  shadow: [132, 74, 160],
  glam: [226, 176, 72],
  blueShadow: [52, 112, 214],
};
const lenses: Record<string, Rgb> = {
  oval: [20, 19, 22],
  sun: [20, 19, 22],
  aviator: [34, 66, 50],
  blue: [64, 142, 240],
  heart: [246, 120, 160],
  sport: [232, 112, 34],
  clear: [238, 190, 200],
};

const freckles: Rgb = [164, 80, 44];

const chinBeards = ["stubble", "short", "full", "long", "goatee", "circle", "chinstrap"];
const jackets = [
  "zipHoodie",
  "leather",
  "vintageLeather",
  "denimJacket",
  "flannel",
  "puffer",
  "varsity",
  "bomber",
  "overshirt",
];
/** Hats the hair shows above. */
const openHats = [
  "visor",
  "headband",
  "bandana",
  "bow",
  "flowerCrown",
  "catEars",
  "crown",
  "partyHat",
  "headscarf",
  "wideHeadband",
  "hairnet",
];
/** Hair too short to show below a hat, and short hair that shows as curls. */
const cropped = ["none", "buzz", "crewCut", "crown", "mohawk", "cornrows"];
const curlyShort = ["curls", "coils", "messy", "twists", "highTop", "spiky"];
const hatsOverHair = ["hijab", "turban"];
const bareLegs = [
  "shorts",
  "denimShorts",
  "cargoShorts",
  "skirt",
  "denimSkirt",
  "longSkirt",
  "satinSkirt",
];
/** How many rows higher than under a T-shirt the lowered hands are. */
const raisedHands: Partial<Record<AvatarConfig["top"], number>> = {
  jersey: 12,
  polo: 12,
  raglan: 12,
  crop: 20,
  tank: 28,
};

// Lettering keeps its shape on every body, and moves with the middle of the print.
const logoMiddle: Record<string, number> = {
  small: 141,
  jacket: 164,
  vest: 156,
  "crop-small": 136,
};
/** Trousers worn lower on the hips. */
const lowWaists = ["baggy", "cargo", "embroidered", "flared", "straight", "washed", "wide"];
const waistbandOf = ({ bottom }: AvatarConfig) => (lowWaists.includes(bottom) ? 353 : 340);
/** Trousers so wide that the feet stand further apart, and how much. */
const stances: Record<string, number> = {
  baggy: 1.5,
  embroidered: 1.5,
  straight: 1.45,
  cargo: 1.4,
  washed: 1.15,
  slacks: 1.1,
  flared: 1.1,
  wide: 1.1,
};
const narrowHems = ["slim", "joggers"];

/** How the arms are held for what is in the hands. */
function poseFor(hand: string) {
  if (["none", "bag", "coffeeBag", "skateboard"].includes(hand)) return "hang";
  return /bowl|sandwich|laptop|twoCoffees/i.test(hand) ? "both" : "raise";
}

const between = (from: number, to: number, share: number) =>
  from + (to - from) * Math.max(0, Math.min(1, share));

function layersFor(config: AvatarConfig, brand: Rgb): Layer[] {
  const colorOf = (part: AvatarPart) => {
    const options: { id: string; color?: string }[] = avatarOptions[part];
    const color = options.find(({ id }) => id === config[part])?.color;
    return !color || color === "brand" ? brand : hexToRgb(color);
  };
  const skin = colorOf("skin");
  const hairColor = colorOf("hairColor");
  const woman = config.body === "woman";
  const who = woman ? "w" : "m";
  const pose = poseFor(config.hand);

  const [wide, waist, hips] = builds[config.build].map((size, i) =>
    woman ? size * womanBuild[i] : size,
  );
  // A raised hand is at the edge of the canvas.
  const shoulders = pose === "raise" ? Math.min(wide, 1) : wide;
  // Lowered arms stay almost straight beside narrow or wide hips.
  const reach = Math.max(waist * 0.98, Math.min(waist * 1.08, hips));
  // The same for a few rows at a time, or the steps in the outline would wobble.
  const body = (row: number) => {
    const y = Math.floor(row / 6) * 6;
    if (y < 236) return between(woman ? 0.8 : 1, shoulders, (y - 214) / 22);
    if (y < 330) return between(shoulders, waist, (y - 265) / 65);
    return between(waist, reach, (y - 330) / 110);
  };
  const feet = (hips + (woman ? 0.95 : 1)) / 2;
  // The hips widen below the hem of the top, or they would stick out under it.
  const legs = (y: number) => {
    if (y < 400) return body(y);
    return y < 500
      ? between(body(400), hips, (y - 400) / 100)
      : between(hips, feet, (y - 500) / 100);
  };
  const [cheek, jaw] = buildFaces[config.build] ?? [1, 1];
  const head = (y: number) =>
    y < 175 ? between(1, cheek, (y - 150) / 25) : between(cheek, jaw, (y - 175) / 25);

  const layers: Layer[] = [];
  const onLegs = (sprite: string, options: DrawOptions = {}) =>
    layers.push({ sprite, part: "legs", stretch: legs, skin, ...options });
  const onBody = (sprite: string, options: DrawOptions = {}) =>
    layers.push({ sprite, part: "body", stretch: body, skin, ...options });
  const onHead = (sprite: string, options: DrawOptions & Pick<Layer, "hat"> = {}) =>
    layers.push({
      sprite,
      part: "head",
      stretch: head,
      skin,
      ...options,
    });
  /** Optional parts have "none" as a choice, which draws nothing. */
  const worn = (part: AvatarPart) => config[part] !== "none";

  const stance = stances[config.bottom] ?? 1;
  const bare = bareLegs.includes(config.bottom);
  if (bare) onLegs("legs");
  // The ankles above low shoes.
  else if (narrowHems.includes(config.bottom)) onLegs("legs", { where: (_, y) => y > 584 });
  // The dark inside of a wide trouser leg, between the hem and the shoe.
  else onLegs("cuffs", { stretch: (y) => legs(y) * Math.max(1, stance - 0.1) });
  // Shoes keep their shape and stay under the legs.
  for (const [foot, side] of [
    [91, -1],
    [145, 1],
  ]) {
    const scale = feet * stance;
    onLegs(`shoes-${config.shoes}`, {
      tint: colorOf("shoeColor"),
      stretch: () => scale,
      rigid: foot,
      // Not the inside of the other shoe.
      where: (x) => (x + 0.5 - middle) * side > 27 * (scale - 1),
    });
  }
  onLegs(`bottom-${config.bottom}`, {
    tint: colorOf("bottomColor"),
    shadow: bare ? 0.18 : 0.25,
  });
  // The worn parts of the denim.
  if (["washed", "flared"].includes(config.bottom)) {
    onLegs(`fade-${config.bottom}`, { tint: [190, 166, 122] });
  }

  // A lowered hand hangs higher under some tops, and takes what it wears or holds with it.
  const lift = config.top === "crop" && pose === "hang" ? 0 : (raisedHands[config.top] ?? 0);
  const drop = (y: number) => (y > 330 && pose !== "both" ? -lift : 0);

  // What is held keeps its shape on every body.
  const grip = body(pose === "raise" ? 280 : pose === "both" ? 355 : 420);
  const hand = () =>
    worn("hand") &&
    onBody(`hand-${config.hand}`, {
      shadow: 0.12,
      drop: pose === "hang" ? drop : undefined,
      stretch: () => grip,
      rigid:
        pose === "raise"
          ? 26
          : pose === "hang"
            ? config.hand === "skateboard"
              ? 187
              : 49
            : undefined,
    });
  // The fingers go around what a lowered hand carries. A skateboard is in front of the arm.
  const inFront = pose !== "hang" || config.hand === "skateboard";
  if (!inFront) hand();
  const woodbird = config.top === "woodbird";
  const topColor = colorOf(woodbird ? "woodbirdColor" : "topColor");
  const waistband = waistbandOf(config);
  onBody(`top-${woodbird ? "tee" : config.top}-${pose}`, {
    tint: topColor,
    // Goes into the trousers, between the arms.
    where:
      config.top === "tucked" ? (x, y) => y < waistband || Math.abs(x - middle) > 44 : undefined,
    second: config.top === "striped" && luminance(topColor) > 0.6 ? [44, 50, 76] : undefined,
    shadow: 0.28,
  });
  // Sun-bleached cloth, yellow where it was white.
  if (config.top === "halfTucked") {
    onBody(`fade-halfTucked-${pose}`, {
      tint: mix(topColor, [244, 200, 104], luminance(topColor) > 0.6 ? 0.7 : 0.08),
    });
  }
  if (config.detail === "freckles") onBody("tattoo-freckles", { onSkin: true, tint: freckles });
  if (worn("tattoo")) {
    // The star and the flower are the small motifs on one arm.
    const arm = { star: -1, flower: 1 }[config.tattoo as string];
    const motifs =
      config.tattoo === "neckSleeves" ? ["neck", "sleeves"] : [arm ? "small" : config.tattoo];
    for (const motif of motifs)
      onBody(`tattoo-${motif}-${pose}`, {
        onSkin: true,
        where: arm ? (x) => (x - middle) * arm > 0 : undefined,
      });
  }
  if (worn("wrist"))
    onBody(`wrist-${config.wrist}-${pose}`, {
      where: (x) => x < middle,
      shadow: 0.2,
      drop,
    });
  if (worn("otherWrist")) {
    onBody(`wrist-${config.otherWrist}-${pose}`, {
      where: (x) => x >= middle,
      shadow: 0.2,
      drop,
    });
  }
  const lettering: (color: Rgb) => Rgb = (color) =>
    luminance(color) > 0.5 ? [30, 28, 28] : [252, 244, 233];
  const bib = config.apron === "bib" || config.apron === "denimBib";
  // A bib covers the print of the top, and has its own.
  if (woodbird && !bib) onBody(`print-woodbird-${config.woodbirdColor}`);
  if (!woodbird && !bib) {
    // The seam of the sleeve is closer on these three.
    const logo = ["varsity", "puffer", "overshirt"].includes(config.top)
      ? "vest"
      : jackets.includes(config.top)
        ? "jacket"
        : ["crop", "tank", "tucked"].includes(config.top)
          ? `crop-${config.print}`
          : config.top === "chef"
            ? "small"
            : config.print;
    // Some tops have a fixed color where the logo is.
    const fixed: Record<string, Rgb> = {
      raglan: [240, 232, 220],
      vintageLeather: [40, 34, 32],
    };
    onBody(`logo-${logo}`, {
      tint: lettering(fixed[config.top] ?? topColor),
      rigid: logoMiddle[logo] ?? middle,
      ...(["tank", "tucked"].includes(config.top) && { drop: () => 8 }),
      // Below the seam, where long hair does not cover it.
      ...(config.top === "vintageLeather" && { drop: () => 34 }),
      // Below the buckle of the strap.
      ...(jackets.includes(config.top) &&
        config.bag === "backpack" && {
          drop: () => 30,
          stretch: (y) => body(y) - 0.07,
        }),
    });
  }
  if (worn("neck")) onBody(`neck-${config.neck}`, { shadow: 0.15 });
  if (worn("apron")) {
    onBody(`apron-${config.apron}-${pose}`, {
      // An apron goes around the hips too.
      stretch: (y) => Math.max(body(y), legs(y)),
      tint: colorOf("apronColor"),
      shadow: 0.25,
      // Lowered hands hang in front of it.
      behindSkin: (x, y) => y > 300 && Math.abs(x - middle) > 50 * body(y),
    });
    if (bib) {
      onBody(`logo-crop-${config.print}`, {
        tint: lettering(colorOf("apronColor")),
        drop: () => 28,
        rigid: logoMiddle[`crop-${config.print}`] ?? middle,
      });
    }
  }
  if (worn("bag")) {
    onBody(`bag-${config.bag}-${pose}`, {
      tint: colorOf("bagColor"),
      shadow: 0.25,
      // Keeps the straps beside the lettering.
      ...(config.bag === "backpack" && {
        stretch: (y) => Math.max(body(y), between(0.8, 0.93, (y - 214) / 22)),
      }),
    });
    if (config.bag === "tote") {
      onBody("logo-tote", {
        tint: lettering(colorOf("bagColor")),
        rigid: 187,
        stretch: () => body(390),
      });
    }
  }

  onHead(`head-${config.face}-${who}`, {
    // The ears and the top of the head are under a hijab.
    where:
      config.headwear === "hijab"
        ? (x, y) => Math.abs(x - middle) < Math.min(36, (y - 125) * 1.5)
        : // What closes the gap between the ears and the hair.
          worn("hair")
          ? undefined
          : (x, y) => y >= 164 || Math.abs(x - middle) < 29,
  });
  onHead(`eyes-${config.eyes}-${who}`, { second: colorOf("eyeColor"), relief: true });
  if (makeups[config.makeup]) onHead(`makeup-${config.makeup}`, { tint: makeups[config.makeup] });
  onHead(`nose-${config.nose}-${who}`, { relief: true });
  const lips = mix([skin[0] * 0.87, skin[1] * 0.72, skin[2] * 0.68], [176, 72, 66], 0.06);
  onHead(`mouth-${config.mouth}-${who}`, {
    relief: true,
    tint: lipsticks[config.makeup] ?? lips,
    where: chinBeards.includes(config.beard) ? (_, y) => y < 198 : undefined,
  });
  if (worn("beard")) {
    // Darker than the hair, or it would be lost on the skin.
    const dark = 0.1 + Math.max(0, luminance(hairColor) - 0.35) * 0.8;
    onHead(`beard-${config.beard}`, { tint: mix(hairColor, [50, 28, 14], dark), hair: true });
  }
  if (worn("brows")) {
    // Darker than light hair, and dark enough for dark skin.
    const dark =
      Math.max(0.25, Math.min(0.72, (luminance(hairColor) - 0.1) * 1.5)) +
      Math.max(0, 0.4 - luminance(skin));
    onHead(`brows-${config.brows}-${who}`, {
      tint: mix(hairColor, [40, 21, 12], dark),
      hair: true,
    });
  }
  if (worn("detail")) {
    const tints: Record<string, Rgb> = {
      freckles,
      blush: [222, 72, 66],
      vitiligo: mix(skin, [255, 230, 212], 0.62),
    };
    onHead(`detail-${config.detail}`, { tint: tints[config.detail] });
  }
  if (worn("hair") && !hatsOverHair.includes(config.headwear)) {
    // A high ponytail does not fit under a hat, so it is worn low.
    const low =
      config.hair === "highPonytail" && worn("headwear") && !openHats.includes(config.headwear);
    onHead(low ? "hair-ponytail" : `hair-${config.hair}`, {
      tint: hairColor,
      // The lighter ends.
      second: mix(hairColor, [226, 142, 66], 0.55),
      hair: true,
      shadow: 0.22,
      stretch: (y) => between(1, cheek, (y - 150) / 25),
    });
  }
  if (worn("glasses")) {
    onHead(`glasses-${config.glasses}`, {
      tint: lenses[config.glasses],
      // Long hair covers the arms of the glasses.
      where: woman ? (x) => Math.abs(x - middle) < 32 : undefined,
    });
  }
  if (worn("ears")) onHead(`ears-${config.ears}`);
  if (worn("headwear")) {
    const color = colorOf("headwearColor");
    const hat = `hat-${config.headwear}`;
    if (![...openHats, ...hatsOverHair].includes(config.headwear)) {
      onHead(hat, {
        hat: config.headwear === "capBack" ? "open at the back" : "closed",
      });
      const short = avatarOptions.hair.find(({ id }) => id === config.hair)?.group === "short";
      if (short && !cropped.includes(config.hair)) {
        const curly = curlyShort.includes(config.hair);
        onHead(curly ? "hair-underCurls" : "hair-underShort", {
          tint: hairColor,
          hair: true,
        });
      }
    }
    onHead(hat, { tint: color, shadow: 0.28 });
    if (["cap", "snapback"].includes(config.headwear)) {
      onHead(`logo-${config.headwear}`, {
        tint: config.headwear === "snapback" ? [30, 28, 28] : lettering(color),
      });
    }
  }
  if (inFront) hand();
  return layers;
}

/** Whether the hat hides a pixel. Hair that is wider than the hat falls down from its sides. */
function hiddenBy({ pixels, top, bottom }: Sprite, hat: NonNullable<Layer["hat"]>) {
  const highest = new Int16Array(width).fill(-1);
  const lowest = new Int16Array(width).fill(-1);
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixels[y * width + x]) continue;
      if (highest[x] < 0) highest[x] = y;
      lowest[x] = y;
    }
  }
  // The top of a chef hat is wider than its brim.
  const brim = Math.max(...lowest.subarray(middle - 30, middle + 30)) - 24;
  const first = lowest.findIndex((row) => row >= brim);
  const last = lowest.findLastIndex((row) => row >= brim);
  return (x: number, y: number) => {
    const column = Math.max(first, Math.min(last, x));
    const opening = hat === "open at the back" && Math.abs(x - middle) < 24;
    const beside = Math.abs(x - column);
    return (
      y <
      (opening
        ? highest[column] + 4
        : lowest[column] - 3 + Math.min(Math.floor(beside / 4) * 6, 36))
    );
  };
}

/** The highest row where the front of a top ends. */
function hemOf({ pixels, bottom }: Sprite) {
  let hem = bottom;
  for (let x = middle - 40; x < middle + 40; x++) {
    let row = bottom;
    while (row > 0 && !pixels[row * width + x]) row--;
    hem = Math.min(hem, row);
  }
  return hem;
}

function visibleLayers(config: AvatarConfig, view: AvatarView, brand: Rgb) {
  const { y, height } = avatarViews[view];
  return layersFor(config, brand).filter(
    ({ part }) => (part !== "head" || y < 250) && (part !== "legs" || y + height > 290),
  );
}

/** The files in assets/avatar that drawAvatar needs. */
export function avatarSprites(config: AvatarConfig, view: AvatarView) {
  return visibleLayers(config, view, [0, 0, 0]).map(({ sprite }) => sprite);
}

/** RGBA pixels of the full canvas, transparent around the figure. Only the view is drawn. */
export function drawAvatar(
  config: AvatarConfig,
  view: AvatarView,
  brand: Rgb,
  sprites: Map<string, Sprite>,
) {
  const { y, height } = avatarViews[view];
  const picture = new Picture(y, y + height);
  const layers = visibleLayers(config, view, brand);
  const topLayer = layers.find(({ sprite }) => sprite.startsWith("top-"));
  const top = topLayer && sprites.get(topLayer.sprite);
  const hem = top ? hemOf(top) : 0;
  // How far the top, or the bare waist below it, reaches there without the arms.
  const hemRow = top?.pixels.subarray((hem - 1) * width, hem * width) ?? new Uint8Array(width);
  const isTop = (column: number) =>
    hemRow[column] > 0 && isSkin(hemRow[column]) === isSkin(hemRow[middle]);
  let [left, right] = [middle, middle];
  while (isTop(left - 1)) left--;
  while (isTop(right + 1)) right++;
  // One side can end in an arm, or in the narrow tip of a shirt that is tucked in.
  const hemReach = Math.max(44, Math.min(middle - left, right - middle));
  // A shirt that is tucked in ends at the waistband.
  const waist = config.top === "tucked" ? waistbandOf(config) : hem - 3;
  const hemScale = topLayer?.stretch?.(hem) ?? 1;
  for (const { sprite: name, hat, ...options } of layers) {
    const sprite = sprites.get(name);
    if (!sprite) continue;
    // The waistband does not stick out beside a narrow top.
    if (name.startsWith("bottom-"))
      options.where = (x, row) => {
        const column = drawnColumn(x, hemScale);
        const beside = Math.abs(column - middle) - hemReach;
        return row >= waist && beside <= Math.max(0, Math.floor((row - waist - 11) / 6) * 3);
      };
    if (hat) {
      picture.erase(hiddenBy(sprite, hat));
      continue;
    }
    picture.draw(sprite, { ...options, settle: /^(top|bottom|apron|hair|legs)/.test(name) });
    // The hair behind the neck shows through the gaps in the hair in front.
    if (options.tint && name === `hair-${config.hair}`)
      picture.fillGaps(
        130,
        300,
        240,
        [0.34, 0.5, 0.42].map((light) => shadeHair(options.tint!, light)),
      );
  }
  // Pinholes where a hand meets a hem, or a leg meets a shoe.
  picture.fillGaps(370, 610, 80);
  picture.softenOutline();
  picture.center();
  picture.wallShadow();
  return picture.pixels;
}
