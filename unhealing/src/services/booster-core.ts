import { createHash, randomBytes } from 'node:crypto';

export const ACTIVE_REQUEST_STATES = ['DRAFT', 'REVIEW', 'CHANGES', 'PROCESSING'];
export const BOOST_TYPES = new Set([8, 9, 10, 11]);
export const MAX_IMAGE_BYTES = 256 * 1024;

export function boostQuantity(content: string): number {
  const s = content.trim();
  if (!/^\d+$/.test(s)) return 1;
  const n = Number(s);
  // A system message normally represents a single boost, or an explicit bundle.
  return Number.isSafeInteger(n) && n >= 1 && n <= 100 ? n : 1;
}
export function makeCode(): string {
  return 'UNH-' + randomBytes(12).toString('hex').toUpperCase().match(/.{4}/g)!.join('-');
}
export function codeDigest(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  if (!/^UNH[0-9A-F]{24}$/.test(code)) return null;
  return createHash('sha256').update(code).digest('hex');
}
export function roleName(input: string): string | null {
  const v = input.trim().normalize('NFKC');
  if (!v || v.length > 80 || /[\p{C}]/u.test(v) || /@everyone|@here|<@|<#/i.test(v)) return null;
  if (/^(?:server\s*)?(?:owner|administrator|admin|moderator|mod|staff|manager|server manager|developer|support team)$/i.test(v)) return null;
  return v;
}
const namedColors: Record<string, string> = {red:'FF0000',blue:'3498DB',green:'2ECC71',purple:'9B59B6',pink:'FF69B4',white:'FFFFFF',black:'000000',orange:'E67E22',yellow:'F1C40F',cyan:'00FFFF',gray:'95A5A6',grey:'95A5A6'};
export function roleColor(input: string): number | null {
  const raw = input.trim().toLowerCase();
  const hex = Object.hasOwn(namedColors,raw) ? namedColors[raw] : raw.replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : null;
}
export function colorHex(color: number): string { return '#' + color.toString(16).padStart(6,'0').toUpperCase(); }
export function isUnicodeIcon(s: string): boolean {
  if (!s || s.length > 32 || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(s)) return false;
  return [...new Intl.Segmenter(undefined, {granularity:'grapheme'}).segment(s)].length === 1;
}
export function imageKind(data: Uint8Array): 'png'|'jpeg'|'webp'|null {
  const b = Buffer.from(data);
  if (b.length > MAX_IMAGE_BYTES || b.length < 12) return null;
  if (b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (b[0]===255 && b[1]===216 && b[2]===255) return 'jpeg';
  if (b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP') return 'webp';
  return null;
}
