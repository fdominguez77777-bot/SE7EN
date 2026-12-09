import type { DateRange } from '../../ui/reporting-period'
import { formatRangeLabel } from '../../ui/reporting-period'

export function startOfLocalDay(reference = new Date()) {
  const date = new Date(reference)
  date.setHours(0, 0, 0, 0)
  return date
}

export function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

export function previousEquivalentRange(range: DateRange): DateRange {
  const duration = range.to.getTime() - range.from.getTime()
  const to = new Date(range.from)
  const from = new Date(range.from.getTime() - duration)
  return {
    from,
    to,
    label: formatRangeLabel(from, to),
  }
}

export function inRange(iso: string, from: Date, to: Date) {
  const time = new Date(iso).getTime()
  return time >= from.getTime() && time < to.getTime()
}

export function percentChange(current: number, previous: number) {
  if (previous === 0 && current === 0) {
    return null
  }
  if (previous === 0) {
    return current > 0 ? 100 : null
  }
  return Math.round(((current - previous) / previous) * 1000) / 10
}

export function interviewRate(interviews: number, applications: number) {
  if (applications <= 0) {
    return null
  }
  return Math.round((interviews / applications) * 1000) / 10
}

/** Daily targets used as 100% on the ranking track. */
export const APPLICATIONS_PER_DAY = 100
export const INTERVIEWS_PER_DAY = 3

const MS_PER_DAY = 24 * 60 * 60 * 1000

export function daysInRange(from: Date, toExclusive: Date) {
  const days = Math.round((toExclusive.getTime() - from.getTime()) / MS_PER_DAY)
  return Math.max(1, days)
}

/** Finish-line goal: perDay for day, ×5 for week, days×perDay for custom. */
export function rankingFinishGoal(
  period: 'day' | 'week' | 'custom',
  range: Pick<DateRange, 'from' | 'to'>,
  perDay: number,
) {
  if (period === 'day') {
    return perDay
  }
  if (period === 'week') {
    return perDay * 5
  }
  return perDay * daysInRange(range.from, range.to)
}

/** Finish-line goal for applications: 100/day, 500/week, days×100 for custom. */
export function applicationFinishGoal(
  period: 'day' | 'week' | 'custom',
  range: Pick<DateRange, 'from' | 'to'>,
) {
  return rankingFinishGoal(period, range, APPLICATIONS_PER_DAY)
}

/** Finish-line goal for interviews: 3/day, 15/week, days×3 for custom. */
export function interviewFinishGoal(
  period: 'day' | 'week' | 'custom',
  range: Pick<DateRange, 'from' | 'to'>,
) {
  return rankingFinishGoal(period, range, INTERVIEWS_PER_DAY)
}

export function formatRate(rate: number | null) {
  if (rate == null) {
    return '—'
  }
  return `${rate.toFixed(1)}%`
}

export function formatSignedPercent(value: number | null) {
  if (value == null) {
    return null
  }
  const rounded = Math.abs(value) >= 10 ? Math.round(value) : value
  const label = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1)
  return `${value > 0 ? '+' : value < 0 ? '' : ''}${label}%`
}

export type DayPoint = {
  date: Date
  key: string
  label: string
  value: number
}

export function dailySeries(
  timestamps: string[],
  from: Date,
  to: Date,
): DayPoint[] {
  const days: DayPoint[] = []
  const cursor = startOfLocalDay(from)
  const end = startOfLocalDay(to)
  while (cursor < end) {
    const next = addDays(cursor, 1)
    const key = `${cursor.getFullYear()}-${cursor.getMonth()}-${cursor.getDate()}`
    days.push({
      date: new Date(cursor),
      key,
      label: cursor.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      }),
      value: 0,
    })
    cursor.setTime(next.getTime())
  }
  const index = new Map(days.map((day, i) => [day.key, i]))
  for (const iso of timestamps) {
    const date = new Date(iso)
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
    const at = index.get(key)
    if (at != null) {
      days[at].value += 1
    }
  }
  return days
}

/**
 * Three metals from where a count sits between the lowest and highest
 * totals on the board right now. Top third is gold, middle third is silver,
 * bottom third is the other metal.
 */
export function rankingMetal(
  value: number,
  minValue: number,
  maxValue: number,
): '1' | '2' | '3' {
  const span = maxValue - minValue
  if (span <= 0) {
    return '1'
  }
  const position = (value - minValue) / span
  if (position >= 2 / 3) {
    return '1'
  }
  if (position >= 1 / 3) {
    return '2'
  }
  return '3'
}

export function assignDenseRanks(values: number[]) {
  if (values.length === 0) {
    return []
  }
  const sorted = [...values].sort((a, b) => b - a)
  const rankByValue = new Map<number, number>()
  let rank = 0
  let previous: number | null = null
  for (const value of sorted) {
    if (value !== previous) {
      rank += 1
      previous = value
      rankByValue.set(value, rank)
    }
  }
  return values.map((value) => rankByValue.get(value) ?? values.length)
}

export function formatPlace(rank: number) {
  const n = Math.trunc(rank)
  const teens = n % 100
  if (teens >= 11 && teens <= 13) {
    return `${n}th`
  }
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

export function placeParts(rank: number) {
  const label = formatPlace(rank)
  const suffix = label.replace(/^\d+/, '')
  return { rank: Math.trunc(rank), suffix, label }
}

export function average(values: number[]) {
  if (values.length === 0) {
    return 0
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length
}
