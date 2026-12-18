import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';

import { BidderProfile } from '../../bidder-profiles/bidder-profile.entity';
import {
  applicationInCallerScope,
  fullProfileName,
  profileScopeKeys,
} from '../../callers/caller.rules';
import { CallersService } from '../../callers/callers.service';
import { UsersService } from '../../users/users.service';
import { User } from '../../users/user.entity';
import { UserRole } from '../../users/user-role.enum';
import { singleflight } from '../../cache/singleflight';
import { utcDateKey } from '../../reporting/chicago-day';
import {
  ApplicationColumnFilters,
  hasApplicationColumnFilters,
  matchesApplicationColumnFilters,
} from './application-column-filter';
import {
  countsFromBidderStats,
  countsTowardApplicationTotal,
  creditApplicationBidderId,
  JIRA_STATS_TIME_ZONE,
  jiraBidderIdentityByLocalId,
  jiraStatsRange,
  normalizeBidderName,
} from './bidder-name';
import { JiracodersClient } from './jiracoders.client';
import {
  ApplicationBidderOption,
  ApplicationTableDetail,
  ApplicationTableRow,
  mapApplicationDetails,
  mapApplicationListItem,
} from './jiracoders.mapper';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const FETCH_BATCH = 8;
const CACHE_MS = 15_000;

export type CreditedApplication = {
  id: number;
  bidderId: number | null;
  bidderName: string | null;
  companyName: string;
  appliedAt: Date;
};

@Injectable()
export class JiracodersApplicationsService {
  private readonly listCache: Map<
    string,
    { at: number; items: ApplicationTableRow[] }
  >;
  private readonly listInflight: Map<string, Promise<ApplicationTableRow[]>>;

  constructor(
    private readonly client: JiracodersClient,
    private readonly users: UsersService,
    private readonly callers: CallersService,
    @InjectRepository(BidderProfile)
    private readonly profiles: Repository<BidderProfile>,
  ) {
    this.listCache = new Map();
    this.listInflight = new Map();
  }

  async list(
    actor: User,
    query: {
      page?: number;
      limit?: number;
      keyword?: string;
      status?: string;
      cursor?: string;
      bidderId?: number;
      fromDate?: string;
      toDate?: string;
      company?: string;
      position?: string;
      source?: string;
      statusContains?: string;
      applied?: string;
      profileName?: string;
      bidderName?: string;
    },
  ): Promise<{
    items: ApplicationTableRow[];
    count: number | null;
    page: number;
    limit: number;
  }> {
    const columnFilters = columnFiltersFromQuery(query);
    const bidderFilter =
      query.bidderId && query.bidderId > 0 ? query.bidderId : undefined;
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    if (actor.role === UserRole.CALLER) {
      return this.listForCaller(actor, query, columnFilters, page, limit);
    }
    const bidders = await this.loadLocalBidders();
    const hideAdminApps = actor.role !== UserRole.ADMIN;
    const adminOwned = hideAdminApps
      ? await this.loadAdminOwnership()
      : emptyAdminOwnership();
    const needsScan = Boolean(
      bidderFilter ||
        query.fromDate ||
        query.toDate ||
        hasApplicationColumnFilters(columnFilters),
    );

    if (needsScan) {
      let credited = await this.collectMapped(query, bidders);
      if (hideAdminApps) {
        credited = credited.filter(
          (row) => !isAdminOwnedApplication(row, adminOwned),
        );
      }
      if (bidderFilter) {
        credited = credited.filter((row) => row.bidderId === bidderFilter);
      }
      if (query.fromDate || query.toDate) {
        credited = credited.filter((row) =>
          inInclusiveDateRange(row.appliedAt, query.fromDate, query.toDate),
        );
      }
      credited = credited.filter((row) =>
        matchesApplicationColumnFilters(row, columnFilters),
      );
      const start = (page - 1) * limit;
      return {
        items: credited.slice(start, start + limit),
        count: credited.length,
        page,
        limit,
      };
    }

    if (hideAdminApps) {
      return this.listHidingAdminApps(query, bidders, adminOwned, page, limit);
    }

    const list = await this.client.listApplications({
      page,
      limit,
      keyword: query.keyword,
      status: query.status,
      cursor: query.cursor,
      fromDate: query.fromDate,
      toDate: query.toDate,
      includeCount: true,
    });
    const rows = Array.isArray(list.data) ? list.data : [];
    const items = rows
      .map((row) => mapApplicationListItem(row, bidders))
      .filter((row): row is ApplicationTableRow => row !== null);

    return {
      items,
      count: list.count ?? items.length,
      page,
      limit,
    };
  }

