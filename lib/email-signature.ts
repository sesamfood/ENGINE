import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { avatarFrom } from "@/lib/mind/avatar";

export type Signature = NonNullable<FunctionReturnType<typeof api.signature.get>>;

function escape(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The color as if printed at 65%. Outlook does not support transparent text. */
function lighter(hex: string) {
  return `#${[1, 3, 5]
    .map((at) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.65 + 234 * 0.35))
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Tables, inline styles and image files, because that is what mail programs support. */
export function signatureHtml(signature: Signature, origin: string) {
  const { brand, avatar, company, slogan } = signature;
  const font = "font-family:Helvetica,Arial,sans-serif;";
  const image = (name: string, values: Record<string, string> = {}) =>
    escape(
      `${origin}/signature/${name}.png?${new URLSearchParams({ brand: brand.slice(1), ...values })}`,
    );
  const line = (text: string, style: string) =>
    text
      ? `<tr><td colspan="2" style="${font}${style}white-space:nowrap;">${escape(text.toLocaleUpperCase("da"))}</td></tr>`
      : "";
  const contact = (icon: string, alt: string, text: string, href: string) =>
    text
      ? `<tr><td width="28" style="width:28px;padding:3px 0;line-height:0;"><img src="${image(icon)}" width="18" height="18" alt="${alt}" style="display:block;border:0;"></td><td style="${font}padding:3px 0;font-size:13px;line-height:18px;font-weight:bold;white-space:nowrap;"><a href="${escape(href)}" style="color:#111111;text-decoration:none;">${escape(text)}</a></td></tr>`
      : "";

  return `<table cellpadding="0" cellspacing="0" border="0" bgcolor="#eaeaea" style="border-collapse:collapse;background-color:#eaeaea;"><tr><td style="padding:20px 44px 16px 52px;line-height:0;"><img src="${image("avatar", avatarFrom(avatar))}" width="66" height="165" alt="" style="display:block;border:0;"></td><td style="padding:20px 52px 16px 0;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td style="border-left:1px solid ${brand};padding:0 0 0 44px;"><table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${[
    line(signature.name, "color:#111111;font-size:20px;line-height:22px;font-weight:900;letter-spacing:-0.4px;"),
    line(signature.title, `color:${lighter(brand)};font-size:11px;line-height:14px;font-weight:bold;`),
    line(company, `color:${brand};padding:9px 0 5px;font-size:12px;line-height:14px;font-weight:900;`),
    contact("phone", "Telefon", signature.phone, `tel:${signature.phone.replace(/\s/g, "")}`),
    contact("mail", "E-mail", signature.email, `mailto:${signature.email}`),
    contact("web", "Web", signature.website, `https://${signature.website}`),
    slogan
      ? `<tr><td></td><td style="${font}padding-top:5px;color:#a8a8a8;font-size:9px;line-height:12px;font-weight:bold;white-space:nowrap;">${escape(slogan.toLocaleUpperCase("da"))}</td></tr>`
      : "",
  ].join("")}</table></td></tr></table></td></tr></table>`;
}

export function signatureText({ name, title, company, phone, email, website, slogan }: Signature) {
  return [name, title, company, phone, email, website, slogan].filter(Boolean).join("\n");
}
