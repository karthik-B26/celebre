import type { BankParser, BankParserContext, ParsedBankEmail } from './types.js';
import { stripHtmlToText } from './helpers.js';
import { genericParser } from './generic.js';
import { hdfcParser } from './hdfc.js';
import { sbiParser } from './sbi.js';
import { iciciParser } from './icici.js';
import { axisParser } from './axis.js';
import { kotakParser } from './kotak.js';

// Order matters: generic explicit-VPA format or specific bank parsers
const PARSERS: BankParser[] = [
  genericParser,
  hdfcParser,
  sbiParser,
  iciciParser,
  axisParser,
  kotakParser,
];

export function parseBankEmail(rawBody: string, ctx: BankParserContext): ParsedBankEmail | null {
  const cleanBody = stripHtmlToText(rawBody);
  // First try parsers that declare they can handle this sender/body
  for (const parser of PARSERS) {
    if (parser.canHandle(ctx.from, cleanBody)) {
      const parsed = parser.parse(cleanBody, ctx);
      if (parsed) return parsed;
    }
  }
  // Fallback sweep across all parsers in case sender domain differs (e.g., bank subsidiary)
  for (const parser of PARSERS) {
    const parsed = parser.parse(cleanBody, ctx);
    if (parsed) return parsed;
  }
  return null;
}

export { stripHtmlToText } from './helpers.js';
export type { ParsedBankEmail, BankParserContext, BankParser } from './types.js';