  /** Callers only see applications for their assigned profiles, without bidder names. */
  private async listForCaller(
    actor: User,
    query: {
      keyword?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
    },
    columnFilters: ApplicationColumnFilters,
    page: number,
    limit: number,
  ) {
    const scope = profileScopeKeys(await this.callers.scopeFor(actor.id));
    if (scope.names.size === 0) {
      return { items: [], count: 0, page, limit };
    }
    const rows = (await this.collectMapped(query, await this.loadLocalBidders()))
      .filter((row) => applicationInCallerScope(row.profileName, scope))
      .filter(
        (row) =>
          !(query.fromDate || query.toDate) ||
          inInclusiveDateRange(row.appliedAt, query.fromDate, query.toDate),
      )
      .map(withoutBidder)
      .filter((row) => matchesApplicationColumnFilters(row, columnFilters));
    const start = (page - 1) * limit;
    return {
      items: rows.slice(start, start + limit),
      count: rows.length,
      page,
      limit,
    };
  }

  /** Page through Jira without a full scan; skip apps credited to local admins. */
  private async listHidingAdminApps(
    query: {
      keyword?: string;
      status?: string;
      cursor?: string;
      fromDate?: string;
      toDate?: string;
    },
    bidders: ApplicationBidderOption[],
    adminOwned: AdminOwnership,
    page: number,
    limit: number,
  ): Promise<{
    items: ApplicationTableRow[];
    count: number | null;
    page: number;
    limit: number;
  }> {
    const skip = (page - 1) * limit;
    const items: ApplicationTableRow[] = [];
    let visibleSeen = 0;
    let jiraPage = 1;
    let upstreamCount: number | null = null;

    while (items.length < limit && jiraPage <= MAX_PAGES) {
      const list = await this.client.listApplications({
        page: jiraPage,
        limit: PAGE_SIZE,
        keyword: query.keyword,
        status: query.status,
        cursor: jiraPage === 1 ? query.cursor : undefined,
        fromDate: query.fromDate,
        toDate: query.toDate,
        includeCount: jiraPage === 1,
      });
      if (jiraPage === 1 && typeof list.count === 'number') {
        upstreamCount = list.count;
      }
      const rows = Array.isArray(list.data) ? list.data : [];
      for (const row of rows) {
        const mapped = mapApplicationListItem(row, bidders);
        if (!mapped) {
          continue;
        }
        if (isAdminOwnedApplication(mapped, adminOwned)) {
          continue;
        }
        if (visibleSeen >= skip && items.length < limit) {
          items.push(mapped);
        }
        visibleSeen += 1;
      }
      if (rows.length < PAGE_SIZE) {
        break;
      }
      jiraPage += 1;
    }

    return { items, count: upstreamCount, page, limit };
  }

