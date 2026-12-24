/** Presentation-only helpers. No network, database or Discord state. */
export function progressBar(value: number, total: number, width = 16): string {
  const cells = Number.isFinite(width) ? Math.min(24, Math.max(4, Math.floor(width))) : 16;
  const ratio = Number.isFinite(value) && Number.isFinite(total) && total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const filled = Math.round(cells * ratio);
  return '━'.repeat(filled) + '╌'.repeat(cells - filled);
}
export function progressPercent(value: number, total: number): number {
  return Number.isFinite(value) && Number.isFinite(total) && total > 0 ? Math.round(100 * Math.max(0, Math.min(1, value / total))) : 0;
}
export function displayText(value: unknown, max = 180): string {
  const s = String(value ?? 'Unknown').replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '').replace(/@/g, '＠').trim();
  return (s || 'Unknown').slice(0, max).replace(/[\\`*_~|\[\]<>]/g, '\\$&');
}
export function podium(n: number): string { return n === 0 ? '01' : n === 1 ? '02' : n === 2 ? '03' : String(n + 1).padStart(2, '0'); }
export function httpsArtwork(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 2048) return undefined;
  try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined; } catch { return undefined; }
}
