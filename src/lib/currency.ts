export type CurrencyCode = 'SGD' | 'USD' | 'HKD' | 'CNY' | 'MYR' | 'EUR' | 'GBP' | 'JPY'

export const BASE_CURRENCY: CurrencyCode = 'SGD'

export const CURRENCY_STORAGE_KEY = 'arbix-display-currency'

export type CurrencyOption = {
  code: CurrencyCode
  label: string
  symbol: string
  locale: string
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'SGD', label: 'Singapore Dollar', symbol: 'S$', locale: 'en-SG' },
  { code: 'USD', label: 'US Dollar', symbol: '$', locale: 'en-US' },
  { code: 'HKD', label: 'Hong Kong Dollar', symbol: 'HK$', locale: 'zh-HK' },
  { code: 'CNY', label: 'Chinese Yuan', symbol: '¥', locale: 'zh-CN' },
  { code: 'MYR', label: 'Malaysian Ringgit', symbol: 'RM', locale: 'ms-MY' },
  { code: 'EUR', label: 'Euro', symbol: '€', locale: 'de-DE' },
  { code: 'GBP', label: 'British Pound', symbol: '£', locale: 'en-GB' },
  { code: 'JPY', label: 'Japanese Yen', symbol: '¥', locale: 'ja-JP' },
]

/** Fallback rates (1 SGD → target) when the live API is unavailable. */
export const FALLBACK_RATES: Record<CurrencyCode, number> = {
  SGD: 1,
  USD: 0.7711,
  HKD: 6.0484,
  CNY: 5.2393,
  MYR: 3.1569,
  EUR: 0.67741,
  GBP: 0.58239,
  JPY: 125.46,
}

const SGD_PRICE_RE = /^S\$\s*([\d,]+(?:\.\d+)?)/i

export function currencyMeta(code: CurrencyCode): CurrencyOption {
  return CURRENCY_OPTIONS.find((c) => c.code === code) ?? CURRENCY_OPTIONS[0]
}

export function readStoredCurrency(): CurrencyCode {
  try {
    const raw = localStorage.getItem(CURRENCY_STORAGE_KEY)
    if (raw && CURRENCY_OPTIONS.some((c) => c.code === raw)) {
      return raw as CurrencyCode
    }
  } catch {
    /* ignore */
  }
  return BASE_CURRENCY
}

export function writeStoredCurrency(code: CurrencyCode): void {
  try {
    localStorage.setItem(CURRENCY_STORAGE_KEY, code)
  } catch {
    /* ignore */
  }
}

export function parseSgdPriceString(raw: string | undefined | null): number | null {
  if (!raw) return null
  const m = raw.trim().match(SGD_PRICE_RE)
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export function convertFromSgd(
  amountSgd: number,
  target: CurrencyCode,
  rates: Record<CurrencyCode, number>,
): number {
  const rate = rates[target] ?? 1
  return amountSgd * rate
}

export function convertToSgd(
  amountDisplay: number,
  source: CurrencyCode,
  rates: Record<CurrencyCode, number>,
): number {
  const rate = rates[source] ?? 1
  if (rate <= 0) return amountDisplay
  return amountDisplay / rate
}

export function formatMoney(
  amountSgd: number | null | undefined,
  target: CurrencyCode,
  rates: Record<CurrencyCode, number>,
): string {
  if (amountSgd == null || !Number.isFinite(amountSgd)) return '—'
  const meta = currencyMeta(target)
  const converted = convertFromSgd(amountSgd, target, rates)
  const fractionDigits = target === 'JPY' ? 0 : 2
  const formatted = converted.toLocaleString(meta.locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })
  return `${meta.symbol}${formatted}`
}

export function formatPriceLabel(
  raw: string | undefined,
  target: CurrencyCode,
  rates: Record<CurrencyCode, number>,
): string {
  if (!raw?.trim()) return '—'
  const sgd = parseSgdPriceString(raw)
  if (sgd == null) return raw
  return formatMoney(sgd, target, rates)
}
