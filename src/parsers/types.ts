export interface ParsedBankEmail {
  amountPaise: number;
  utr: string;
  vpa?: string;
  paidAt: number;
  bankFormat: string;
}

export interface BankParserContext {
  from: string;
  to?: string;
  emailDate?: string;
  receivedAt: number;
}

export interface BankParser {
  name: string;
  canHandle(from: string, cleanBody: string): boolean;
  parse(cleanBody: string, ctx: BankParserContext): ParsedBankEmail | null;
}

