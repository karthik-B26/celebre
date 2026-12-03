import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { parseIstDateTime, parseRupeePaise } from './helpers.js';

/**
 * SBI (State Bank of India) UPI credit alert formats:
 * 1) "Dear SBI User, your A/c X1234-credited by Rs.120.07 on 03Dec26 at 12:30:11 IST transfer from UPI/412345678901/guest@okicici to VPA ravi@oksbi"
 * 2) "Dear Customer, INR 120.07 credited to your A/c XX1234 on 03-12-2026 12:30:11 IST via UPI Ref No 412345678901 (VPA ravi@oksbi)."
 */
export const sbiParser: BankParser = {
  name: 'SBI',
  canHandle(from, body) {
    return /sbi\.co\.in/i.test(from) || /SBI\s+User|your\s+A\/c\s+X+\d+-?credited/i.test(body);
  },
  parse(body: string, ctx: BankParserContext): ParsedBankEmail | null {
    const amtMatch = body.match(/(?:credited\s+by\s+(?:Rs\.?|INR)|(?:Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)\s+credited)\s*([\d,]+(?:\.\d{1,2})?)?/i);
    const rawAmt = amtMatch?.[1] || amtMatch?.[2];
    const utrMatch = body.match(/(?:UPI\/(\d{12})|Ref\s*No\.?\s*[:#]?\s*(\d{12}))/i);
    const utr = utrMatch?.[1] || utrMatch?.[2];
    const dtMatch = body.match(/\bon\s+(\d{2}[-/]\d{2}[-/]\d{2,4}|\d{2}[-\s]?[A-Za-z]{3}[-\s]?\d{2,4})(?:\s+(?:at\s+)?(\d{2}:\d{2}(?::\d{2})?))?/i);
    if (!rawAmt || !utr || !dtMatch) return null;

    const amountPaise = parseRupeePaise(rawAmt);
    const paidAt = parseIstDateTime(dtMatch[1], dtMatch[2], ctx);
    if (!amountPaise || !paidAt) return null;

    const toVpaMatch = body.match(/(?:to\s+VPA|\(VPA)\s+([\w.\-]+@[\w\-]+)/i);

    return {
      amountPaise,
      utr,
      vpa: toVpaMatch ? toVpaMatch[1].replace(/\.+$/, '').toLowerCase() : undefined,
      paidAt,
      bankFormat: 'SBI',
    };
  },
};
