// What a user can choose in the avatar builder. lib/family/avatar-art.ts draws the choices.
// The things in the hand look like the products in ENGINE.
type Option = {
  id: string;
  label: string;
  /** Set on color choices. "brand" is the organization's own color. */
  color?: string;
  /** Splits a part with many choices under several headings in the builder. */
  group?: string;
};

const colors = [
  { id: "black", label: "Sort", color: "#221f1e" },
  { id: "charcoal", label: "Koksgrå", color: "#3b3c40" },
  { id: "grey", label: "Grå", color: "#9a9da3" },
  { id: "white", label: "Hvid", color: "#efe4d4" },
  { id: "cream", label: "Creme", color: "#e0caa5" },
  { id: "sand", label: "Sand", color: "#c3a37a" },
  { id: "brown", label: "Brun", color: "#8a5f33" },
  { id: "darkBrown", label: "Mørkebrun", color: "#4f3322" },
  { id: "red", label: "Rød", color: "#c5302c" },
  { id: "burgundy", label: "Bordeaux", color: "#6f1f2e" },
  { id: "orange", label: "Orange", color: "#e0752a" },
  { id: "yellow", label: "Gul", color: "#e8b93a" },
  { id: "olive", label: "Oliven", color: "#5a5234" },
  { id: "green", label: "Grøn", color: "#2f7a4a" },
  { id: "teal", label: "Petrol", color: "#23707a" },
  { id: "lightBlue", label: "Lyseblå", color: "#8db8dc" },
  { id: "royal", label: "Kongeblå", color: "#161c86" },
  { id: "denim", label: "Denim", color: "#465361" },
  { id: "navy", label: "Marineblå", color: "#1f232c" },
  { id: "purple", label: "Lilla", color: "#6c4a9c" },
  { id: "pink", label: "Lyserød", color: "#e59ab0" },
  { id: "brand", label: "Firmafarve", color: "brand" },
] satisfies Option[];

