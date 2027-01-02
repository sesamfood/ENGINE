/* eslint-disable shadcn/no-inline-styles, shadcn/no-raw-colors -- ImageResponse draws a picture and only reads inline styles. */
import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { avatarFrom } from "@/lib/family/avatar";
import { avatarSprites, drawAvatar } from "@/lib/family/avatar-art";
import { avatarViews, hexToRgb, readSprite, type Sprite } from "@/lib/family/avatar-canvas";
import {
  canDrawSignatureText,
  signatureBackground,
  signatureTextStyles,
  signatureTextWidth,
  type SignatureTextStyle,
} from "@/lib/signature-text";

// The images in e-mail signatures. Mail programs can't draw SVG or a canvas, and recipients
// aren't signed in, so these are public. The address holds everything the image shows, so nothing
// is looked up and a sent e-mail keeps its picture. proxy.ts lets every .png address through.

const headers = { "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable" };
const SCALE = 4;

function chunk(type: string, data: Uint8Array) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  return chunk;
}

/** Encodes RGBA pixels as PNG. */
function pixelPng(pixels: Uint8ClampedArray, width: number, height: number) {
  const row = width * 4;
  const raw = Buffer.alloc((row + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const icons: Record<string, (brand: string) => React.ReactNode> = {
  "phone.png": () => (
    <path
      fill="white"
      d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"
    />
  ),
  "mail.png": (brand) => (
    <g>
      <rect x="1" y="4" width="22" height="16" rx="2" fill="white" />
      <path d="m2 6 10 8 10-8M2 19l7-7M22 19l-7-7" fill="none" stroke={brand} strokeWidth="1.8" />
    </g>
  ),
  "web.png": () => (
    <g fill="none" stroke="white" strokeWidth="1.8">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" />
    </g>
  ),
};

const isTextStyle = (name: string): name is SignatureTextStyle =>
  Object.hasOwn(signatureTextStyles, name);

const font = readFile(join(process.cwd(), "assets/fonts/texgyreheros-bold.otf"));

async function textImage(text: string, style: SignatureTextStyle, brand: string) {
  const { size, height, stroke, color } = signatureTextStyles[style];
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          width: "100%",
          height: "100%",
          paddingLeft: (stroke / 2) * SCALE,
          // The font sits low in its line. This gives cedillas as much room as accents.
          paddingBottom: size * 0.14 * SCALE,
          fontFamily: "Heros",
          fontSize: size * SCALE,
          lineHeight: 1,
          whiteSpace: "pre",
          background: signatureBackground,
          color: color(brand),
          ...(stroke ? { WebkitTextStroke: `${stroke * SCALE}px ${color(brand)}` } : {}),
        }}
      >
        {text}
      </div>
    ),
    {
      width: signatureTextWidth(text, style) * SCALE,
      height: height * SCALE,
      fonts: [{ name: "Heros", data: await font, weight: 700 }],
      headers,
    },
  );
}

export async function GET(request: Request, { params }: RouteContext<"/signature/[image]">) {
  const { image } = await params;
  const { brand, text, ...avatar } = Object.fromEntries(new URL(request.url).searchParams);
  if (!/^[0-9a-f]{6}$/i.test(brand ?? "")) return new Response(null, { status: 400 });
  const color = `#${brand}`;

  if (image === "avatar.png") {
    const { width, height } = avatarViews.full;
    const config = avatarFrom(avatar);
    const sprites = new Map<string, Sprite>();
    await Promise.all(
      avatarSprites(config, "full").map(async (name) => {
        const file = await readFile(join(process.cwd(), "../../assets/avatar", `${name}.png`));
        sprites.set(name, await readSprite(new Uint8Array(file)));
      }),
    );
    const pixels = drawAvatar(config, "full", hexToRgb(color), sprites);
    return new Response(pixelPng(pixels, width, height), {
      headers: { ...headers, "Content-Type": "image/png" },
    });
  }

  const style = image.replace(/\.png$/, "");
  if (isTextStyle(style)) {
    if (!text || !canDrawSignatureText(text)) return new Response(null, { status: 400 });
    return await textImage(text, style, color);
  }

  const icon = Object.hasOwn(icons, image) && icons[image];
  if (!icon) return new Response(null, { status: 404 });
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 80,
          height: 80,
          borderRadius: 40,
          background: color,
        }}
      >
        <svg width="44" height="44" viewBox="0 0 24 24">
          {icon(color)}
        </svg>
      </div>
    ),
    { width: 80, height: 80, headers },
  );
}
