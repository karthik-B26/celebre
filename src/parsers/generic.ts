import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * Standard/Simulated Celebrare UPI credit format:
 * "[SIMULATED TEST EMAIL] Rs.120.07 credited to VPA name@bank on 03-12-2026 12:30:11 IST. UPI Ref No 412345678901."
 */
export const genericParser: BankParser = {
  name: 'SIMULATED_STANDARD',
  canHandle(_from, body) {
    return /credited\s+to\s+VPA\s+[\w.\-]+@[\w.\-]+/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const m = body.match(
      /(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+credited\s+to\s+VPA\s+([\w.\-]+@[\w\-]+)\s+on\s+(\d{2}[-/]\d{2}[-/]\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?\s*(?:IST)?.*?UPI\s+Ref\s+No\.?\s*[:#]?\s*(\d{12})/i
    );
    if (!m) return null;
    const [, amt, vpa, dateStr, timeStr, utr] = m;
    const amountPaise = parseRupeePaise(amt);
    const paidAt = parseIstDateTime(dateStr, timeStr, ctx);
    if (!amountPaise || !paidAt) return null;

    return {
      amountPaise,
      utr,
      vpa: vpa.toLowerCase(),
      paidAt,
      bankFormat: 'SIMULATED_STANDARD',
    };
  },
};

