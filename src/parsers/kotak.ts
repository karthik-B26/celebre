import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * Kotak Mahindra Bank UPI credit alert format:
 * "Received Rs.120.07 in your Kotak Bank A/c XX1234 on 03-12-2026 12:30:11 IST via UPI. UPI Ref: 412345678901."
 */
export const kotakParser: BankParser = {
  name: 'KOTAK',
  canHandle(from, body) {
    return /kotak\.com/i.test(from) || /Kotak\s+Bank\s+A\/c/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const amtMatch = body.match(/Received\s+(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const utrMatch = body.match(/UPI\s+Ref\s*[:#]?\s*(\d{12})/i);
    const dtMatch = body.match(/\bon\s+(\d{2}[-/]\d{2}[-/]\d{2,4}|\d{2}[-/][A-Za-z]{3}[-/]\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?/i);
    if (!amtMatch || !utrMatch || !dtMatch) return null;

    const amountPaise = parseRupeePaise(amtMatch[1]);
    const paidAt = parseIstDateTime(dtMatch[1], dtMatch[2], ctx);
    if (!amountPaise || !paidAt) return null;

    const toVpaMatch = body.match(/(?:to\s+VPA|credited\s+to\s+VPA)\s+([\w.\-]+@[\w\-]+)/i);

    return {
      amountPaise,
      utr: utrMatch[1],
      vpa: toVpaMatch ? toVpaMatch[1].replace(/\.+$/, '').toLowerCase() : undefined,
      paidAt,
      bankFormat: 'KOTAK',
    };
  },
};

