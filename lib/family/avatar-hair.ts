import {
  ellipse,
  middle,
  mirrored,
  noise,
  polygon,
  rough,
  any,
  type Point,
  type Shape,
  type Tone,
} from "./avatar-canvas";

const forehead: Point[] = [[0, 25.5], [5.5, 25.8], [8.4, 28], [9.4, 32], [9.8, 36], [9.8, 60], [0, 60]];

export type HairStyle = {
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
export const swept: Tone = (x, y) => (noise((x + y * 1.3) / 2, (y - x * 0.4) / 7) - 0.5) * 3.8;
const waves: Tone = (x, y) => (noise((x + Math.sin(y / 3.2) * 2) / 1.7, y / 9) - 0.5) * 3.8;
const curly: Tone = (x, y) =>
  (noise((x + y * 0.5) / 1.8, (y - x * 0.5) / 2.3) - 0.45) * 4.6 - Math.max(0, y - 30) * 0.07;
export const coily: Tone = (x, y) => (noise(x / 1.25, y / 1.25) - 0.45) * 4 - Math.max(0, y - 32) * 0.05;
const locks: Tone = (x, y) => {
  const column = Math.abs(Math.round(x - middle)) % 3;
  return (column === 0 ? -1.9 : column === 1 ? 0.5 : 0) + ((Math.floor(y) + column) % 3 === 0 ? -0.8 : 0.3);
};
const plait: Tone = (x, y) => {
  const h = Math.abs(x - middle);
  if (y < 44) return strands(x, y, 0);
  return (Math.floor(y + Math.abs(h - 13.4) * 1.2) % 4 === 0 ? -2 : 0.4) + (h < 13.4 ? 0.3 : 0);
};

export const cap: Point[] = [[0, 17], [6, 17.4], [9.8, 20.4], [11.8, 26], [12.2, 32], [11.6, 37], [9.6, 37], [0, 37]];
const crop: Point[] = [[0, 15], [6.5, 15.2], [10.8, 18], [13, 23.6], [13, 31], [11.8, 36.4], [9.8, 36.4], [0, 36]];
const curtain: Point[] = [[0, 15], [7, 15.4], [11.6, 18.8], [14, 25], [14.8, 34]];
export const face = mirrored(forehead);
const middlePart = mirrored([[0, 23], [2, 25], [6.6, 28.6], [9, 33], [9.6, 40], [9.8, 90], [0, 90]]);
const sidePart = polygon([[37, 23.4], [40.4, 27], [41.8, 33], [41.8, 90], [22.2, 90], [22.2, 32], [25, 29.4], [31, 28]]);

export const hairStyles: Record<string, HairStyle> = {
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
    shape: rough(mirrored([[0, 12.6], [8, 13.4], [14, 18], [17.6, 26], [18.6, 40], [20, 54], [18.6, 68], [12.4, 72], [9.8, 56], [9.6, 42], [0, 36]]), 3, 3.8),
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
  crewCut: {
    shape: mirrored([[0, 14.8], [7, 15.2], [10.8, 18.4], [12, 24.4], [9.4, 27], [0, 27]]),
    opening: face,
    texture: (x, y) => coily(x, y, 0) * 0.7 + (y < 18 ? 0.8 : 0),
    cropped: true,
  },
  fade: {
    shape: rough(mirrored([[0, 11.4], [8, 12], [12, 15.6], [12.6, 22], [10, 26], [0, 27.6]]), 1.8, 2.6),
    texture: curly,
    cropped: true,
  },
  frenchCrop: {
    shape: rough(mirrored([[0, 14], [7, 14.4], [11, 17.6], [12.2, 24], [10.4, 29.6], [0, 30]]), 1.8, 1.4),
    texture: (x, y) => (noise(x / 1.6, y / 6) - 0.5) * 4,
    cropped: true,
  },
  highTop: {
    shape: rough(mirrored([[0, 4.4], [9, 4.6], [12.4, 6.6], [12.4, 24], [9.4, 26], [0, 25.8]]), 1.4, 1.2),
    texture: coily,
    cropped: true,
  },
  spiky: {
    shape: any(
      mirrored(cap),
      polygon([[20, 25], [17.4, 17], [21.4, 18.4], [20.6, 10.6], [25.6, 14.6], [27, 6.8], [31, 12.8], [34.6, 5.8], [37, 13], [42, 8.6], [41.6, 15.8], [46.8, 14.8], [43.8, 21], [44, 26]]),
    ),
    opening: mirrored([[0, 26], [2.6, 29], [4.6, 25.6], [7, 29], [9.4, 29], [9.8, 60], [0, 60]]),
    texture: (x, y) => (noise((x + (x - middle) * (24 - y) * 0.03) / 1.5, y / 9) - 0.5) * 4,
  },
  combOver: {
    shape: polygon([[21.4, 27], [20.4, 20], [23.4, 14.6], [30, 12], [38, 12.6], [43.6, 16.4], [45.2, 22], [43.6, 28.6], [41.4, 28]]),
    opening: polygon([[22.4, 60], [22.4, 28], [25, 25], [33, 25.6], [39, 27], [41.8, 30], [41.8, 60]]),
    texture: (x, y) => (noise((x - 20) / 9, (y + (x - middle) ** 2 * 0.02) / 1.4) - 0.5) * 4,
    cropped: true,
  },
  twists: {
    shape: rough(mirrored([[0, 11], [8, 11.6], [13, 15.6], [15, 23], [14.8, 33], [12.8, 38], [10, 37], [0, 36]]), 2, 2.4),
    opening: rough(mirrored([[0, 29.6], [8, 30], [10, 34], [10.4, 60], [0, 60]]), 2, 2.6),
    texture: locks,
  },
  curtains: {
    shape: rough(mirrored([...curtain, [14.2, 38], [11.6, 41], [9.6, 39], [0, 36]]), 3, 1),
    opening: mirrored([[0, 21.4], [1.6, 24], [5, 28], [9.4, 33.6], [9.8, 60], [0, 60]]),
    texture: strands,
  },
  bowlCut: {
    shape: mirrored([[0, 13.8], [7, 14.2], [12, 17.6], [14.6, 24], [15, 33.4], [0, 33.4]]),
    opening: mirrored([[0, 30.4], [10.4, 30.4], [10.4, 60], [0, 60]]),
    texture: strands,
  },
  shaggy: {
    shape: rough(mirrored([[0, 13], [7, 13.4], [12.4, 17], [15.4, 24], [15.4, 38], [16, 47], [12, 50], [9.8, 44], [0, 36]]), 3, 2.8),
    opening: rough(mirrored([[0, 28.6], [6, 28.6], [9.4, 32], [9.8, 60], [0, 60]]), 2, 3.4),
    texture: waves,
    behind: rough(mirrored([[0, 30], [13, 30], [14.6, 50], [0, 52]]), 2.4, 3),
  },
  wolfCut: {
    shape: rough(mirrored([[0, 11.6], [8, 12.4], [13.6, 16.8], [16.6, 25], [16.8, 36], [13.4, 43], [13.8, 54], [15.6, 64], [11.4, 63], [9.8, 44], [0, 36]]), 2.4, 3.4),
    opening: rough(mirrored([[0, 30], [4, 28.6], [8, 31.4], [9.8, 38], [9.8, 70], [0, 70]]), 2, 2.4),
    texture: strands,
    behind: rough(mirrored([[0, 30], [13, 30], [14, 62], [0, 64]]), 2.4, 3),
  },
  asymmetric: {
    shape: polygon([[17.4, 34], [18, 25], [20.6, 18.8], [25, 15.4], [32, 14.8], [39, 15.4], [43.6, 18.8], [46, 25], [47.4, 40], [48, 57], [42, 58.4], [41.4, 40], [22, 36], [22.4, 42.6], [17.4, 42]]),
    opening: polygon([[27, 23.4], [23.6, 27], [22.2, 33], [22.2, 90], [41.8, 90], [41.8, 34], [39, 30.4], [33, 28]]),
    texture: strands,
    behind: polygon([[20, 30], [44, 30], [46, 54], [32, 50], [20, 42]]),
  },
  curlyBob: {
    shape: rough(mirrored([[0, 12], [8, 12.8], [14, 17], [18, 26], [19.4, 38], [18.4, 48], [13, 51.4], [10, 46], [9.6, 40], [0, 36]]), 2.6, 4.4),
    opening: rough(sidePart, 2.4, 2),
    texture: curly,
    behind: mirrored([[0, 30], [15, 30], [16, 48], [0, 50]]),
  },
  shoulder: {
    shape: mirrored([...curtain, [15.6, 46], [16.4, 57], [13.6, 60.4], [10.8, 58], [9.8, 42], [0, 36]]),
    opening: sidePart,
    texture: strands,
    behind: mirrored([[0, 30], [14, 30], [15, 56], [0, 58]]),
  },
  longBangs: {
    shape: mirrored([...curtain, [15.8, 50], [16.4, 68], [14.8, 81], [10.6, 82], [10.2, 56], [9.6, 42], [0, 36]]),
    opening: mirrored([[0, 31.4], [9.2, 31.4], [9.8, 90], [0, 90]]),
    texture: strands,
    behind: mirrored([[0, 30], [14.4, 30], [16, 50], [16, 66], [0, 66]]),
  },
  boxBraids: {
    shape: mirrored([...curtain, [15.8, 48], [16.6, 82], [10.6, 83], [10.2, 56], [9.6, 40], [0, 36]]),
    opening: middlePart,
    texture: (x, y) => {
      const column = Math.floor(Math.abs(x - middle)) % 2;
      return (column ? -1.7 : 0.6) + ((Math.floor(y) + Math.floor(Math.abs(x - middle) / 2)) % 3 === 0 ? -0.9 : 0.3);
    },
    behind: mirrored([[0, 30], [14.4, 30], [16, 50], [16, 66], [0, 66]]),
  },
  halfUp: {
    shape: any(
      mirrored([[0, 16.4], [7, 16.8], [11.6, 20], [13.6, 26], [14.6, 36], [15.8, 50], [16.4, 66], [14.8, 77], [10.8, 78], [10.4, 56], [9.6, 40], [0, 36]]),
      rough(ellipse(middle, 13, 5.8, 5), 2, 1.2),
    ),
    opening: mirrored([[0, 24], [5, 24.6], [8.4, 28], [9.8, 34], [9.8, 90], [0, 90]]),
    texture: (x, y, side) => (y < 34 ? combedBack(x, y, side) - (y > 16 && y < 17.4 ? 1.8 : 0) : waves(x, y, side)),
    behind: mirrored([[0, 30], [14.4, 30], [16, 50], [16, 66], [0, 66]]),
  },
  highPonytail: {
    shape: any(
      mirrored(cap),
      polygon([[29.6, 18], [29.4, 13], [33, 8.4], [39.4, 7], [45.6, 10.6], [44.6, 20], [40, 17.4], [36, 18]]),
    ),
    opening: mirrored([[0, 24], [5, 24.6], [8.4, 28], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: (x, y, side) => (y < 16.6 ? swept(x, y, side) : combedBack(x, y, side) - (y < 18 && Math.abs(x - middle) < 3 ? 1.8 : 0)),
    behind: rough(polygon([[38, 8], [45, 9], [50, 15], [52.6, 28], [53, 46], [50, 62], [47.4, 62], [47.6, 46], [45.6, 28], [42, 17]]), 3, 1.6),
  },
  pigtails: {
    shape: any(
      mirrored(cap),
      rough(mirrored([[12, 27], [15.4, 25.4], [19, 29], [21, 38], [21, 50], [18, 60], [16, 59], [15.4, 46], [13.4, 34]]), 3, 1.6),
    ),
    opening: middlePart,
    texture: (x, y, side) => (Math.abs(x - middle) > 12.4 ? strands(x, y, side) : combedBack(x, y, side)),
  },
  boxerBraids: {
    shape: any(mirrored(cap), mirrored([[8.6, 34], [12.4, 32], [13.6, 44], [15.4, 58], [14.8, 72], [13, 77], [11.4, 72], [10.8, 56], [9.8, 42]])),
    opening: face,
    texture: (x, y) => {
      const h = Math.abs(x - middle);
      if (y > 37) return plait(x, y, 0);
      const row = h / (1 + Math.max(0, y - 17) * 0.02);
      return row < 1 ? -2.4 : (Math.floor(y + Math.abs(row - 6)) % 3 === 0 ? -1.8 : 0.5);
    },
  },
  sideBraid: {
    shape: any(
      polygon([[19.6, 38], [18.2, 30], [19, 22], [22.6, 17], [30, 15], [38, 15.6], [43, 19.4], [45, 26], [44.6, 36], [42.4, 40], [41.8, 34], [22, 34], [22, 44], [20, 46]]),
      polygon([[18, 36], [22, 38], [22.6, 47], [21.8, 60], [20.6, 74], [18.4, 80], [16, 75], [15.4, 60], [16, 46]]),
    ),
    opening: polygon([[37, 23.4], [40.4, 27], [41.8, 33], [41.8, 60], [22.4, 60], [22.2, 33], [25, 29.4], [31, 28]]),
    texture: (x, y, side) =>
      y < 42 ? strands(x, y, side) : (Math.floor(y + Math.abs(x - 19) * 1.1) % 4 === 0 ? -2 : 0.4),
  },
  messyBun: {
    shape: any(
      rough(mirrored([...cap.slice(0, 5), [12.6, 40], [11.6, 47], [10.4, 46], [10, 37], [0, 37]]), 2, 1.6),
      rough(ellipse(33, 11, 8.6, 7.2), 1.8, 4),
    ),
    opening: rough(mirrored([[0, 25], [4, 26], [8, 28], [9.8, 33], [10, 60], [0, 60]]), 2, 2.4),
    texture: (x, y, side) => (y < 17.4 ? curly(x, y, side) : combedBack(x, y, side)),
  },
  lowBun: {
    shape: mirrored(cap),
    opening: middlePart,
    texture: combedBack,
    behind: rough(ellipse(43.4, 46, 6.4, 5.8), 2, 1.2),
  },
  manBun: {
    shape: any(mirrored([[0, 15.6], [6.6, 16], [10.4, 19], [11.8, 24.6], [9, 27], [0, 27]]), rough(ellipse(middle, 12.4, 5.8, 4.8), 2, 1.2)),
    opening: mirrored([[0, 23.6], [5, 24.2], [8.4, 27.6], [9.8, 33], [9.8, 60], [0, 60]]),
    texture: (x, y, side) => (y < 16.4 ? swept(x, y, side) : combedBack(x, y, side) - (y < 17.6 && Math.abs(x - middle) < 5 ? 1.8 : 0)),
    cropped: true,
  },
};
