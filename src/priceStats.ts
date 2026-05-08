/** Parse Carousell-style prices, e.g. S$230, S$1,234.50 */
export function parseListingPrice(raw: string): number | null {
  const t = raw.trim().replace(/^S\$/i, '').replace(/,/g, '')
  const n = Number.parseFloat(t)
  return Number.isFinite(n) ? n : null
}

function mean(values: number[]): number {
  return values.reduce((s, x) => s + x, 0) / values.length
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export type PriceStats = {
  count: number
  mean: number
  median: number
  /** True when mean uses Σ(price×AI_match)/Σ(AI_match); median always unweighted. */
  meanUsesAiWeights: boolean
}

/**
 * Weighted mean: Σ (w_i × x_i) / Σ w_i, w_i = AI match score (0–100).
 * Returns null if no row has both a valid price and a non-null score.
 */
function weightedMeanByAiMatch(
  listings: { price: string; ai_match_score: number | null }[],
): number | null {
  let sumW = 0
  let sumWX = 0
  for (const r of listings) {
    const x = parseListingPrice(r.price)
    const w = r.ai_match_score
    if (x === null || w === null || !Number.isFinite(w)) continue
    const weight = Math.max(0, w)
    if (weight === 0) continue
    sumW += weight
    sumWX += weight * x
  }
  if (sumW <= 0) return null
  return sumWX / sumW
}

export function computePriceStats(
  listings: { price: string; ai_match_score?: number | null }[],
  options?: { useAiMatchWeights?: boolean },
): PriceStats | null {
  const nums = listings
    .map((r) => parseListingPrice(r.price))
    .filter((n): n is number => n !== null)
  if (nums.length === 0) return null

  const useAi = Boolean(options?.useAiMatchWeights)
  let meanVal = mean(nums)
  let meanUsesAiWeights = false

  if (useAi) {
    const rows = listings.map((r) => ({
      price: r.price,
      ai_match_score:
        r.ai_match_score === undefined || r.ai_match_score === null
          ? null
          : r.ai_match_score,
    }))
    const wm = weightedMeanByAiMatch(rows)
    if (wm !== null) {
      meanVal = wm
      meanUsesAiWeights = true
    }
  }

  return {
    count: nums.length,
    mean: meanVal,
    median: median(nums),
    meanUsesAiWeights,
  }
}

export function formatMoney(n: number): string {
  return `S$${n.toLocaleString('en-SG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

const HOURS_PER_MONTH = 24 * 30.4375

/** Format mean hours-since-posted for analytics (from crawler). */
export function formatAvgListedDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return '—'
  if (hours < 36) return `${hours.toFixed(1)} h`
  const days = hours / 24
  if (days < 10) return `${days.toFixed(1)} d`
  const weeks = days / 7
  if (weeks < 12) return `${weeks.toFixed(1)} wk`
  const months = hours / HOURS_PER_MONTH
  return `${months.toFixed(1)} mo`
}
