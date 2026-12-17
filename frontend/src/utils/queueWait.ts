import type { TFunction } from 'i18next';

export function queueWait(t: TFunction, value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? t('execution.milliseconds', { value })
    : t('common.unavailable');
}