  async getOne(id: number, actor: User): Promise<ApplicationTableDetail> {
    const [details, bidders, adminOwned] = await Promise.all([
      this.client.getApplicationDetails(id),
      this.loadLocalBidders(),
      this.loadAdminOwnership(),
    ]);
    const mapped = details.data
      ? mapApplicationDetails(details.data, bidders)
      : null;
    if (!mapped) {
      throw new NotFoundException('Job application not found.');
    }
    if (actor.role === UserRole.CALLER) {
      const scope = profileScopeKeys(await this.callers.scopeFor(actor.id));
      if (!applicationInCallerScope(mapped.profileName, scope)) {
        throw new ForbiddenException(
          'This application belongs to a profile that is not assigned to you.',
        );
      }
      return withoutBidder(mapped);
    }
    if (
      actor.role !== UserRole.ADMIN &&
      isAdminOwnedApplication(mapped, adminOwned)
    ) {
      throw new ForbiddenException(
        'You cannot view applications credited to an admin.',
      );
    }
    return mapped;
  }

  async listBidders(actor: User): Promise<ApplicationBidderOption[]> {
    if (actor.role === UserRole.CALLER) {
      return [];
    }
    const loaded = await this.loadLocalBidders();
    const visible =
      actor.role === UserRole.ADMIN
        ? loaded
        : loaded.filter((bidder) => bidder.role !== UserRole.ADMIN);
    try {
      const envelope = await this.client.listBidderStats();
      const stats = Array.isArray(envelope.data) ? envelope.data : [];
      const counts = countsFromBidderStats(stats, visible);
      const identity = jiraBidderIdentityByLocalId(stats, visible);
      return visible
        .map(({ profileKeys: _profileKeys, ...bidder }) => {
          const jira = identity.get(bidder.id);
          return {
            ...bidder,
            applicationsCount: counts.get(bidder.id) ?? 0,
            jiraName: jira?.name ?? null,
            jiraUsername: jira?.username ?? null,
          };
        })
        .sort((left, right) => left.name.localeCompare(right.name));
    } catch {
      return visible
        .map(({ profileKeys: _profileKeys, ...bidder }) => bidder)
        .sort((left, right) => left.name.localeCompare(right.name));
    }
  }

  /**
   * Raw JiraCoders application total for a half-open window.
   * Sums every upstream bidder row — not remapped to local members.
   */
  async jiraApplicationTotal(from?: Date, to?: Date): Promise<number> {
    const range = jiraStatsRange(from, to);
    const envelope = await this.client.listBidderStats({
      fromDate: range.fromDate,
      toDate: range.toDate,
      timezone: JIRA_STATS_TIME_ZONE,
    });
    const stats = Array.isArray(envelope.data) ? envelope.data : [];
    let total = 0;
    for (const row of stats) {
      total += Number(row.applicationsCount) || 0;
    }
    return total;
  }

  async applicationCountsByBidder(
    from?: Date,
    to?: Date,
  ): Promise<Map<number, number>> {
    const bidders = await this.loadLocalBidders();
    const credited = await this.creditedApplications(from, to);
    const counts = new Map<number, number>();
    for (const row of credited) {
      if (row.bidderId != null) {
        counts.set(row.bidderId, (counts.get(row.bidderId) ?? 0) + 1);
      }
    }
    for (const bidder of bidders) {
      if (!counts.has(bidder.id)) {
        counts.set(bidder.id, 0);
      }
    }
    return counts;
  }

  async creditedApplications(
    from?: Date,
    to?: Date,
    fresh = false,
  ): Promise<CreditedApplication[]> {
    const bidders = await this.loadLocalBidders();
    // Upstream list ignores from/to dates; fetch all statuses so draft + applied
    // both count toward dashboard and team totals.
    const mapped = await this.collectMapped(
      {
        fromDate: from ? utcDateKey(from) : undefined,
        toDate: to ? utcDateKey(new Date(to.getTime() - 1)) : undefined,
      },
      bidders,
      fresh,
    );
    return mapped
      .map((row) => {
        const appliedAt = parseAppliedAt(row.appliedAt);
        if (!appliedAt) {
          return null;
        }
        if (from && appliedAt.getTime() < from.getTime()) {
          return null;
        }
        if (to && appliedAt.getTime() >= to.getTime()) {
          return null;
        }
        if (!countsTowardApplicationTotal(row.status)) {
          return null;
        }
        return {
          id: row.id,
          bidderId: row.bidderId,
          bidderName: row.bidderName,
          companyName: row.companyName,
          appliedAt,
        };
      })
      .filter((row): row is CreditedApplication => row !== null);
  }

