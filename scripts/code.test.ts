// Self-check for src/features/notifications/code.ts. Run: node scripts/code.test.ts
import assert from "node:assert/strict";
import { codeIn } from "../src/features/notifications/code.ts";

const has: [string, string][] = [
  ["482913 is your WhatsApp code. Don't share it with others.", "482913"],
  ["Your verification code is 482 913", "482913"],
  ["G-482913 is your Google verification code.", "482913"],
  ["4521 is the OTP for your txn of Rs.4500.00 on card ending 9876. Valid till 14:35.", "4521"],
  ["Rs 15000 debit: OTP is 662190. Never share it. -HDFC Bank", "662190"],
  ["Use one-time password 90210431 to sign in", "90210431"],
  ["Security code: 771-204", "771204"],
];
for (const [text, code] of has) assert.equal(codeIn("", text), code, text);
assert.equal(codeIn("Your login code", "837261"), "837261", "the title counts too");
const none = [
  "See you at 1830 tomorrow", "Your order 48291 has shipped", "Pin code: 600002, Chennai", "Use promo code 20262026 for 20% off",
  "Error code: 50012", "Rs.15000 credited to a/c 48291034. Verify at your branch.", "Call me on 9876543210 to verify", "The code review is done, 2026 lines changed? No.",
];
for (const text of none) assert.equal(codeIn("", text), null, text);
console.log("code.ts: all checks passed");
