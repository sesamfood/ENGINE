// What a user can choose in the avatar builder. lib/mind/avatar-art.ts draws the choices.
type Option = {
  id: string;
  label: string;
  /** Set on color choices. "brand" is the organization's own color. */
  color?: string;
};

const colors = [
  { id: "black", label: "Sort", color: "#1c1b19" },
  { id: "charcoal", label: "Koksgrå", color: "#43464c" },
  { id: "grey", label: "Grå", color: "#9a9da3" },
  { id: "white", label: "Hvid", color: "#f2f0ea" },
  { id: "cream", label: "Creme", color: "#e6d7b8" },
  { id: "sand", label: "Sand", color: "#c3a37a" },
  { id: "brown", label: "Brun", color: "#96652f" },
  { id: "darkBrown", label: "Mørkebrun", color: "#4f3322" },
  { id: "red", label: "Rød", color: "#c5302c" },
  { id: "burgundy", label: "Bordeaux", color: "#6f1f2e" },
  { id: "orange", label: "Orange", color: "#e0752a" },
  { id: "yellow", label: "Gul", color: "#e8b93a" },
  { id: "olive", label: "Oliven", color: "#6d6e3a" },
  { id: "green", label: "Grøn", color: "#2f7a4a" },
  { id: "teal", label: "Petrol", color: "#23707a" },
  { id: "lightBlue", label: "Lyseblå", color: "#8db8dc" },
  { id: "denim", label: "Denim", color: "#41618c" },
  { id: "navy", label: "Marineblå", color: "#1b2536" },
  { id: "purple", label: "Lilla", color: "#6c4a9c" },
  { id: "pink", label: "Lyserød", color: "#e59ab0" },
  { id: "brand", label: "Firmafarve", color: "brand" },
] satisfies Option[];

