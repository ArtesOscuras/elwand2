export type HttpStatusTone = 'ok' | 'muted' | 'warn' | 'err';

export function httpStatusTone(status: number | null | undefined): HttpStatusTone {
  if (typeof status !== 'number' || Number.isNaN(status)) return 'warn';
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404) return 'muted';
  if (status >= 520 && status <= 529) return 'warn';
  if (status >= 500) return 'err';
  return 'warn';
}
