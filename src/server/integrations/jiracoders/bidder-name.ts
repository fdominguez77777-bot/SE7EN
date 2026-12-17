export function normalizeBidderName(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeBidderEmail(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase();
}

/** Small edit distance for near-miss spellings (Maani vs Manni). */
export function bidderNameDistance(left: string, right: string) {
  if (left === right) {
    return 0;
  }
  const a = left;
  const b = right;
  if (Math.abs(a.length - b.length) > 2) {
    return Math.max(a.length, b.length);
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const matrix: number[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => 0),
  );
  for (let i = 0; i < rows; i += 1) {
    matrix[i][0] = i;
  }
  for (let j = 0; j < cols; j += 1) {
    matrix[0][j] = j;
  }
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }
  return matrix[a.length][b.length];
}

function maxFuzzyDistance(name: string) {
  if (name.length >= 6) {
    return 2;
  }
  if (name.length >= 4) {
    return 1;
  }
  return 0;
}

export function matchBidderIdByName(
  name: string | null | undefined,
  bidders: Array<{ id: number; name: string }>,
): number | null {
  const key = normalizeBidderName(name);
  if (!key) {
    return null;
  }
  const exact = bidders
    .filter((bidder) => normalizeBidderName(bidder.name) === key)
    .sort((left, right) => left.id - right.id);
  if (exact.length > 0) {
    return exact[0]?.id ?? null;
  }

  // Jira short handles ("muh") onto the one local name they uniquely prefix
  // ("Muhammad"). Require 3+ chars so tiny stubs like "al" stay ambiguous.
  if (key.length >= 3) {
    const prefixed = bidders
      .filter((bidder) => {
        const name = normalizeBidderName(bidder.name);
        return name.length > key.length && name.startsWith(key);
      })
      .sort((left, right) => left.id - right.id);
    if (prefixed.length === 1) {
      return prefixed[0]?.id ?? null;
    }
  }

  const fuzzyLimit = maxFuzzyDistance(key);
  if (fuzzyLimit <= 0) {
    return null;
  }
  const near = bidders
    .map((bidder) => ({
      id: bidder.id,
      distance: bidderNameDistance(key, normalizeBidderName(bidder.name)),
    }))
    .filter((row) => row.distance > 0 && row.distance <= fuzzyLimit)
    .sort(
      (left, right) =>
        left.distance - right.distance || left.id - right.id,
    );
  if (near.length === 0) {
    return null;
  }
  // Only credit when one bidder is clearly closest (no tie at best distance).
  if (near.length > 1 && near[0].distance === near[1].distance) {
    return null;
  }
  return near[0]?.id ?? null;
}

export function matchBidderIdByEmail(
  email: string | null | undefined,
  bidders: Array<{ id: number; email: string }>,
): number | null {
  const key = normalizeBidderEmail(email);
  if (!key) {
    return null;
  }
  const matches = bidders
    .filter((bidder) => normalizeBidderEmail(bidder.email) === key)
    .sort((left, right) => left.id - right.id);
  return matches[0]?.id ?? null;
}

/** The local bidder a profile is assigned to; null when unassigned or ambiguous. */
export function matchBidderIdByProfile(
  profileName: string | null | undefined,
  bidders: Array<{ id: number; profileKeys?: string[] }>,
): number | null {
  const key = normalizeBidderName(profileName);
  if (!key) {
    return null;
  }
  const owners = bidders.filter((bidder) => bidder.profileKeys?.includes(key));
  return owners.length === 1 ? owners[0].id : null;
}

/**
 * Credit the local member who owns the profile being applied with.
 * Jira's bidder field can stay stale after a reassignment (Cameron Hicks apps
 * still arrive as bidder "Muhammad"), so profile assignment wins, then the
 * Jira bidder name as a profile key (Edward Ellis → Vincent), then the local
 * member name / short handle (muh → Muhammad).
 */
export function creditApplicationBidderId(
  bidderName: string | null | undefined,
  profileName: string | null | undefined,
  bidders: Array<{ id: number; name: string; profileKeys?: string[] }>,
): number | null {
  return (
    matchBidderIdByProfile(profileName, bidders) ??
    matchBidderIdByProfile(bidderName, bidders) ??
    matchBidderIdByName(bidderName, bidders)
  );
}

/** Prefer the calendar assignment, then the connected Gmail. */
export function creditInterviewBidderId(
  event: { bidderId?: number | null; email?: string | null },
  people: Array<{ id: number; email: string }>,
): number | null {
  const assigned = event.bidderId;
  if (assigned != null && people.some((row) => row.id === assigned)) {
    return assigned;
  }
  return matchBidderIdByEmail(event.email, people);
}

