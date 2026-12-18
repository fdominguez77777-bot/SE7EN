import type { CSSProperties } from 'react'
import { Link } from '@/lib/navigation'

import type { DashboardTeamBidder } from '../../api/types'
import { formatPlace } from './metrics'

export type RankingRow = {
  bidder: DashboardTeamBidder
  value: number
  rank: number
}

function Runner({ lead }: { lead: boolean }) {
  return (
    <svg
      viewBox="0 0 56 40"
      className={`race-figure${lead ? ' is-lead' : ''}`}
      aria-hidden="true"
    >
      <g className="race-streak">
        <path d="M1 12h13" />
        <path d="M0 17h16" />
        <path d="M2 22h12" />
        <path d="M1 27h10" />
      </g>
      <ellipse className="race-shadow" cx="32" cy="37.8" rx="13" ry="1.2" />
      <path
        className="race-body"
        d="M38.4 2.4c2.2 0 4 1.8 4 4s-1.8 4-4 4-4-1.8-4-4 1.8-4 4-4zm-9.6 9.1c2.6-2.1 6.4-2.8 10.2-1.5l2.1-.2 1.4 3.4-2.8.3c-2.4-.7-4.8-.2-6.5 1.4l-1.8 1.7 8.6 2.6-.9 3.1-9.8-3-2.4 8.8-3.4-.9 2.6-9.5-2.1-1.1zm12.4 1.2 8.8 5.4-2.1 3.2-8.9-5.5zm-11.2 2.4-8.2-4.1-2 3.1 8.1 4.1zm5.2 8.6 8.8 2.4 3.4 9.6-3.5 1.1-2.9-8.2-7.9-2.2zm-5.8-.6-8.6 6.2-2.6 7.8 3.4 1.1 2.3-6.9 7.6-5.5z"
      />
    </svg>
  )
}

function FinishFlag() {
  const cells = []
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      cells.push(
        <rect
          key={`${col}-${row}`}
          x={3.1 + col * 2.7}
          y={1.15 + row * 2.7}
          width={2.7}
          height={2.7}
          fill={(col + row) % 2 === 0 ? '#f6f6f7' : '#15171b'}
        />,
      )
    }
  }
  return (
    <svg viewBox="0 0 16 23" className="race-flag" aria-hidden="true">
      <path d="M2.4 1.1 V22" />
      <circle cx="2.4" cy="1.15" r="1" />
      {cells}
    </svg>
  )
}

function Lane({
  row,
  ratio,
  isStaff,
  isYou,
  isLeader,
}: {
  row: RankingRow
  ratio: number
  isStaff: boolean
  isYou: boolean
  isLeader: boolean
}) {
  const name = isStaff ? (
    <Link to={`/bidders?bidderId=${row.bidder.id}`} className="race-name">
      {row.bidder.name}
    </Link>
  ) : (
    <span className="race-name">{row.bidder.name}</span>
  )
  const at = `${Math.round(ratio * 1000) / 10}%`

  return (
    <li
      className={`race-lane${isLeader ? ' is-leader' : ''}${isYou ? ' is-you' : ''}`}
    >
      <div className="race-meta">
        {name}
        <span className="race-value">{row.value.toLocaleString()}</span>
      </div>
      <div className="race-track">
        <span className="race-runner" style={{ left: at } as CSSProperties}>
          <Runner lead={isLeader} />
        </span>
      </div>
      <FinishFlag />
    </li>
  )
}

export function TeamRanking({
  rows,
  metricLabel,
  currentUserId,
  isStaff,
  finishGoal,
}: {
  rows: RankingRow[]
  metricLabel: string
  currentUserId?: number
  isStaff: boolean
  /** Fixed finish line (e.g. applications target). Defaults to the top score. */
  finishGoal?: number
}) {
  const ranked = [...rows].sort(
    (a, b) =>
      (a.rank || 999) - (b.rank || 999) ||
      b.value - a.value ||
      a.bidder.name.localeCompare(b.bidder.name),
  )
  const leader = ranked.find((row) => row.rank === 1) ?? null
  const you = currentUserId
    ? ranked.find((row) => row.bidder.id === currentUserId)
    : undefined
  const metric = metricLabel.toLowerCase()
  const yourGap =
    you && leader ? Math.max(0, leader.value - you.value) : null
  const max = Math.max(...ranked.map((row) => row.value), 1)
  const finish = finishGoal != null && finishGoal > 0 ? finishGoal : max
  const showGoal = finishGoal != null && finishGoal > 0

  return (
    <div className="podium">
      {you && you.rank > 0 ? (
        <div className="podium-status" role="status">
          <p>
            You are <strong>{formatPlace(you.rank)}</strong>
            {yourGap != null && leader ? (
              yourGap === 0 ? (
                <> · leading the board</>
              ) : (
                <>
                  {' '}
                  · {yourGap.toLocaleString()} {metric} from 1st (
                  <strong>{leader.bidder.name}</strong>)
                </>
              )
            ) : null}
          </p>
        </div>
      ) : null}

      {ranked.length > 0 ? (
        <div className="race-board">
          {showGoal ? (
            <div className="race-goal">{finish.toLocaleString()}</div>
          ) : null}
          <ol className="race" aria-label={`${metricLabel} ranking`}>
            {ranked.map((row) => (
              <Lane
                key={row.bidder.id}
                row={row}
                ratio={Math.min(row.value / finish, 1)}
                isStaff={isStaff}
                isYou={row.bidder.id === currentUserId}
                isLeader={row.rank === 1 && row.value > 0}
              />
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  )
}
