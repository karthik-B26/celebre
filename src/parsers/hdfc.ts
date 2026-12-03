import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * HDFC Bank InstaAlert formats:
 * 1) "Dear Customer, Rs.120.07 is successfully credited to your account **1234 by VPA guest@okaxis on 03-12-26 at 12:30:11 IST. Your UPI transaction reference number is 412345678901."
 * 2) "Rs. 120.07 has been credited to account **1234 to VPA asha@okhdfc on 03-12-2026 12:30:11 IST. UPI Ref No 412345678901."
 */
export const hdfcParser: BankParser = {
  name: 'HDFC',
  canHandle(from, body) {
    return /hdfcbank/i.test(from) || /UPI transaction reference number is|HDFC Bank/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const amtMatch = body.match(/(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+(?:is\s+successfully\s+credited|has\s+been\s+credited|credited)/i);
    const utrMatch = body.match(/(?:UPI\s+transaction\s+reference\s+number\s+is|UPI\s+Ref(?:\s+No\.?)?|Ref\s+No\.?)\s*[:#]?\s*(\d{12})/i);
    const dtMatch = body.match(/\bon\s+(\d{2}[-/]\d{2}[-/]\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?/i);
    if (!amtMatch || !utrMatch || !dtMatch) return null;

    const amountPaise = parseRupeePaise(amtMatch[1]);
    const paidAt = parseIstDateTime(dtMatch[1], dtMatch[2], ctx);
    if (!amountPaise || !paidAt) return null;

    // Only treat VPA as recipient VPA when explicitly preceded by "to VPA" / "credited to VPA"
    const toVpaMatch = body.match(/(?:credited\s+to|to)\s+VPA\s+([\w.\-]+@[\w\-]+)/i);

    return {
      amountPaise,
      utr: utrMatch[1],
      vpa: toVpaMatch ? toVpaMatch[1].replace(/\.+$/, '').toLowerCase() : undefined,
      paidAt,
      bankFormat: 'HDFC',
    };
  },
};
