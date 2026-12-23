export interface ByteRange {
  min: number;
  max: number;
}

export function parseByteRange(value: string | null | undefined): ByteRange | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const number = Number.parseInt(text, 10);
    return { min: number, max: number };
  }
  const match = text.match(/^(\d+)\s*[-:,\s]\s*(\d+)$/);
  if (!match) return null;
  const first = Number.parseInt(match[1], 10);
  const second = Number.parseInt(match[2], 10);
  return { min: Math.min(first, second), max: Math.max(first, second) };
}

export function matchesByteRange(
  size: number | null | undefined,
  range: ByteRange | null,
): boolean {
  if (!range || typeof size !== 'number' || Number.isNaN(size)) return false;
  return size >= range.min && size <= range.max;
}
