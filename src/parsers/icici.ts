import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * ICICI Bank UPI credit alert format:
 * "Dear Customer, Acct XX123 is credited with INR 120.07 on 03-Dec-2026 12:30:11 IST from VPA guest@ybl to VPA studio@icici. UPI Ref 412345678901."
 */
export const iciciParser: BankParser = {
  name: 'ICICI',
  canHandle(from, body) {
    return /icicibank\.com/i.test(from) || /Acct\s+X+\d+\s+is\s+credited\s+with/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const amtMatch = body.match(/credited\s+with\s+(?:INR|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i);
    const utrMatch = body.match(/(?:UPI\s+Ref(?:\s+No\.?)?|Ref\s+No\.?)\s*[:#]?\s*(\d{12})/i);
    const dtMatch = body.match(/\bon\s+(\d{2}[-/][A-Za-z]{3}[-/]\d{2,4}|\d{2}[-/]\d{2}[-/]\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?/i);
    if (!amtMatch || !utrMatch || !dtMatch) return null;

    const amountPaise = parseRupeePaise(amtMatch[1]);
    const paidAt = parseIstDateTime(dtMatch[1], dtMatch[2], ctx);
    if (!amountPaise || !paidAt) return null;

    const toVpaMatch = body.match(/to\s+VPA\s+([\w.\-]+@[\w\-]+)/i);

    return {
      amountPaise,
      utr: utrMatch[1],
      vpa: toVpaMatch ? toVpaMatch[1].replace(/\.+$/, '').toLowerCase() : undefined,
      paidAt,
      bankFormat: 'ICICI',
    };
  },
};