  private async collectMapped(
    query: {
      keyword?: string;
      status?: string;
      fromDate?: string;
      toDate?: string;
    },
    bidders: ApplicationBidderOption[],
    fresh = false,
  ): Promise<ApplicationTableRow[]> {
    const cacheKey = JSON.stringify({
      keyword: query.keyword ?? '',
      status: query.status ?? '',
      fromDate: query.fromDate ?? '',
      toDate: query.toDate ?? '',
    });
    const cached = this.listCache.get(cacheKey);
    if (!fresh && cached && Date.now() - cached.at < CACHE_MS) {
      // Re-credit with current profile assignments; cached rows can go stale
      // after a profile is moved between members.
      return cached.items.map((row) => recreditMappedRow(row, bidders));
    }
    return singleflight(this.listInflight, cacheKey, async () => {
      const again = this.listCache.get(cacheKey);
      if (!fresh && again && Date.now() - again.at < CACHE_MS) {
        return again.items.map((row) => recreditMappedRow(row, bidders));
      }

      const first = await this.client.listApplications({
        page: 1,
        limit: PAGE_SIZE,
        keyword: query.keyword,
        status: query.status,
        fromDate: query.fromDate,
        toDate: query.toDate,
        includeCount: true,
      });
      const firstRows = Array.isArray(first.data) ? first.data : [];
      const items: ApplicationTableRow[] = [];
      pushMapped(firstRows, bidders, items);

      const total = typeof first.count === 'number' ? first.count : null;
      const pageCount =
        total != null
          ? Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)))
          : MAX_PAGES;
      const fromBound = query.fromDate ? startOfQueryDate(query.fromDate) : null;

      if (
        firstRows.length === PAGE_SIZE &&
        pageCount > 1 &&
        !pageIsOlderThan(firstRows, fromBound)
      ) {
        const remaining = Array.from({ length: pageCount - 1 }, (_, index) => index + 2);
        for (let offset = 0; offset < remaining.length; offset += FETCH_BATCH) {
          const batch = remaining.slice(offset, offset + FETCH_BATCH);
          const pages = await Promise.all(
            batch.map((page) =>
              this.client.listApplications({
                page,
                limit: PAGE_SIZE,
                keyword: query.keyword,
                status: query.status,
                fromDate: query.fromDate,
                toDate: query.toDate,
              }),
            ),
          );
          let stop = false;
          for (const page of pages) {
            const rows = Array.isArray(page.data) ? page.data : [];
            pushMapped(rows, bidders, items);
            if (rows.length < PAGE_SIZE || pageIsOlderThan(rows, fromBound)) {
              stop = true;
              break;
            }
          }
          if (stop) {
            break;
          }
        }
      }

      this.listCache.set(cacheKey, { at: Date.now(), items });
      return items;
    });
  }

  private async loadLocalBidders(): Promise<ApplicationBidderOption[]> {
    const [users, profiles] = await Promise.all([
      this.users.findTeamMembers(),
      this.profiles.find({
        where: { assignedBidderId: Not(IsNull()) },
        select: {
          id: true,
          name: true,
          firstName: true,
          middleName: true,
          lastName: true,
          assignedBidderId: true,
        },
      }),
    ]);
    const profileKeys = new Map<number, string[]>();
    for (const profile of profiles) {
      if (profile.assignedBidderId == null) {
        continue;
      }
      const keys = profileKeys.get(profile.assignedBidderId) ?? [];
      const first = (profile.firstName ?? '').trim();
      const last = (profile.lastName ?? '').trim();
      for (const value of [
        profile.name,
        fullProfileName(profile),
        first,
        last,
        [first, last].filter(Boolean).join(' '),
      ]) {
        const key = normalizeBidderName(value);
        if (key && !keys.includes(key)) {
          keys.push(key);
        }
      }
      profileKeys.set(profile.assignedBidderId, keys);
    }
    return users.map((user) => ({
      id: user.id,
      name: user.name,
      username: null,
      isActive: user.isActive !== false,
      applicationsCount: 0,
      role: user.role,
      profileKeys: profileKeys.get(user.id) ?? [],
    }));
  }

  private async loadAdminOwnership(): Promise<AdminOwnership> {
    const bidders = await this.loadLocalBidders();
    const ids = new Set<number>();
    const names = new Set<string>();
    for (const bidder of bidders) {
      if (bidder.role !== UserRole.ADMIN) {
        continue;
      }
      ids.add(bidder.id);
      const key = normalizeBidderName(bidder.name);
      if (key) {
        names.add(key);
      }
    }
    return { ids, names };
  }
}

