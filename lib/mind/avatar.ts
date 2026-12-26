// The avatar is a set of layers on a 16x16 grid. Each layer is a list of rows, and each
// letter picks a color from the palette. Swap the grids when the final artwork arrives.
export type AvatarConfig = {
  skin: string;
  hair: string;
  hairColor: string;
  face: string;
  outfit: string;
  accessory: string;
};

type Option = { id: string; label: string };

export const avatarOptions = {
  skin: [
    { id: "porcelain", label: "Meget lys" },
    { id: "light", label: "Lys" },
    { id: "golden", label: "Gylden" },
    { id: "tan", label: "Mellem" },
    { id: "brown", label: "Brun" },
    { id: "deep", label: "Mørk" },
  ],
  hair: [
    { id: "short", label: "Kort" },
    { id: "bob", label: "Page" },
    { id: "long", label: "Langt" },
    { id: "bun", label: "Knold" },
    { id: "curls", label: "Krøller" },
    { id: "none", label: "Intet hår" },
  ],
  hairColor: [
    { id: "black", label: "Sort" },
    { id: "brown", label: "Brun" },
    { id: "copper", label: "Rød" },
    { id: "blonde", label: "Blond" },
    { id: "grey", label: "Grå" },
    { id: "blue", label: "Blå" },
  ],
  face: [
    { id: "smile", label: "Smil" },
    { id: "calm", label: "Rolig" },
    { id: "wink", label: "Blink" },
    { id: "beard", label: "Skæg" },
  ],
  outfit: [
    { id: "uniform", label: "Uniform" },
    { id: "apron", label: "Forklæde" },
    { id: "hoodie", label: "Hættetrøje" },
  ],
  accessory: [
    { id: "bucketHat", label: "Bøllehat" },
    { id: "cap", label: "Kasket" },
    { id: "scarf", label: "Tørklæde" },
    { id: "glasses", label: "Briller" },
    { id: "headphones", label: "Høretelefoner" },
    { id: "none", label: "Ingen" },
  ],
} satisfies Record<keyof AvatarConfig, readonly Option[]>;

export const defaultAvatar: AvatarConfig = {
  skin: "golden",
  hair: "short",
  hairColor: "brown",
  face: "smile",
  outfit: "uniform",
  accessory: "bucketHat",
};

export function isAvatar(config: AvatarConfig) {
  return (Object.keys(avatarOptions) as (keyof AvatarConfig)[]).every((key) =>
    avatarOptions[key].some((option) => option.id === config[key]),
  );
}

const skinColors: Record<string, [string, string]> = {
  porcelain: ["#fbe3d3", "#e9c4ae"],
  light: ["#f4cfae", "#dcab86"],
  golden: ["#e3b27f", "#c6905c"],
  tan: ["#c58c5c", "#a56d40"],
  brown: ["#8f5b38", "#734425"],
  deep: ["#5b3826", "#432617"],
};

const hairColors: Record<string, [string, string]> = {
  black: ["#23201f", "#0f0e0e"],
  brown: ["#5b3a25", "#432817"],
  copper: ["#b3542a", "#8d3d1b"],
  blonde: ["#e0b65b", "#c2963b"],
  grey: ["#b9bbc0", "#92959c"],
  blue: ["#3a5bff", "#2338c9"],
};

const blank = "................";
const body = [
  blank,
  blank,
  blank,
  "....ssssssss....",
  "....ssssssss....",
  "...ssssssssss...",
  "...ssssssssss...",
  "...ssssssssss...",
  "....ssssssss....",
  "....ssssssss....",
  ".....ssssss.....",
  "......tttt......",
  "......tttt......",
];

const faces: Record<string, string[]> = {
  smile: [
    ...Array<string>(6).fill(blank),
    ".....k....k.....",
    blank,
    "......r..r......",
    ".......rr.......",
  ],
  calm: [...Array<string>(6).fill(blank), ".....k....k.....", blank, ".......rr......."],
  wink: [
    ...Array<string>(6).fill(blank),
    ".....k...kk.....",
    blank,
    "......r..r......",
    ".......rr.......",
  ],
  beard: [
    ...Array<string>(6).fill(blank),
    ".....k....k.....",
    "....h......h....",
    "....hhhrrhhh....",
    "....hhhhhhhh....",
    ".....hhhhhh.....",
  ],
};

