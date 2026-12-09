// "4.764,00" "4,764.00" "4 764,00" "35" -> number; anything else -> null
export function parseAmount(raw: string) {
  const s = raw.replace(/\s/g, "").replace(/(kr|dkk|sek|nok|eur|€|\$)\.?$/i, "");
  if (!/^-?[\d.,']+$/.test(s) || !/\d/.test(s)) return null;
  const m = s.match(/^(-?[\d.,']*?)[.,'](\d{1,2})$/);
  const int = (m ? m[1] : s).replace(/[.,']/g, "");
  if (!/^-?\d+$/.test(int)) return null;
  return Number(`${int}.${m ? m[2].padEnd(2, "0") : "0"}`);
}
