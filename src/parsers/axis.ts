import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * Axis Bank UPI credit alert format:
 * "INR 120.07 credited to A/c no. XX1234 on 03-12-2026 12:30:11 IST via UPI/P2M/412345678901/guest@okaxis. Ref No. 412345678901."
 */
export const axisParser: BankParser = {
  name: 'AXIS',
  canHandle(from, body) {
    return /axisbank\.com/i.test(from) || /credited\s+to\s+A\/c\s+no\.\s+X+\d+/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const amtMatch = body.match(/(?:INR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)\s+credited\s+to\s+A\/c/i);
    const utrMatch = body.match(/(?:UPI\/P2[AM]\/(\d{12})|(?:UPI\s+)?Ref\.?\s*No\.?\s*[:#]?\s*(\d{12}))/i);
    const utr = utrMatch?.[1] || utrMatch?.[2];
    const dtMatch = body.match(/\bon\s+(\d{2}[-/]\d{2}[-/]\d{2,4}|\d{2}[-/][A-Za-z]{3}[-/]\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?/i);
    if (!amtMatch || !utr || !dtMatch) return null;

    const amountPaise = parseRupeePaise(amtMatch[1]);
    const paidAt = parseIstDateTime(dtMatch[1], dtMatch[2], ctx);
    if (!amountPaise || !paidAt) return null;

    const toVpaMatch = body.match(/(?:to\s+VPA|credited\s+to\s+VPA)\s+([\w.\-]+@[\w\-]+)/i);

    return {
      amountPaise,
      utr,
      vpa: toVpaMatch ? toVpaMatch[1].replace(/\.+$/, '').toLowerCase() : undefined,
      paidAt,
      bankFormat: 'AXIS',
    };
  },
};

