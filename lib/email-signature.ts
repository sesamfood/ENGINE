import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { avatarFrom } from "@/lib/family/avatar";
import {
  canDrawSignatureText,
  signatureBackground,
  signatureTextStyles,
  signatureTextWidth,
  type SignatureTextStyle,
} from "@/lib/signature-text";

export type Signature = NonNullable<FunctionReturnType<typeof api.signature.get>>;

function escape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Tables, inline styles and image files, because that is what mail programs support. */
export function signatureHtml(signature: Signature, origin: string) {
  const { brand, avatar, company, slogan } = signature;
  const font = "font-family:Helvetica,Arial,sans-serif;";
  const image = (name: string, values: Record<string, string> = {}) =>
    escape(
      `${origin}/signature/${name}.png?${new URLSearchParams({ brand: brand.slice(1), ...values })}`,
    );
  const img = (src: string, width: number, height: number, alt = "", style = "") =>
    `<img src="${src}" width="${width}" height="${height}" alt="${escape(alt)}" style="display:block;border:0;width:${width}px;height:${height}px;${style}">`;
  const text = (value: string, style: SignatureTextStyle) => {
    const { size, height, color } = signatureTextStyles[style];
    const drawn = value.normalize("NFC").toLocaleUpperCase("da");
    const look = `${font}font-size:${size}px;font-weight:bold;color:${color(brand)};white-space:nowrap;`;
    if (!canDrawSignatureText(drawn)) {
      return `<span style="${look}line-height:${height}px;">${escape(drawn)}</span>`;
    }
    return img(image(style, { text: drawn }), signatureTextWidth(drawn, style), height, drawn, look);
  };
  const line = (value: string, style: SignatureTextStyle, padding = "0") =>
    value
      ? `<tr><td colspan="2" style="padding:${padding};line-height:0;font-size:0;">${text(value, style)}</td></tr>`
      : "";
  const contact = (icon: string, alt: string, value: string, href: string) =>
    value
      ? `<tr><td width="28" style="width:28px;padding:3px 0;line-height:0;font-size:0;">${img(image(icon), 18, 18, alt)}</td><td style="${font}padding:3px 0;font-size:11px;line-height:18px;font-weight:bold;white-space:nowrap;"><a href="${escape(href)}" style="color:#111111;text-decoration:none;">${escape(value)}</a></td></tr>`
      : "";

  return `<table cellpadding="0" cellspacing="0" border="0" bgcolor="${signatureBackground}" style="border-collapse:collapse;background-color:${signatureBackground};"><tr><td valign="middle" style="padding:20px 44px 16px 52px;line-height:0;font-size:0;">${img(image("avatar", avatarFrom(avatar)), 66, 165)}</td><td valign="middle" style="padding:20px 52px 16px 0;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="border-left:1px solid ${brand};padding:0 0 0 44px;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${[
    line(signature.name, "name"),
    line(signature.title, "title"),
    line(company, "company", "6px 0 4px"),
    contact("phone", "Telefon", signature.phone, `tel:${signature.phone.replace(/\s/g, "")}`),
    contact("mail", "E-mail", signature.email, `mailto:${signature.email}`),
    contact("web", "Web", signature.website, `https://${signature.website}`),
    slogan
      ? `<tr><td></td><td style="padding-top:3px;line-height:0;font-size:0;">${text(slogan, "slogan")}</td></tr>`
      : "",
  ].join("")}</table></td></tr></table></td></tr></table>`;
}

export function signatureText({ name, title, company, phone, email, website, slogan }: Signature) {
  return [name, title, company, phone, email, website, slogan].filter(Boolean).join("\n");
}