type AdminOwnership = {
  ids: Set<number>;
  names: Set<string>;
};

function emptyAdminOwnership(): AdminOwnership {
  return { ids: new Set(), names: new Set() };
}

function isAdminOwnedApplication(
  row: { bidderId: number | null; bidderName: string | null },
  adminOwned: AdminOwnership,
) {
  if (row.bidderId != null && adminOwned.ids.has(row.bidderId)) {
    return true;
  }
  const key = normalizeBidderName(row.bidderName);
  return Boolean(key) && adminOwned.names.has(key);
}

function withoutBidder<T extends { bidderId: number | null; bidderName: string | null }>(
  row: T,
): T {
  return { ...row, bidderId: null, bidderName: null };
}

function pushMapped(
  rows: Parameters<typeof mapApplicationListItem>[0][],
  bidders: ApplicationBidderOption[],
  into: ApplicationTableRow[],
) {
  for (const row of rows) {
    const mapped = mapApplicationListItem(row, bidders);
    if (mapped) {
      into.push(mapped);
    }
  }
}

function recreditMappedRow(
  row: ApplicationTableRow,
  bidders: ApplicationBidderOption[],
): ApplicationTableRow {
  const profileName = row.profileName;
  const bidderId = creditApplicationBidderId(
    row.bidderName,
    profileName,
    bidders,
  );
  const matched = bidderId != null ? bidders.find((bidder) => bidder.id === bidderId) : null;
  return {
    ...row,
    profileName,
    bidderId,
    bidderName: matched?.name ?? row.bidderName,
  };
}

function columnFiltersFromQuery(query: {
  company?: string;
  position?: string;
  source?: string;
  statusContains?: string;
  applied?: string;
  profileName?: string;
  bidderName?: string;
}): ApplicationColumnFilters {
  return {
    company: query.company,
    position: query.position,
    source: query.source,
    status: query.statusContains,
    applied: query.applied,
    profileName: query.profileName,
    bidderName: query.bidderName,
  };
}

function startOfQueryDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).getTime();
}

function pageIsOlderThan(
  rows: Array<{ createdAt?: string | null }>,
  fromBound: number | null,
) {
  if (fromBound == null || rows.length === 0) {
    return false;
  }
  return rows.every((row) => {
    const at = parseAppliedAt(row.createdAt ?? '');
    return at != null && at.getTime() < fromBound;
  });
}

function parseAppliedAt(value: string) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function inInclusiveDateRange(
  appliedAt: string,
  fromDate?: string,
  toDate?: string,
) {
  const at = parseAppliedAt(appliedAt);
  if (!at) {
    return false;
  }
  if (fromDate) {
    const [year, month, day] = fromDate.split('-').map(Number);
    const from = new Date(year, month - 1, day);
    if (at.getTime() < from.getTime()) {
      return false;
    }
  }
  if (toDate) {
    const [year, month, day] = toDate.split('-').map(Number);
    const to = new Date(year, month - 1, day + 1);
    if (at.getTime() >= to.getTime()) {
      return false;
    }
  }
  return true;
}
