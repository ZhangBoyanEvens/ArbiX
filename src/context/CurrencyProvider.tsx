import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  BASE_CURRENCY,
  CURRENCY_OPTIONS,
  FALLBACK_RATES,
  convertToSgd,
  formatMoney,
  formatPriceLabel,
  readStoredCurrency,
  writeStoredCurrency,
  type CurrencyCode,
} from '../lib/currency'

type CurrencyContextValue = {
  currency: CurrencyCode
  setCurrency: (code: CurrencyCode) => void
  rates: Record<CurrencyCode, number>
  ratesLoading: boolean
  ratesDate: string | null
  formatPrice: (amountSgd: number | null | undefined) => string
  formatListingPrice: (raw: string | undefined) => string
  toSgd: (displayAmount: number) => number
  currencySymbol: string
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null)

const RATE_REFRESH_MS = 60 * 60 * 1000

async function fetchRates(): Promise<{
  rates: Record<CurrencyCode, number>
  date: string | null
}> {
  const targets = CURRENCY_OPTIONS.map((c) => c.code).filter((c) => c !== BASE_CURRENCY)
  const url = `https://api.frankfurter.app/latest?from=${BASE_CURRENCY}&to=${targets.join(',')}`
  const res = await fetch(url)
  if (!res.ok) throw new Error('rate fetch failed')
  const data = (await res.json()) as {
    date?: string
    rates?: Partial<Record<CurrencyCode, number>>
  }
  const rates = { ...FALLBACK_RATES }
  for (const code of targets) {
    const v = data.rates?.[code]
    if (typeof v === 'number' && Number.isFinite(v)) {
      rates[code] = v
    }
  }
  return { rates, date: data.date ?? null }
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<CurrencyCode>(readStoredCurrency)
  const [rates, setRates] = useState<Record<CurrencyCode, number>>(FALLBACK_RATES)
  const [ratesLoading, setRatesLoading] = useState(true)
  const [ratesDate, setRatesDate] = useState<string | null>(null)

  const loadRates = useCallback(async () => {
    setRatesLoading(true)
    try {
      const next = await fetchRates()
      setRates(next.rates)
      setRatesDate(next.date)
    } catch {
      setRates(FALLBACK_RATES)
      setRatesDate(null)
    } finally {
      setRatesLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRates()
    const timer = window.setInterval(() => void loadRates(), RATE_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [loadRates])

  const setCurrency = useCallback((code: CurrencyCode) => {
    setCurrencyState(code)
    writeStoredCurrency(code)
  }, [])

  const formatPrice = useCallback(
    (amountSgd: number | null | undefined) => formatMoney(amountSgd, currency, rates),
    [currency, rates],
  )

  const formatListingPrice = useCallback(
    (raw: string | undefined) => formatPriceLabel(raw, currency, rates),
    [currency, rates],
  )

  const toSgd = useCallback(
    (displayAmount: number) => convertToSgd(displayAmount, currency, rates),
    [currency, rates],
  )

  const currencySymbol = useMemo(
    () => CURRENCY_OPTIONS.find((c) => c.code === currency)?.symbol ?? 'S$',
    [currency],
  )

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      setCurrency,
      rates,
      ratesLoading,
      ratesDate,
      formatPrice,
      formatListingPrice,
      toSgd,
      currencySymbol,
    }),
    [
      currency,
      setCurrency,
      rates,
      ratesLoading,
      ratesDate,
      formatPrice,
      formatListingPrice,
      toSgd,
      currencySymbol,
    ],
  )

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext)
  if (!ctx) {
    throw new Error('useCurrency must be used within CurrencyProvider')
  }
  return ctx
}
