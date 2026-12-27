// The parts of the e-mail signature that are drawn as images, because mail programs only have
// the fonts on the reader's device. The font is TeX Gyre Heros, a free copy of Helvetica.

/** Filled in behind the text too, because dark mode darkens the table but not the images. */
export const signatureBackground = "#eaeaea";

/** Sizes in pixels. The stroke makes the letters heavier than bold. */
export const signatureTextStyles = {
  name: { size: 20.5, height: 27, stroke: 0.9, color: () => "#000000" },
  title: { size: 10, height: 15, stroke: 0, color: lighter },
  company: { size: 11, height: 16, stroke: 0.5, color: (brand: string) => brand },
  slogan: { size: 8, height: 12, stroke: 0, color: () => "#b4b4b4" },
};

export type SignatureTextStyle = keyof typeof signatureTextStyles;

/** The color as if printed at 65%. Outlook does not support transparent colors. */
function lighter(hex: string) {
  return `#${[1, 3, 5]
    .map((at) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.65 + 234 * 0.35))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

// How wide the font draws each letter, in thousandths of the size. The signature needs the
// width of an image before it is loaded.
const widths = new Map(
  (
    [
      [238, "'"],
      [278, " ,./I\\ijl·ÌÍÎÏìíîïĨĩĪīĬĭĮįİıĵĺļľ‘’"],
      [280, "|¦"],
      [333, "!()-:;[]`ft¡¨­¯²³´¸¹ţťſ"],
      [350, "•"],
      [365, "º"],
      [370, "ª"],
      [389, "*r{}ŕŗř"],
      [400, "°ŀ"],
      [418, "ł"],
      [474, "\""],
      [500, "zźżž“”"],
      [541, "ĳ"],
      [556, "#$0123456789J_aceksvxy¢£¤¥§«¶»àáâãäåçèéêëýÿāăąćĉċčēĕėęěĴķśŝşšŷ–€"],
      [584, "+<=>^~¬±×÷"],
      [611, "?FLTZbdghnopquµ¿ßðñòóôõöøùúûüþďđĝğġģĥĹĻĽĿńņňŋōŏőŢŤũūŭůűųŹŻŽ"],
      [664, "ħ"],
      [667, "EPSVXYÈÉÊËÝÞĒĔĖĘĚŚŜŞŠŶŸ"],
      [716, "Ł"],
      [722, "&ABCDHKNRUÀÁÂÃÄÅÇÐÑÙÚÛÜĀĂĄĆĈĊČĎĐĤĦĶŃŅŇŊŔŖŘŨŪŬŮŰŲ"],
      [737, "©®"],
      [778, "GOQwÒÓÔÕÖØĜĞĠĢŌŎŐŵ"],
      [816, "Ĳ"],
      [833, "M"],
      [834, "¼½¾"],
      [889, "%mæ"],
      [944, "WœŴ"],
      [975, "@"],
      [1000, "ÆŒ—"],
    ] as [number, string][]
  ).flatMap(([width, letters]) => [...letters].map((letter) => [letter, width] as const)),
);

/** Other alphabets, emoji and line breaks are not in the font, so they stay ordinary text. */
export function canDrawSignatureText(text: string) {
  return text.length <= 120 && [...text].every((letter) => widths.has(letter));
}

export function signatureTextWidth(text: string, style: SignatureTextStyle) {
  const { size, stroke } = signatureTextStyles[style];
  const units = [...text].reduce((sum, letter) => sum + (widths.get(letter) ?? 0), 0);
  return Math.ceil((units * size) / 1000 + stroke + 1);
}
