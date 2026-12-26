// Finds the one-time code in a message ("482913 is your WhatsApp code"), to copy it in one click.
// Pure; checked by scripts/code.test.ts.

// What such a message calls it. A bare "code" or "PIN" isn't enough: postcodes, error codes...
const SAYS = /\botp\b|\bone[- ]time (?:password|passcode|code|pin)\b|\bpasscode\b|\b2fa\b|\b(?:verification|security|log-?in|sign-?in|confirmation|access|authentication|authorization|authorisation|auth) (?:code|pin|number)\b|\byour (?:[\w'’.-]+ ){0,3}code\b|\bcode(?: is\b|\s*:)|\bverif(?:y|ication)\b/gi;
// Codes of another kind, taken out first together with their value.
const OTHER = /\b(?:promo|coupon|discount|voucher|offer|referral|zip|postal|pin|area|error|exit|status|country|product|qr)[- ]?code(?: is|\s*:)?\s*\S*/gi;
// 4 to 8 digits, also as "482 913", "482-913" or "G-482913". Not part of a longer number, an amount, a
// date, a time or a masked account number.
const DIGITS = /(?<![\w.,:/*+₹$€£#-])(?:[A-Z]-)?(\d{4,8}|\d{3}[ -]\d{3})(?![\w%*/:]|[.,-]\d)/g;
const MONEY = /(?:rs|inr|usd|eur|gbp|ending|ending in|ending with|a\/c|account|acct|card|no|ref|order)\.?\s*(?:no\.?\s*)?$/i;

/** The code without spaces or dashes, or null when the message has none. */
export function codeIn(title: string, body: string): string | null {
  const text = `${title}\n${body}`.replace(OTHER, " ");
  const says = [...text.matchAll(SAYS)].map((m) => [m.index, m.index + m[0].length]);
  if (!says.length) return null;
  let best: { code: string; far: number } | null = null;
  for (const m of text.matchAll(DIGITS)) {
    if (MONEY.test(text.slice(0, m.index))) continue;
    const from = m.index, to = from + m[0].length;
    const far = Math.min(...says.map(([a, b]) => (from >= b ? from - b : a >= to ? a - to : 0)));
    if (far <= 80 && (!best || far < best.far)) best = { code: m[1].replace(/[ -]/, ""), far };
  }
  return best?.code ?? null;
}
