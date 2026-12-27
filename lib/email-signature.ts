import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { avatarFrom } from "@/lib/mind/avatar";
import {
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
  const text = (value: string, style: SignatureTextStyle) => {
    const { size, height, color } = signatureTextStyles[style];
    const drawn = value.toLocaleUpperCase("da");
    return `<img src="${image(style, { text: drawn })}" width="${signatureTextWidth(drawn, style)}" height="${height}" alt="${escape(drawn)}" style="display:block;border:0;${font}font-size:${size}px;font-weight:bold;color:${color(brand)};white-space:nowrap;">`;
  };
  const line = (value: string, style: SignatureTextStyle, padding = "0") =>
    value
      ? `<tr><td colspan="2" style="padding:${padding};line-height:0;">${text(value, style)}</td></tr>`
      : "";
  const contact = (icon: string, alt: string, value: string, href: string) =>
    value
      ? `<tr><td width="28" style="width:28px;padding:3px 0;line-height:0;"><img src="${image(icon)}" width="18" height="18" alt="${alt}" style="display:block;border:0;"></td><td style="${font}padding:3px 0;font-size:11px;line-height:18px;font-weight:bold;white-space:nowrap;"><a href="${escape(href)}" style="color:#111111;text-decoration:none;">${escape(value)}</a></td></tr>`
      : "";

  return `<table cellpadding="0" cellspacing="0" border="0" bgcolor="#eaeaea" style="border-collapse:collapse;background-color:#eaeaea;"><tr><td style="padding:20px 44px 16px 52px;line-height:0;"><img src="${image("avatar", avatarFrom(avatar))}" width="66" height="165" alt="" style="display:block;border:0;"></td><td style="padding:20px 52px 16px 0;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="border-left:1px solid ${brand};padding:0 0 0 44px;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${[
    line(signature.name, "name"),
    line(signature.title, "title"),
    line(company, "company", "8px 0 5px"),
    contact("phone", "Telefon", signature.phone, `tel:${signature.phone.replace(/\s/g, "")}`),
    contact("mail", "E-mail", signature.email, `mailto:${signature.email}`),
    contact("web", "Web", signature.website, `https://${signature.website}`),
    slogan
      ? `<tr><td></td><td style="padding-top:4px;line-height:0;">${text(slogan, "slogan")}</td></tr>`
      : "",
  ].join("")}</table></td></tr></table></td></tr></table>`;
}

export function signatureText({ name, title, company, phone, email, website, slogan }: Signature) {
  return [name, title, company, phone, email, website, slogan].filter(Boolean).join("\n");
}