export const avatarOptions = {
  background: [
    { id: "light", label: "Lysegrå", color: "#ebebeb" },
    { id: "white", label: "Hvid", color: "#ffffff" },
    { id: "sand", label: "Sand", color: "#eadfc9" },
    { id: "yellow", label: "Gul", color: "#f6dc8c" },
    { id: "peach", label: "Fersken", color: "#f5c9ac" },
    { id: "pink", label: "Lyserød", color: "#f2cdd8" },
    { id: "lilac", label: "Lavendel", color: "#d9d0f0" },
    { id: "sky", label: "Himmelblå", color: "#c6dff0" },
    { id: "mint", label: "Mint", color: "#c9e6d5" },
    { id: "charcoal", label: "Koksgrå", color: "#4a4d55" },
    { id: "brand", label: "Firmafarve", color: "brand" },
  ],
  skin: [
    { id: "porcelain", label: "Porcelæn", color: "#f6d9c6" },
    { id: "light", label: "Lys", color: "#efc3a0" },
    { id: "rosy", label: "Rosa", color: "#eab094" },
    { id: "golden", label: "Gylden", color: "#e0a571" },
    { id: "sun", label: "Solbrændt", color: "#d7854c" },
    { id: "olive", label: "Oliven", color: "#c49a64" },
    { id: "tan", label: "Mellem", color: "#bb7c4a" },
    { id: "caramel", label: "Karamel", color: "#a5683a" },
    { id: "brown", label: "Brun", color: "#8a5533" },
    { id: "chestnut", label: "Kastanje", color: "#6f4128" },
    { id: "deep", label: "Mørk", color: "#56331f" },
    { id: "ebony", label: "Ibenholt", color: "#3c241a" },
  ],
  build: [
    { id: "regular", label: "Normal" },
    { id: "slim", label: "Slank" },
    { id: "curvy", label: "Kurvet" },
    { id: "broad", label: "Bred" },
    { id: "heavy", label: "Kraftig" },
  ],
  tattoo: [
    { id: "none", label: "Ingen" },
    { id: "sleeves", label: "Begge arme" },
    { id: "sleeve", label: "Én arm" },
    { id: "bands", label: "Armbånd" },
    { id: "small", label: "Små motiver" },
    { id: "neck", label: "Hals" },
  ],
  face: [
    { id: "oval", label: "Oval" },
    { id: "round", label: "Rund" },
    { id: "square", label: "Kantet" },
    { id: "narrow", label: "Smal" },
  ],
  eyes: [
    { id: "normal", label: "Åbne" },
    { id: "big", label: "Store" },
    { id: "almond", label: "Mandelform" },
    { id: "lashes", label: "Lange vipper" },
    { id: "narrow", label: "Smalle" },
    { id: "sleepy", label: "Søvnige" },
    { id: "happy", label: "Glade" },
    { id: "wink", label: "Blink" },
    { id: "closed", label: "Lukkede" },
  ],
  eyeColor: [
    { id: "brown", label: "Brun", color: "#6b4023" },
    { id: "dark", label: "Mørkebrun", color: "#2e1b12" },
    { id: "hazel", label: "Nøddebrun", color: "#947036" },
    { id: "amber", label: "Rav", color: "#c08428" },
    { id: "green", label: "Grøn", color: "#4d8250" },
    { id: "blue", label: "Blå", color: "#4778b8" },
    { id: "ice", label: "Isblå", color: "#8ab6d4" },
    { id: "grey", label: "Grå", color: "#7c858e" },
  ],
  brows: [
    { id: "natural", label: "Naturlige" },
    { id: "thick", label: "Kraftige" },
    { id: "thin", label: "Tynde" },
    { id: "arched", label: "Buede" },
    { id: "straight", label: "Lige" },
    { id: "bold", label: "Bestemte" },
    { id: "slit", label: "Med snit" },
    { id: "none", label: "Ingen" },
  ],
  nose: [
    { id: "regular", label: "Normal" },
    { id: "small", label: "Lille" },
    { id: "wide", label: "Bred" },
    { id: "long", label: "Lang" },
    { id: "round", label: "Rund" },
  ],
  mouth: [
    { id: "grin", label: "Stort smil" },
    { id: "smile", label: "Smil" },
    { id: "laugh", label: "Griner" },
    { id: "smirk", label: "Skævt smil" },
    { id: "calm", label: "Rolig" },
    { id: "full", label: "Fyldige læber" },
    { id: "surprised", label: "Overrasket" },
    { id: "tongue", label: "Tungen ude" },
  ],
  makeup: [
    { id: "none", label: "Ingen" },
    { id: "red", label: "Rød læbestift" },
    { id: "pink", label: "Lyserød læbestift" },
    { id: "plum", label: "Mørk læbestift" },
    { id: "eyeliner", label: "Eyeliner" },
    { id: "shadow", label: "Øjenskygge" },
    { id: "glam", label: "Festmakeup" },
  ],
  detail: [
    { id: "none", label: "Ingen" },
    { id: "freckles", label: "Fregner" },
    { id: "blush", label: "Røde kinder" },
    { id: "mole", label: "Skønhedsplet" },
    { id: "dimples", label: "Smilehuller" },
    { id: "lines", label: "Smilerynker" },
    { id: "scar", label: "Ar" },
    { id: "vitiligo", label: "Vitiligo" },
    { id: "noseRing", label: "Næsering" },
    { id: "browRing", label: "Brynpiercing" },
    { id: "plaster", label: "Plaster" },
  ],
  hair: [
    { id: "short", label: "Kort" },
    { id: "sidePart", label: "Sideskilning" },
    { id: "quiff", label: "Opsat pandehår" },
    { id: "slick", label: "Tilbagestrøget" },
    { id: "messy", label: "Pjusket" },
    { id: "undercut", label: "Undercut" },
    { id: "buzz", label: "Karseklippet" },
    { id: "receding", label: "Høje tindinger" },
    { id: "crown", label: "Tynd på toppen" },
    { id: "none", label: "Skaldet" },
    { id: "curls", label: "Krøller" },
    { id: "coils", label: "Tætte krøller" },
    { id: "afro", label: "Afro" },
    { id: "cornrows", label: "Cornrows" },
    { id: "dreads", label: "Dreadlocks" },
    { id: "mohawk", label: "Hanekam" },
    { id: "mullet", label: "Mullet" },
    { id: "pixie", label: "Pixie" },
    { id: "bob", label: "Page" },
    { id: "bangs", label: "Page med pandehår" },
    { id: "long", label: "Langt glat" },
    { id: "wavy", label: "Langt bølget" },
    { id: "longCurls", label: "Lange krøller" },
    { id: "ponytail", label: "Hestehale" },
    { id: "bun", label: "Knold" },
    { id: "spaceBuns", label: "To knolde" },
    { id: "braids", label: "Fletninger" },
  ],
  hairColor: [
    { id: "black", label: "Sort", color: "#25201e" },
    { id: "darkBrown", label: "Mørkebrun", color: "#432a1c" },
    { id: "brown", label: "Brun", color: "#6a4327" },
    { id: "lightBrown", label: "Lysebrun", color: "#96683c" },
    { id: "golden", label: "Gyldenblond", color: "#c17a38" },
    { id: "blonde", label: "Blond", color: "#dcb25e" },
    { id: "platinum", label: "Platin", color: "#ebdfc0" },
    { id: "copper", label: "Rød", color: "#b0491f" },
    { id: "auburn", label: "Kastanje", color: "#76301f" },
    { id: "grey", label: "Grå", color: "#94969a" },
    { id: "silver", label: "Hvid", color: "#d9dadb" },
    { id: "pink", label: "Pink", color: "#e0709c" },
    { id: "purple", label: "Lilla", color: "#7a4fae" },
    { id: "blue", label: "Blå", color: "#3560cf" },
    { id: "green", label: "Grøn", color: "#3f9060" },
  ],
  beard: [
    { id: "none", label: "Intet" },
    { id: "stubble", label: "Skægstubbe" },
    { id: "short", label: "Kort skæg" },
    { id: "full", label: "Fuldskæg" },
    { id: "long", label: "Langt skæg" },
    { id: "moustache", label: "Overskæg" },
    { id: "handlebar", label: "Snoet overskæg" },
    { id: "goatee", label: "Fipskæg" },
    { id: "circle", label: "Rundskæg" },
    { id: "chinstrap", label: "Kæbeskæg" },
  ],
  // Every top carries the SESAM logo.
  top: [
    { id: "tee", label: "SESAM. T-shirt" },
    { id: "woodbird", label: "SESAM x Woodbird" },
    { id: "longSleeve", label: "Langærmet" },
    { id: "tank", label: "Tanktop" },
    { id: "polo", label: "Polo" },
    { id: "sweatshirt", label: "Sweatshirt" },
    { id: "hoodie", label: "Hættetrøje" },
    { id: "chef", label: "Kokkejakke" },
  ],
  topColor: colors,
  // The three colors the Woodbird t-shirt is sold in.
  woodbirdColor: [
    { id: "white", label: "Hvid", color: "#f4f3ef" },
    { id: "black", label: "Sort", color: "#1c1b19" },
    { id: "blue", label: "Koboltblå", color: "#0b4fc4" },
  ],
  print: [
    { id: "large", label: "Stort logo" },
    { id: "small", label: "Lille logo" },
  ],
  apron: [
    { id: "none", label: "Intet" },
    { id: "bib", label: "Forklæde" },
    { id: "waist", label: "Kort forklæde" },
  ],
  apronColor: colors,
  bottom: [
    { id: "baggy", label: "Løse jeans" },
    { id: "straight", label: "Lige bukser" },
    { id: "slim", label: "Smalle bukser" },
    { id: "cargo", label: "Cargobukser" },
    { id: "joggers", label: "Joggingbukser" },
    { id: "chef", label: "Kokkebukser" },
    { id: "shorts", label: "Shorts" },
    { id: "skirt", label: "Nederdel" },
    { id: "longSkirt", label: "Lang nederdel" },
  ],
  bottomColor: colors,
  shoes: [
    { id: "suede", label: "Ruskindssko" },
    { id: "sneakers", label: "Sneakers" },
    { id: "highTops", label: "Høje sneakers" },
    { id: "boots", label: "Støvler" },
    { id: "clogs", label: "Træsko" },
    { id: "loafers", label: "Loafers" },
    { id: "sandals", label: "Sandaler" },
  ],
  shoeColor: colors,
  headwear: [
    { id: "none", label: "Ingen" },
    { id: "bucketHat", label: "Bøllehat" },
    { id: "cap", label: "Kasket" },
    { id: "capBack", label: "Omvendt kasket" },
    { id: "beanie", label: "Hue" },
    { id: "headband", label: "Pandebånd" },
    { id: "bandana", label: "Bandana" },
    { id: "chefHat", label: "Kokkehue" },
    { id: "hijab", label: "Tørklæde" },
    { id: "turban", label: "Turban" },
    { id: "santa", label: "Nissehue" },
  ],
  headwearColor: colors,
  glasses: [
    { id: "none", label: "Ingen" },
    { id: "round", label: "Runde" },
    { id: "square", label: "Firkantede" },
    { id: "thin", label: "Tynde" },
    { id: "cat", label: "Cat-eye" },
    { id: "sun", label: "Solbriller" },
    { id: "aviator", label: "Pilotbriller" },
    { id: "blue", label: "Farvede glas" },
  ],
  ears: [
    { id: "none", label: "Ingen" },
    { id: "studs", label: "Ørestikker" },
    { id: "hoops", label: "Creoler" },
    { id: "pearls", label: "Perler" },
    { id: "earbuds", label: "Earbuds" },
    { id: "headphones", label: "Høretelefoner" },
  ],
  neck: [
    { id: "none", label: "Ingen" },
    { id: "chain", label: "Guldkæde" },
    { id: "pendant", label: "Vedhæng" },
    { id: "pearls", label: "Perlekæde" },
    { id: "neckerchief", label: "Halstørklæde" },
    { id: "scarf", label: "Vintertørklæde" },
    { id: "bowTie", label: "Butterfly" },
    { id: "lanyard", label: "Nøglesnor" },
  ],
  wrist: [
    { id: "none", label: "Ingen" },
    { id: "watch", label: "Ur" },
    { id: "gold", label: "Guldarmbånd" },
    { id: "beads", label: "Perlearmbånd" },
    { id: "sweatband", label: "Svedbånd" },
  ],
  hand: [
    { id: "none", label: "Ingenting" },
    { id: "bowl", label: "Bowl" },
    { id: "coffee", label: "Kaffe" },
    { id: "bag", label: "Takeaway-pose" },
    { id: "spatula", label: "Paletkniv" },
    { id: "ladle", label: "Suppeske" },
    { id: "phone", label: "Telefon" },
    { id: "skateboard", label: "Skateboard" },
    { id: "flowers", label: "Blomster" },
  ],
} satisfies Record<string, Option[]>;