const wrists: Option[] = [
  { id: "none", label: "Ingen" },
  { id: "watch", label: "Ur" },
  { id: "smartwatch", label: "Smartwatch" },
  { id: "gold", label: "Guldarmbånd" },
  { id: "silver", label: "Sølvarmbånd" },
  { id: "bangles", label: "Armringe" },
  { id: "beads", label: "Perlearmbånd" },
  { id: "festival", label: "Festivalarmbånd" },
  { id: "sweatband", label: "Svedbånd" },
];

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
    { id: "golden", label: "Gylden", color: "#e5a367" },
    { id: "sun", label: "Solbrændt", color: "#d7854c" },
    { id: "olive", label: "Oliven", color: "#c49a64" },
    { id: "tan", label: "Mellem", color: "#be7840" },
    { id: "caramel", label: "Karamel", color: "#a5683a" },
    { id: "brown", label: "Brun", color: "#98592f" },
    { id: "chestnut", label: "Kastanje", color: "#7a4827" },
    { id: "deep", label: "Mørk", color: "#663f27" },
    { id: "ebony", label: "Ibenholt", color: "#523324" },
  ],
  body: [
    { id: "man", label: "Mand" },
    { id: "woman", label: "Kvinde" },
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
    { id: "motifs", label: "Motiver på begge arme" },
    { id: "sleeve", label: "Én arm" },
    { id: "bands", label: "Armbånd" },
    { id: "small", label: "Små motiver" },
    { id: "star", label: "Stjerne" },
    { id: "flower", label: "Blomst" },
    { id: "fine", label: "Fine motiver" },
    { id: "neck", label: "Hals" },
    { id: "neckSleeves", label: "Hals og begge arme" },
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
    { id: "round", label: "Runde" },
    { id: "hooded", label: "Afslappede" },
    { id: "sleepy", label: "Søvnige" },
    { id: "happy", label: "Glade" },
    { id: "wink", label: "Blink" },
    { id: "closed", label: "Lukkede" },
  ],
  eyeColor: [
    { id: "brown", label: "Brun", color: "#6b4023" },
    { id: "dark", label: "Mørkebrun", color: "#2c2622" },
    { id: "hazel", label: "Nøddebrun", color: "#947036" },
    { id: "amber", label: "Rav", color: "#c08428" },
    { id: "green", label: "Grøn", color: "#4d8250" },
    { id: "blue", label: "Blå", color: "#34528a" },
    { id: "ice", label: "Isblå", color: "#8ab6d4" },
    { id: "grey", label: "Grå", color: "#7c858e" },
  ],
  brows: [
    { id: "natural", label: "Naturlige" },
    { id: "thick", label: "Kraftige" },
    { id: "thin", label: "Tynde" },
    { id: "arched", label: "Buede" },
    { id: "straight", label: "Lige" },
    { id: "soft", label: "Bløde" },
    { id: "bold", label: "Bestemte" },
    { id: "slit", label: "Med snit" },
    { id: "none", label: "Ingen" },
  ],
  nose: [
    { id: "regular", label: "Normal" },
    { id: "small", label: "Lille" },
    { id: "plain", label: "Enkel" },
    { id: "wide", label: "Bred" },
    { id: "long", label: "Lang" },
    { id: "round", label: "Rund" },
    { id: "hooked", label: "Kroget" },
    { id: "snub", label: "Opstopper" },
  ],
  mouth: [
    { id: "grin", label: "Stort smil" },
    { id: "smile", label: "Smil" },
    { id: "laugh", label: "Griner" },
    { id: "smirk", label: "Skævt smil" },
    { id: "calm", label: "Rolig" },
    { id: "plain", label: "Enkel" },
    { id: "full", label: "Fyldige læber" },
    { id: "pout", label: "Lille mund" },
    { id: "gap", label: "Mellemrum mellem tænderne" },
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
    { id: "blueShadow", label: "Blå øjenskygge" },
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
    { id: "septum", label: "Septum" },
    { id: "lipRing", label: "Læbepiercing" },
    { id: "browRing", label: "Brynpiercing" },
    { id: "plaster", label: "Plaster" },
  ],
  hair: [
    { id: "short", label: "Kort", group: "short" },
    { id: "sidePart", label: "Sideskilning", group: "short" },
    { id: "quiff", label: "Opsat pandehår", group: "short" },
    { id: "slick", label: "Tilbagestrøget", group: "short" },
    { id: "messy", label: "Pjusket", group: "short" },
    { id: "spiky", label: "Pigget", group: "short" },
    { id: "frenchCrop", label: "French crop", group: "short" },
    { id: "crewCut", label: "Crew cut", group: "short" },
    { id: "fade", label: "Fade", group: "short" },
    { id: "undercut", label: "Undercut", group: "short" },
    { id: "combOver", label: "Redt til siden", group: "short" },
    { id: "buzz", label: "Karseklippet", group: "short" },
    { id: "receding", label: "Høje tindinger", group: "short" },
    { id: "crown", label: "Tynd på toppen", group: "short" },
    { id: "none", label: "Skaldet", group: "short" },
    { id: "curls", label: "Krøller", group: "short" },
    { id: "coils", label: "Tætte krøller", group: "short" },
    { id: "twists", label: "Twists", group: "short" },
    { id: "highTop", label: "High top", group: "short" },
    { id: "cornrows", label: "Cornrows", group: "short" },
    { id: "mohawk", label: "Hanekam", group: "short" },
    { id: "pixie", label: "Pixie", group: "short" },
    { id: "curtains", label: "Midterskilning", group: "medium" },
    { id: "bowlCut", label: "Pottehår", group: "medium" },
    { id: "shaggy", label: "Halvlangt pjusket", group: "medium" },
    { id: "mullet", label: "Mullet", group: "medium" },
    { id: "wolfCut", label: "Wolf cut", group: "medium" },
    { id: "afro", label: "Afro", group: "medium" },
    { id: "bob", label: "Page", group: "medium" },
    { id: "bangs", label: "Page med pandehår", group: "medium" },
    { id: "asymmetric", label: "Skæv page", group: "medium" },
    { id: "curlyBob", label: "Krøllet page", group: "medium" },
    { id: "wavyMid", label: "Halvlangt bølget", group: "medium" },
    { id: "sideSwept", label: "Redt over i siden", group: "medium" },
    { id: "shoulder", label: "Skulderlangt", group: "medium" },
    { id: "dreads", label: "Dreadlocks", group: "medium" },
    { id: "long", label: "Langt glat", group: "long" },
    { id: "longBangs", label: "Langt med pandehår", group: "long" },
    { id: "wavy", label: "Langt bølget", group: "long" },
    { id: "longCurls", label: "Lange krøller", group: "long" },
    { id: "sweptWaves", label: "Langt med skilning", group: "long" },
    { id: "boxBraids", label: "Box braids", group: "long" },
    { id: "halfUp", label: "Halvt opsat", group: "long" },
    { id: "ponytail", label: "Hestehale", group: "long" },
    { id: "highPonytail", label: "Høj hestehale", group: "long" },
    { id: "pigtails", label: "Rottehaler", group: "long" },
    { id: "braids", label: "Fletninger", group: "long" },
    { id: "boxerBraids", label: "Boxerfletninger", group: "long" },
    { id: "sideBraid", label: "Sidefletning", group: "long" },
    { id: "bun", label: "Knold", group: "long" },
    { id: "messyBun", label: "Rodet knold", group: "long" },
    { id: "curlyUpdo", label: "Opsatte krøller", group: "long" },
    { id: "lowBun", label: "Lav knold", group: "long" },
    { id: "manBun", label: "Knold og korte sider", group: "long" },
    { id: "spaceBuns", label: "To knolde", group: "long" },
  ],
  hairColor: [
    { id: "black", label: "Sort", color: "#25201e" },
    { id: "darkBrown", label: "Mørkebrun", color: "#432c1d" },
    { id: "brown", label: "Brun", color: "#6a4327" },
    { id: "lightBrown", label: "Lysebrun", color: "#96683c" },
    { id: "golden", label: "Gyldenblond", color: "#ac723c" },
    { id: "blonde", label: "Blond", color: "#c6965e" },
    { id: "platinum", label: "Platin", color: "#ebdfc0" },
    { id: "copper", label: "Rød", color: "#88481b" },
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
    { id: "pencil", label: "Smalt overskæg" },
    { id: "goatee", label: "Fipskæg" },
    { id: "circle", label: "Rundskæg" },
    { id: "chinstrap", label: "Kæbeskæg" },
  ],
  // Every top carries the SESAM logo.
  top: [
    { id: "tee", label: "T-shirt" },
    { id: "tucked", label: "T-shirt i bukserne" },
    { id: "belted", label: "T-shirt med bælte" },
    { id: "halfTucked", label: "Halvt i bukserne" },
    { id: "woodbird", label: "SESAM x Woodbird" },
    { id: "crop", label: "Kort T-shirt" },
    { id: "tank", label: "Tanktop" },
    { id: "jersey", label: "Fodboldtrøje" },
    { id: "polo", label: "Polo" },
    { id: "longSleeve", label: "Langærmet" },
    { id: "raglan", label: "Raglan" },
    { id: "striped", label: "Stribet" },
    { id: "turtleneck", label: "Rullekrave" },
    { id: "sweatshirt", label: "Sweatshirt" },
    { id: "hoodie", label: "Hættetrøje" },
    { id: "zipHoodie", label: "Hættetrøje med lynlås" },
    { id: "denimJacket", label: "Denimjakke" },
    { id: "leather", label: "Læderjakke" },
    { id: "vintageLeather", label: "Vintage læderjakke" },
    { id: "varsity", label: "Collegejakke" },
    { id: "bomber", label: "Bomberjakke" },
    { id: "flannel", label: "Ternet skjorte" },
    { id: "overshirt", label: "Overshirt" },
    { id: "puffer", label: "Dunvest" },
    { id: "chef", label: "Kokkejakke" },
  ],
  topColor: colors,
  // The three colors the Woodbird t-shirt is sold in.
  woodbirdColor: [
    { id: "white", label: "Hvid", color: "#f1ebe1" },
    { id: "black", label: "Sort", color: "#221f1e" },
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
    { id: "denimBib", label: "Denimforklæde" },
  ],
  apronColor: colors,
  bottom: [
    { id: "baggy", label: "Løse jeans" },
    { id: "washed", label: "Vaskede jeans" },
    { id: "embroidered", label: "Jeans med broderi" },
    { id: "flared", label: "Jeans med svaj" },
    { id: "carpenter", label: "Tømrerbukser" },
    { id: "straight", label: "Lige bukser" },
    { id: "slim", label: "Smalle bukser" },
    { id: "wide", label: "Vide bukser" },
    { id: "slacks", label: "Bukser med læg" },
    { id: "cargo", label: "Cargobukser" },
    { id: "joggers", label: "Joggingbukser" },
    { id: "track", label: "Træningsbukser" },
    { id: "chef", label: "Kokkebukser" },
    { id: "shorts", label: "Shorts" },
    { id: "denimShorts", label: "Denimshorts" },
    { id: "cargoShorts", label: "Cargoshorts" },
    { id: "skirt", label: "Nederdel" },
    { id: "denimSkirt", label: "Denimnederdel" },
    { id: "satinSkirt", label: "Satinnederdel" },
    { id: "longSkirt", label: "Lang nederdel" },
  ],
  bottomColor: colors,
  shoes: [
    { id: "suede", label: "Ruskindssko" },
    { id: "sneakers", label: "Sneakers" },
    { id: "runners", label: "Løbesko" },
    { id: "platform", label: "Plateausneakers" },
    { id: "highTops", label: "Høje sneakers" },
    { id: "boots", label: "Støvler" },
    { id: "chelsea", label: "Chelseastøvler" },
    { id: "clogs", label: "Træsko" },
    { id: "loafers", label: "Loafers" },
    { id: "sandals", label: "Sandaler" },
    { id: "slides", label: "Badesandaler" },
  ],
  shoeColor: colors,
  headwear: [
    { id: "none", label: "Ingen" },
    { id: "bucketHat", label: "Bøllehat" },
    { id: "ribbedHat", label: "Ribbet bøllehat" },
    { id: "cap", label: "Kasket" },
    { id: "snapback", label: "Snapback" },
    { id: "capBack", label: "Omvendt kasket" },
    { id: "visor", label: "Solskærm" },
    { id: "beanie", label: "Hue" },
    { id: "beret", label: "Baret" },
    { id: "strawHat", label: "Stråhat" },
    { id: "cowboyHat", label: "Cowboyhat" },
    { id: "headband", label: "Pandebånd" },
    { id: "wideHeadband", label: "Hårbånd" },
    { id: "headscarf", label: "Hovedtørklæde" },
    { id: "bandana", label: "Bandana" },
    { id: "chefHat", label: "Kokkehue" },
    { id: "hairnet", label: "Hårnet" },
    { id: "hijab", label: "Tørklæde" },
    { id: "turban", label: "Turban" },
    { id: "bow", label: "Sløjfe" },
    { id: "flowerCrown", label: "Blomsterkrans" },
    { id: "catEars", label: "Katteører" },
    { id: "crown", label: "Krone" },
    { id: "partyHat", label: "Festhat" },
    { id: "santa", label: "Nissehue" },
  ],
  headwearColor: colors,
  glasses: [
    { id: "none", label: "Ingen" },
    { id: "round", label: "Runde" },
    { id: "big", label: "Store runde" },
    { id: "square", label: "Firkantede" },
    { id: "thin", label: "Tynde" },
    { id: "clear", label: "Transparente" },
    { id: "cat", label: "Cat-eye" },
    { id: "sun", label: "Solbriller" },
    { id: "oval", label: "Ovale solbriller" },
    { id: "aviator", label: "Pilotbriller" },
    { id: "blue", label: "Farvede glas" },
    { id: "heart", label: "Hjerter" },
    { id: "sport", label: "Sportsbriller" },
  ],
  ears: [
    { id: "none", label: "Ingen" },
    { id: "studs", label: "Ørestikker" },
    { id: "smallHoops", label: "Små creoler" },
    { id: "hoops", label: "Creoler" },
    { id: "silverHoops", label: "Sølvcreoler" },
    { id: "pearls", label: "Perler" },
    { id: "drops", label: "Hængende" },
    { id: "helix", label: "Flere piercinger" },
    { id: "earbuds", label: "Earbuds" },
    { id: "headphones", label: "Høretelefoner" },
  ],
  neck: [
    { id: "none", label: "Ingen" },
    { id: "chain", label: "Guldkæde" },
    { id: "silver", label: "Sølvkæde" },
    { id: "layers", label: "Flere kæder" },
    { id: "pendant", label: "Vedhæng" },
    { id: "rope", label: "Snoet kæde" },
    { id: "pearls", label: "Perlekæde" },
    { id: "choker", label: "Choker" },
    { id: "neckerchief", label: "Halstørklæde" },
    { id: "scarf", label: "Vintertørklæde" },
    { id: "bowTie", label: "Butterfly" },
    { id: "tie", label: "Slips" },
    { id: "lanyard", label: "Nøglesnor" },
    { id: "medal", label: "Medalje" },
  ],
  wrist: wrists,
  otherWrist: wrists,
  bag: [
    { id: "none", label: "Ingen" },
    { id: "backpack", label: "Rygsæk" },
    { id: "crossbody", label: "Skuldertaske" },
    { id: "beltBag", label: "Bæltetaske" },
    { id: "tote", label: "Mulepose" },
  ],
  bagColor: colors,
  hand: [
    { id: "none", label: "Ingenting", group: "things" },
    { id: "bag", label: "To go-pose", group: "things" },
    { id: "coffeeBag", label: "SESAM. kaffe", group: "things" },
    { id: "laptop", label: "Bærbar med klistermærker", group: "things" },
    { id: "slimLaptop", label: "Bærbar", group: "things" },
    { id: "phone", label: "Telefon", group: "things" },
    { id: "skateboard", label: "Skateboard", group: "things" },
    { id: "bowl", label: "Woodbird", group: "bowls" },
    { id: "salmonBowl", label: "Asian Salmon", group: "bowls" },
    { id: "chickenBowl", label: "Chicken Cashew", group: "bowls" },
    { id: "greenBowl", label: "Pointy Green", group: "bowls" },
    { id: "pulledBowl", label: "Pulled Mind", group: "bowls" },
    { id: "gyozaBowl", label: "Gyoza", group: "bowls" },
    { id: "chickenSandwich", label: "Chicken", group: "sandwiches" },
    { id: "porkSandwich", label: "Spicy Pork", group: "sandwiches" },
    { id: "truffleSandwich", label: "Truffle", group: "sandwiches" },
    { id: "groundedSandwich", label: "Grounded", group: "sandwiches" },
    { id: "coffee", label: "Latte", group: "drinks" },
    { id: "twoCoffees", label: "To kaffer", group: "drinks" },
    { id: "tea", label: "Te", group: "drinks" },
    { id: "icedLatte", label: "Iced Latte", group: "drinks" },
    { id: "breeze", label: "Breeze", group: "drinks" },
    { id: "cuera", label: "Cuera", group: "drinks" },
    { id: "detox", label: "Detox", group: "drinks" },
    { id: "greenPlus", label: "Green+", group: "drinks" },
    { id: "peakHour", label: "Peak Hour", group: "drinks" },
    { id: "redPixel", label: "Red Pixel", group: "drinks" },
    { id: "wellness", label: "Wellness", group: "drinks" },
    { id: "cooler", label: "Cooler", group: "drinks" },
    { id: "kombucha", label: "Kombucha", group: "drinks" },
  ],
} satisfies Record<string, Option[]>;