export const JIRA_STATS_TIME_ZONE = 'America/Chicago';

/** JiraCoders bidder stats require MM/DD/YYYY with leading zeros. */
export function formatJiraStatsDate(
  value: Date,
  timeZone = JIRA_STATS_TIME_ZONE,
) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('month')}/${pick('day')}/${pick('year')}`;
}

/** Convert a half-open [from, to) window into inclusive Jira stats dates. */
export function jiraStatsRange(from?: Date, to?: Date) {
  return {
    fromDate: from ? formatJiraStatsDate(from) : undefined,
    toDate: to ? formatJiraStatsDate(new Date(to.getTime() - 1)) : undefined,
  };
}

export type JiraBidderIdentity = {
  name: string;
  username: string | null;
};

/**
 * Pair each local member with the Jira bidder stats row that belongs to them.
 * Exact names win, then the Jira username against an assigned profile, then a
 * Jira name that is the first word of the local name (Antony → Antony waithaka).
 */
export function jiraBidderIdentityByLocalId(
  stats: Array<{ name?: string | null; username?: string | null }>,
  bidders: Array<{ id: number; name: string; profileKeys?: string[] }>,
): Map<number, JiraBidderIdentity> {
  const assigned = new Map<number, JiraBidderIdentity>();
  const used = new Set<number>();

  const claim = (
    id: number | null,
    stat: { name?: string | null; username?: string | null },
  ) => {
    const name = (stat.name ?? '').trim();
    if (id == null || used.has(id) || !name) {
      return;
    }
    used.add(id);
    const username = (stat.username ?? '').trim();
    assigned.set(id, { name, username: username || null });
  };

  const open = () => bidders.filter((bidder) => !used.has(bidder.id));

  for (const stat of stats) {
    const key = normalizeBidderName(stat.name);
    if (!key) {
      continue;
    }
    const exact = open().filter(
      (bidder) => normalizeBidderName(bidder.name) === key,
    );
    if (exact.length === 1) {
      claim(exact[0]?.id ?? null, stat);
    }
  }

  for (const stat of stats) {
    const key = normalizeBidderName(stat.username);
    if (!key) {
      continue;
    }
    const owners = open().filter((bidder) => bidder.profileKeys?.includes(key));
    if (owners.length === 1) {
      claim(owners[0]?.id ?? null, stat);
    }
  }

  for (const stat of stats) {
    const key = normalizeBidderName(stat.name);
    if (!key) {
      continue;
    }
    const prefixed = open().filter((bidder) => {
      const name = normalizeBidderName(bidder.name);
      return (
        name.startsWith(`${key} `) ||
        (key.length >= 3 && name.length > key.length && name.startsWith(key))
      );
    });
    if (prefixed.length === 1) {
      claim(prefixed[0]?.id ?? null, stat);
    }
  }

  for (const stat of stats) {
    claim(matchBidderIdByName(stat.name, open()), stat);
  }

  return assigned;
}

export function countsFromBidderStats(
  stats: Array<{ name?: string | null; applicationsCount?: number | null }>,
  bidders: Array<{ id: number; name: string }>,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const bidder of bidders) {
    counts.set(bidder.id, 0);
  }
  for (const row of stats) {
    const bidderId = matchBidderIdByName(row.name ?? null, bidders);
    if (bidderId == null) {
      continue;
    }
    // Sum when several Jira handles map onto one local member (muh + Muhammad).
    counts.set(
      bidderId,
      (counts.get(bidderId) ?? 0) + (Number(row.applicationsCount) || 0),
    );
  }
  return counts;
}

export function sumCountMap(counts: Map<number, number>) {
  let total = 0;
  for (const value of counts.values()) {
    total += value;
  }
  return total;
}

/** Only Applied rows count. Draft stays on the applications list and out of totals. */
export function countsTowardApplicationTotal(status: string | null | undefined) {
  const normalized = (status ?? '').trim().toLowerCase();
  return normalized === 'applied';
}

export function countApplicationsByBidderName(
  applications: Array<{
    bidderName: string | null | undefined;
    status?: string | null;
  }>,
  bidders: Array<{ id: number; name: string }>,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const application of applications) {
    if (
      application.status != null &&
      !countsTowardApplicationTotal(application.status)
    ) {
      continue;
    }
    const bidderId = matchBidderIdByName(application.bidderName, bidders);
    if (bidderId == null) {
      continue;
    }
    counts.set(bidderId, (counts.get(bidderId) ?? 0) + 1);
  }
  return counts;
}