export type AvatarPart = keyof typeof avatarOptions;
export type AvatarConfig = Record<AvatarPart, string>;
/** Avatars saved before a part existed lack it, so read them through avatarFrom. */
export type StoredAvatar = Record<string, string>;

/** Tops with room for the large logo. The others have a fixed one. */
export const printableTops = ["tee", "longSleeve", "tank", "sweatshirt", "hoodie"];

/** Tops that cover tattoos on the arms. */
export const longSleevedTops = ["longSleeve", "sweatshirt", "hoodie", "chef"];

const partNames = Object.keys(avatarOptions) as AvatarPart[];

export const defaultAvatar: AvatarConfig = {
  background: "light",
  skin: "golden",
  build: "regular",
  tattoo: "none",
  face: "oval",
  eyes: "normal",
  eyeColor: "brown",
  brows: "natural",
  nose: "regular",
  mouth: "smile",
  makeup: "none",
  detail: "none",
  hair: "short",
  hairColor: "brown",
  beard: "none",
  top: "tee",
  topColor: "black",
  woodbirdColor: "white",
  print: "large",
  apron: "none",
  apronColor: "brand",
  bottom: "baggy",
  bottomColor: "navy",
  shoes: "suede",
  shoeColor: "brown",
  headwear: "none",
  headwearColor: "brand",
  glasses: "none",
  ears: "none",
  neck: "none",
  wrist: "none",
  hand: "none",
};