export type AvatarPart = keyof typeof avatarOptions;
export type AvatarConfig = Record<AvatarPart, string>;
/** Avatars saved before a part existed lack it, so read them through avatarFrom. */
export type StoredAvatar = Record<string, string>;

/** Tops with room for the large logo. The others have a fixed one. */
export const printableTops = [
  "tee",
  "tucked",
  "belted",
  "halfTucked",
  "crop",
  "tank",
  "jersey",
  "polo",
  "longSleeve",
  "raglan",
  "striped",
  "turtleneck",
  "sweatshirt",
  "hoodie",
];

/** Tops that cover tattoos on the arms. */
export const longSleevedTops = avatarOptions.top
  .map(({ id }) => id)
  .filter(
    (id) =>
      ![
        "tee",
        "tucked",
        "belted",
        "halfTucked",
        "woodbird",
        "crop",
        "tank",
        "jersey",
        "polo",
        "raglan",
      ].includes(id),
  );

const partNames = Object.keys(avatarOptions) as AvatarPart[];

export const defaultAvatar: AvatarConfig = {
  background: "light",
  skin: "golden",
  body: "man",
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
  otherWrist: "none",
  bag: "none",
  bagColor: "black",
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

const starterLooks: Record<string, Partial<AvatarConfig>> = {
  man: { hair: "short", eyes: "normal", brows: "natural" },
  woman: { hair: "shoulder", eyes: "lashes", brows: "natural" },
};

/** Changes the body, and the rest of the look where the user hasn't picked something else. */
export function withBody(config: AvatarConfig, body: string): AvatarConfig {
  if (body === config.body) return config;
  const changed = { ...config, body };
  const from = starterLooks[config.body];
  for (const part of Object.keys(from) as AvatarPart[]) {
    if (config[part] === from[part]) changed[part] = starterLooks[body][part] ?? config[part];
  }
  if (body === "woman") changed.beard = "none";
  return changed;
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
  "otherWrist",
  "bag",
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
  if (config.body === "woman") config.beard = "none";
  return config;
}