const hairs: Record<string, string[]> = {
  none: [],
  short: [
    blank,
    "....hhhhhhhh....",
    "...hhhhhhhhhh...",
    "...hhhhhhhhhh...",
    "...hh......hh...",
    "...h........h...",
  ],
  bob: [
    blank,
    "....hhhhhhhh....",
    "...hhhhhhhhhh...",
    "..hhhhhhhhhhhh..",
    "..hhh......hhh..",
    "..hh........hh..",
    "..hh........hh..",
    "..hh........hh..",
    "..hhh......hhh..",
    "...hh......hh...",
  ],
  long: [
    blank,
    "....hhhhhhhh....",
    "...hhhhhhhhhh...",
    "..hhhhhhhhhhhh..",
    "..hhh......hhh..",
    "..hh........hh..",
    "..hh........hh..",
    "..hh........hh..",
    "..hhh......hhh..",
    "..hhh......hhh..",
    "..hhhh....hhhh..",
    "..hhhh....hhhh..",
    "..hhh......hhh..",
  ],
  bun: [
    "......hhhh......",
    ".....hhhhhh.....",
    "....hhhhhhhh....",
    "...hhhhhhhhhh...",
    "...hh......hh...",
    "...h........h...",
  ],
  curls: [
    "....hh.hh.hh....",
    "..hhhhhhhhhhhh..",
    ".hhhhhhhhhhhhhh.",
    ".hhhhhhhhhhhhhh.",
    "..hhh......hhh..",
    ".hhh........hhh.",
    ".hh..........hh.",
    "..hh........hh..",
    "..hh........hh..",
  ],
};

const outfits: Record<string, string[]> = {
  uniform: [
    ...Array<string>(12).fill(blank),
    "....bbb..bbb....",
    "..bbbbbbbbbbbb..",
    ".bbbbbbbbwwbbbb.",
    ".bbbbbbbbbbbbbb.",
  ],
  apron: [
    ...Array<string>(12).fill(blank),
    "....www..www....",
    "..wwwbwwwwbwww..",
    ".wwwwbbbbbbwwww.",
    ".wwwwbbbbbbwwww.",
  ],
  hoodie: [
    ...Array<string>(12).fill(blank),
    "...ggkk..kkgg...",
    "..gggggwwggggg..",
    ".ggggggwwgggggg.",
    ".gggggggggggggg.",
  ],
};

const accessories: Record<string, string[]> = {
  none: [],
  bucketHat: [
    ".....bbbbbb.....",
    "....bbbbbbbb....",
    "....bbbwwbbb....",
    "...bbbbbbbbbb...",
    "..dddddddddddd..",
    ".dd..........dd.",
  ],
  cap: [blank, ".....bbbbbb.....", "....bbbwwbbb....", "...bbbbbbbbbb...", "...ddddddddddddd"],
  scarf: [
    blank,
    "....bbbbbbbb....",
    "...bbbbbbbbbb...",
    "..bbbbbbbbbbbb..",
    "..bbbd....dbbb..",
    "..bbd......dbb..",
    "..bb........bb..",
    "..bb........bb..",
    "..bbb......bbb..",
    "...bbb....bbb...",
    "...bbbbddbbbb...",
    "....bbbbbbbb....",
    "...dbbbbbbbbd...",
  ],
  glasses: [
    ...Array<string>(5).fill(blank),
    "...kkkkkkkkkk...",
    "....kwk..kwk....",
    "....kkk..kkk....",
  ],
  headphones: [
    "....kkkkkkkk....",
    "...k........k...",
    "..k..........k..",
    "..k..........k..",
    "..k..........k..",
    ".bbb........bbb.",
    ".bbb........bbb.",
    ".bbb........bbb.",
  ],
};

export type AvatarPixel = { x: number; y: number; color: string; shaded: boolean };

/** The pixels to draw, bottom layer first. "currentColor" is the organization's color. */
export function avatarPixels(config: AvatarConfig): AvatarPixel[] {
  const [skin, skinShade] = skinColors[config.skin] ?? skinColors.golden;
  const [hair] = hairColors[config.hairColor] ?? hairColors.brown;
  const colors: Record<string, string> = {
    s: skin,
    t: skinShade,
    h: hair,
    k: "#161616",
    r: "#9c3b34",
    w: "#ffffff",
    g: "#4a4d55",
    b: "currentColor",
    d: "currentColor",
  };
  // Hats and scarves cover the hair, apart from hair that falls below them.
  const covered =
    config.accessory === "scarf"
      ? 16
      : config.accessory === "bucketHat" || config.accessory === "cap"
        ? 4
        : 0;
  const hairLayer = (hairs[config.hair] ?? []).map((row, y) => (y < covered ? blank : row));
  const grid = new Map<string, AvatarPixel>();
  for (const layer of [
    body,
    faces[config.face] ?? faces.smile,
    outfits[config.outfit] ?? outfits.uniform,
    hairLayer,
    accessories[config.accessory] ?? [],
  ]) {
    layer.forEach((row, y) => {
      [...row].forEach((letter, x) => {
        const color = colors[letter];
        if (color) grid.set(`${x},${y}`, { x, y, color, shaded: letter === "d" });
      });
    });
  }
  return [...grid.values()];
}
