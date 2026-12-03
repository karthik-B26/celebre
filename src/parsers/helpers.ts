import type { BankParserContext } from './types.js';

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function stripHtmlToText(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n+/g, ' ')
    .trim();
}

export function parseRupeePaise(rawAmt: string): number | null {
  const num = Number(rawAmt.replace(/,/g, ''));
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}

/** Parses DD-MM-YYYY, DD-MM-YY, DD/MM/YYYY, or DD-MMM-YYYY/DDMMMYY with optional HH:MM[:SS]. */
export function parseIstDateTime(
  dateStr: string,
  timeStr: string | undefined,
  ctx: BankParserContext
): number | null {
  let day = '';
  let month = '';
  let year = '';

  const numMatch = dateStr.match(/^(\d{2})[-/](\d{2})[-/](\d{2,4})$/);
  if (numMatch) {
    day = numMatch[1];
    month = numMatch[2];
    year = numMatch[3].length === 2 ? `20${numMatch[3]}` : numMatch[3];
  } else {
    const monMatch = dateStr.match(/^(\d{2})[-\s]?([A-Za-z]{3})[-\s]?(\d{2,4})$/);
    if (!monMatch) return null;
    day = monMatch[1];
    month = MONTHS[monMatch[2].toLowerCase()] ?? '';
    year = monMatch[3].length === 2 ? `20${monMatch[3]}` : monMatch[3];
  }
  if (!day || !month || !year) return null;

  if (timeStr) {
    const tMatch = timeStr.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!tMatch) return null;
    const hh = tMatch[1];
    const mm = tMatch[2];
    const ss = tMatch[3] ?? '00';
    const ms = Date.parse(`${year}-${month}-${day}T${hh}:${mm}:${ss}+05:30`);
    return Number.isNaN(ms) ? null : ms;
  }

  // Date-only bank alert: use emailDate/receivedAt if on the exact same IST calendar date
  const fallbackMs = ctx.emailDate ? Date.parse(ctx.emailDate) : ctx.receivedAt;
  if (Number.isNaN(fallbackMs)) return null;
  const istIso = new Date(fallbackMs + 5.5 * 3600_000).toISOString().slice(0, 10);
  if (istIso === `${year}-${month}-${day}`) {
    return fallbackMs;
  }
  // Otherwise noon IST on that date (will safely fall outside 5-min window unless same date)
  return Date.parse(`${year}-${month}-${day}T12:00:00+05:30`);
}