function isOption(part: AvatarPart, id: string | undefined) {
  return avatarOptions[part].some((option) => option.id === id);
}

export function isAvatar(config: StoredAvatar) {
  return (
    Object.keys(config).length === partNames.length &&
    partNames.every((part) => isOption(part, config[part]))
  );
}

/** The first builder had six parts. These are its choices that now live in another part. */
const legacyChoices: Record<string, Record<string, Partial<AvatarConfig>>> = {
  face: {
    calm: { mouth: "calm" },
    wink: { eyes: "wink" },
    beard: { beard: "full" },
  },
  outfit: { apron: { apron: "bib" }, hoodie: { top: "hoodie", topColor: "charcoal" } },
  accessory: {
    bucketHat: { headwear: "bucketHat" },
    cap: { headwear: "cap" },
    scarf: { headwear: "hijab" },
    glasses: { glasses: "square" },
    headphones: { ears: "headphones" },
  },
};

export function avatarFrom(stored: StoredAvatar | null): AvatarConfig {
  const config = { ...defaultAvatar };
  if (!stored) return config;
  for (const [part, choices] of Object.entries(legacyChoices)) {
    Object.assign(config, choices[stored[part]]);
  }
  for (const part of partNames) {
    if (isOption(part, stored[part])) config[part] = stored[part];
  }
  return config;
}

const plainChoices: AvatarPart[] = [
  "tattoo",
  "makeup",
  "detail",
  "beard",
  "apron",
  "headwear",
  "glasses",
  "ears",
  "neck",
  "wrist",
  "hand",
];

/** Extras are left out two times in three, so a random avatar isn't wearing everything. */
export function randomAvatar(): AvatarConfig {
  const config = { ...defaultAvatar };
  for (const part of partNames) {
    const options = avatarOptions[part];
    config[part] =
      plainChoices.includes(part) && Math.random() < 2 / 3
        ? "none"
        : options[Math.floor(Math.random() * options.length)].id;
  }
  return config;
}
