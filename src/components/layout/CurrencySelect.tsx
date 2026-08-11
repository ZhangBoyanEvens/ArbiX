import { DollarOutlined } from '@ant-design/icons'
import { Select, Tooltip } from 'antd'
import { useCurrency } from '../../context/CurrencyProvider'
import { CURRENCY_OPTIONS, type CurrencyCode } from '../../lib/currency'

export function CurrencySelect() {
  const { currency, setCurrency, ratesLoading, ratesDate } = useCurrency()

  const tip = ratesDate
    ? `Rates updated ${ratesDate} (1 SGD base)`
    : 'Using fallback exchange rates'

  return (
    <Tooltip title={tip}>
      <Select<CurrencyCode>
        className="currency-select"
        size="small"
        value={currency}
        loading={ratesLoading}
        onChange={setCurrency}
        popupMatchSelectWidth={false}
        suffixIcon={<DollarOutlined />}
        options={CURRENCY_OPTIONS.map((c) => ({
          value: c.code,
          label: c.code,
        }))}
        aria-label="Display currency"
      />
    </Tooltip>
  )
}
