import { formatLocale } from '@app/lib/i18n';

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(formatLocale()).format(value);
}

export function formatSize(bytes: number): string {
  const step = bytes < 1 ? 0 : Math.floor(Math.log(bytes) / Math.log(1024));
  const power = Math.min(step, UNITS.length - 1);
  const value = bytes / 1024 ** power;

  return new Intl.NumberFormat(formatLocale(), {
    style: 'unit',
    unit: UNITS[power],
    maximumFractionDigits: value >= 100 ? 0 : 1,
  }).format(value);
}

export function formatDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  return new Intl.DateTimeFormat(formatLocale(), {
    dateStyle: 'medium',
  }).format(date);
}
