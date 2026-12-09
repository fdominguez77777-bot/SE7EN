import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';

import { AuditService } from '../audit/audit.service';
import { BidderProfile } from '../bidder-profiles/bidder-profile.entity';
import { assignmentRejectedReason } from '../bidder-profiles/assignment.rules';
import { decryptSecret, encryptSecret } from '../calendar/calendar-crypto';
import { BidManagerCompensation } from '../compensation/bid-manager-compensation.entity';
import { BidManagerWeeklyPayment } from '../compensation/bid-manager-weekly-payment.entity';
import { EnvironmentVariables } from '../config/env.validation';
import {
  AVATAR_MAX_BYTES,
  detectImageKind,
} from '../storage/image-kind';
import { FileStorageService } from '../storage/file-storage.service';
import { singleflight } from '../cache/singleflight';
import {
  detachUserReferences,
  isTransientDbError,
} from './detach-user-references';
import { ChangeOwnPasswordDto } from './dto/change-own-password.dto';
import { CreateUserDto } from './dto/create-user.dto';
import {
  MemberDetailDto,
  MemberListItemDto,
  UserResponseDto,
} from './dto/user-response.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  DEFAULT_MEMBER_PASSWORD,
  MEMBER_MESSAGES,
  deleteBlock,
  publicUserFields,
  rolesChangeBlockReason,
  shouldSeedDefaultAdmin,
  statusChangeBlockReason,
} from './member-admin.rules';
import { normalizeUsername } from './username.rules';
import { User } from './user.entity';
import { UserRole } from './user-role.enum';
import {
  hasRole,
  normalizeRoles,
  primaryRole,
  userRoles,
} from './user-roles';

const BCRYPT_ROUNDS = 10;
const USER_CACHE_MS = 45_000;
const PEOPLE_CACHE_MS = 30_000;

type PeopleCache = { at: number; team: User[]; calendar: User[] };

export const DEFAULT_ADMIN_EMAIL = 'admin';
export const DEFAULT_ADMIN_PASSWORD = 'admin123';

export type CreateUserInput = {
  name: string;
  email: string;
  password: string;
  roles: UserRole[];
};

@Injectable()
export class UsersService implements OnModuleInit {
  private readonly byIdCache: Map<number, { at: number; user: User }>;
  private readonly byIdInflight: Map<string, Promise<User | null>>;
  private peopleCache: PeopleCache | null;
  private peopleInflight: Promise<PeopleCache> | null;
  /** Hashes already checked against the default passwords (bcrypt is deliberately slow). */
  private readonly unknownPasswordHashes = new Set<string>();

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(BidderProfile)
    private readonly profiles: Repository<BidderProfile>,
    private readonly audit: AuditService,
    private readonly dataSource: DataSource,
    private readonly files: FileStorageService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.byIdCache = new Map();
    this.byIdInflight = new Map();
    this.peopleCache = null;
    this.peopleInflight = null;
  }

  async onModuleInit() {
    await this.ensureDefaultAdmin();
  }

  async ensureDefaultAdmin(): Promise<void> {
    const activeAdmins = await this.countActiveAdmins();
    const email = this.normalizeEmail(DEFAULT_ADMIN_EMAIL);
    const existing = await this.findByEmail(email);
    if (
      !shouldSeedDefaultAdmin({
        activeAdminCount: activeAdmins,
        defaultAdminExists: Boolean(existing),
      })
    ) {
      return;
    }
    await this.usersRepository.save(
      this.usersRepository.create({
        name: 'Admin',
        email,
        password: await bcrypt.hash(DEFAULT_ADMIN_PASSWORD, BCRYPT_ROUNDS),
        passwordVault: this.encryptPassword(DEFAULT_ADMIN_PASSWORD),
        role: UserRole.ADMIN,
        roles: [UserRole.ADMIN],
        isActive: true,
      }),
    );
  }

  toPublicUser(user: User): UserResponseDto {
    return publicUserFields(user);
  }

  normalizeEmail(email: string): string {
    return normalizeUsername(email);
  }

  async create(input: CreateUserInput): Promise<User> {
    const email = this.normalizeEmail(input.email);
    const existing = await this.findByEmail(email);
    if (existing) {
      throw new ConflictException('Username already in use');
    }

    const roles = normalizeRoles(input.roles);
    const user = this.usersRepository.create({
      name: input.name.trim(),
      email,
      password: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
      passwordVault: this.encryptPassword(input.password),
      role: primaryRole(roles),
      roles,
      isActive: true,
    });

    const saved = await this.usersRepository.save(user);
    this.forgetUserCaches(saved.id);
    return saved;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { email: this.normalizeEmail(email) },
    });
  }

  async findByEmailWithPassword(email: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .addSelect('user.passwordVault')
      .where('user.email = :email', { email: this.normalizeEmail(email) })
      .getOne();
  }

  /**
   * Sign-in lookup: exact username first, then legacy `name@domain` accounts
   * so members can switch to usernames without locking out older Gmail rows.
   */
  async findByLoginWithPassword(login: string): Promise<User | null> {
    const key = this.normalizeEmail(login);
    const direct = await this.findByEmailWithPassword(key);
    if (direct) {
      return direct;
    }
    if (key.includes('@')) {
      return null;
    }
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .addSelect('user.passwordVault')
      .where('LOWER(user.email) LIKE :prefix', { prefix: `${key}@%` })
      .getOne();
  }

  async rememberPlainPassword(
    userId: number,
    plain: string,
    existingVault?: string | null,
  ): Promise<void> {
    if (existingVault && this.decryptPassword(existingVault) === plain) {
      return;
    }
    await this.usersRepository.update(userId, {
      passwordVault: this.encryptPassword(plain),
    });
  }

  async changeOwnPassword(
    actor: User,
    dto: ChangeOwnPasswordDto,
  ): Promise<{ message: string }> {
    const current = dto.currentPassword;
    const next = dto.newPassword;
    if (next.length < 8) {
      throw new BadRequestException('New password must be at least 8 characters.');
    }
    if (current === next) {
      throw new BadRequestException(
        'Choose a different password from your current one.',
      );
    }
    const user = await this.usersRepository
      .createQueryBuilder('account')
      .addSelect('account.password')
      .where('account.id = :id', { id: actor.id })
      .getOne();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const matches = await bcrypt.compare(current, user.password);
    if (!matches) {
      throw new BadRequestException('Current password is incorrect.');
    }
    await this.usersRepository.update(actor.id, {
      password: await bcrypt.hash(next, BCRYPT_ROUNDS),
      passwordVault: this.encryptPassword(next),
    });
    this.forgetUserCaches(actor.id);
    await this.audit.record('user', actor.id, 'change_password', actor.id, {
      userId: actor.id,
    });
    return { message: 'Password updated.' };
  }

  async listMembersForAdmin(): Promise<MemberListItemDto[]> {
    const users = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .addSelect('user.passwordVault')
      .orderBy('user.id', 'ASC')
      .getMany();
    return Promise.all(
      users.map(async (user) => ({
        ...this.toPublicUser(user),
        signInPassword: await this.resolvePlainPassword(user),
      })),
    );
  }

  async findById(id: number): Promise<User | null> {
    const hit = this.byIdCache.get(id);
    if (hit && Date.now() - hit.at < USER_CACHE_MS) {
      return hit.user;
    }
    return singleflight(this.byIdInflight, String(id), async () => {
      const cached = this.byIdCache.get(id);
      if (cached && Date.now() - cached.at < USER_CACHE_MS) {
        return cached.user;
      }
      const user = await this.usersRepository.findOne({ where: { id } });
      if (user) {
        this.byIdCache.set(id, { at: Date.now(), user });
      }
      return user;
    });
  }

  async findByIdOrFail(id: number): Promise<User> {
    const user = await this.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  /** @deprecated Unused. Assignment uses BidderProfile.assignedBidderId. */
  async findByBidderProfileId(bidderProfileId: number): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { bidderProfileId },
    });
  }

  async findAll(): Promise<User[]> {
    return this.usersRepository.find({
      order: { id: 'ASC' },
    });
  }

  async findBidders(): Promise<User[]> {
    return this.usersRepository
      .createQueryBuilder('user')
      .where(':role = ANY(user.roles)', { role: UserRole.BIDDER })
      .orderBy('user.name', 'ASC')
      .getMany();
  }

  /** Admins, bid managers, and bidders — everyone whose Jira applications count for the team. */
  async findTeamMembers(): Promise<User[]> {
    return (await this.loadPeople()).team;
  }

  async findCalendarPeople(): Promise<User[]> {
    return (await this.loadPeople()).calendar;
  }

  async findManagers(): Promise<User[]> {
    return this.usersRepository
      .createQueryBuilder('user')
      .where(':role = ANY(user.roles)', { role: UserRole.BID_MANAGER })
      .orderBy('user.name', 'ASC')
      .getMany();
  }

  async createFromAdmin(dto: CreateUserDto): Promise<UserResponseDto> {
    const password = dto.useDefaultPassword
      ? DEFAULT_MEMBER_PASSWORD
      : dto.password;
    if (!password) {
      throw new BadRequestException(
        'Provide a password or use the default password.',
      );
    }
    const roles = this.resolveIncomingRoles(dto.roles, dto.role);
    const user = await this.create({
      name: dto.name,
      email: dto.email,
      password,
      roles,
    });
    return this.toPublicUser(user);
  }

  async getMember(id: number): Promise<MemberDetailDto> {
    const [secrets, assignedProfileCount] = await Promise.all([
      this.findByIdWithSecrets(id),
      this.profiles.count({
        where: { assignedBidderId: id },
      }),
    ]);
    if (!secrets) {
      throw new NotFoundException('User not found');
    }
    return {
      ...this.toPublicUser(secrets),
      assignedProfileCount,
      signInPassword: await this.resolvePlainPassword(secrets),
    };
  }

  async updateMember(
    id: number,
    dto: UpdateUserDto,
    actor: User,
  ): Promise<UserResponseDto> {
    const user = await this.findByIdOrFail(id);

    if (dto.email !== undefined) {
      const email = this.normalizeEmail(dto.email);
      const existing = await this.findByEmail(email);
      if (existing && existing.id !== id) {
        throw new ConflictException('Username already in use');
      }
      user.email = email;
    }

    if (dto.name !== undefined) {
      user.name = dto.name.trim();
    }

    if (dto.roles !== undefined || dto.role !== undefined) {
      const nextRoles = this.resolveIncomingRoles(dto.roles, dto.role);
      const currentRoles = userRoles(user);
      const [activeAdminCount, assignedCandidateCount] = await Promise.all([
        this.countActiveAdmins(),
        this.profiles.count({ where: { assignedBidderId: id } }),
      ]);
      const reason = rolesChangeBlockReason({
        actorId: actor.id,
        targetId: user.id,
        currentRoles,
        nextRoles,
        activeAdminCount,
        assignedCandidateCount,
      });
      if (reason) {
        throw new BadRequestException(reason);
      }
      user.roles = nextRoles;
      user.role = primaryRole(nextRoles);
    }

    if (dto.isActive !== undefined && dto.isActive !== (user.isActive !== false)) {
      const activeAdminCount = await this.countActiveAdmins();
      const reason = statusChangeBlockReason({
        actorId: actor.id,
        targetId: user.id,
        targetRole: user.role,
        targetRoles: userRoles(user),
        nextIsActive: dto.isActive,
        currentlyActive: user.isActive !== false,
        activeAdminCount,
      });
      if (reason) {
        throw new BadRequestException(reason);
      }
      user.isActive = dto.isActive;
    }

    const saved = await this.persistPublicUser(user);
    this.forgetUserCaches(id);
    this.byIdCache.set(id, { at: Date.now(), user: saved });
    await this.audit.record('user', id, 'update', actor.id, {
      role: saved.role,
      roles: saved.roles,
      isActive: saved.isActive,
    });
    return this.toPublicUser(saved);
  }

  async resetPassword(
    id: number,
    dto: ResetPasswordDto,
    actor: User,
  ): Promise<{ message: string }> {
    await this.findByIdOrFail(id);
    const plain =
      dto.useDefault === true ? DEFAULT_MEMBER_PASSWORD : dto.newPassword;
    if (!plain) {
      throw new BadRequestException(
        'Provide a new password or use the default password.',
      );
    }
    const password = await bcrypt.hash(plain, BCRYPT_ROUNDS);
    await this.usersRepository.update(id, {
      password,
      passwordVault: this.encryptPassword(plain),
    });
    this.forgetUserCaches(id);
    await this.audit.record('user', id, 'reset_password', actor.id, {
      userId: id,
      usedDefault: dto.useDefault === true,
    });
    return { message: 'Password reset successfully.' };
  }

  async countActiveAdmins(): Promise<number> {
    return this.usersRepository
      .createQueryBuilder('user')
      .where(':role = ANY(user.roles)', { role: UserRole.ADMIN })
      .andWhere('user.isActive = true')
      .getCount();
  }

  /** @deprecated Prefer PATCH /bidder-profiles/:id/assignment. Writes assignedBidderId only. */
  async assignBidderProfile(userId: number, bidderProfileId: number): Promise<void> {
    await this.profiles.update(bidderProfileId, { assignedBidderId: userId });
  }

  /** @deprecated Prefer PATCH /bidder-profiles/:id/assignment. Writes assignedBidderId only. */
  async attachBidderProfile(
    userId: number,
    bidderProfileId: number,
    actor: User,
  ): Promise<UserResponseDto> {
    const user = await this.findByIdOrFail(userId);
    const rejected = assignmentRejectedReason(user);
    if (rejected) {
      throw new BadRequestException(rejected);
    }
    const profile = await this.profiles.findOne({
      where: { id: bidderProfileId },
    });
    if (!profile) {
      throw new NotFoundException('Bidder profile not found');
    }
    profile.assignedBidderId = userId;
    await this.profiles.save(profile);
    await this.audit.record('candidate_profile', bidderProfileId, 'assign', actor.id, {
      userId,
      profileId: bidderProfileId,
    });
    return this.toPublicUser(user);
  }

  async removeMember(id: number, actor: User): Promise<void> {
    const user = await this.findByIdOrFail(id);
    const [activeAdminCount, hasManagerHistory] = await Promise.all([
      this.countActiveAdmins(),
      this.hasManagerHistory(id),
    ]);

    const blocked = deleteBlock({
      actorId: actor.id,
      targetId: user.id,
      targetRole: user.role,
      targetRoles: userRoles(user),
      activeAdminCount,
      hasManagerHistory,
    });
    if (blocked) {
      if (blocked.conflict) {
        throw new ConflictException(blocked.message);
      }
      throw new BadRequestException(blocked.message);
    }

    try {
      await this.dataSource.transaction(async (manager) => {
        await manager.query(`SET LOCAL lock_timeout = '8s'`);
        await manager.query(`SET LOCAL statement_timeout = '25s'`);
        await detachUserReferences(manager, id, actor.id);
        await manager.remove(user);
      });
    } catch (error) {
      if (isTransientDbError(error)) {
        throw new ServiceUnavailableException(
          'Could not delete this member because the database was busy. Wait a moment and try again.',
        );
      }
      throw error;
    }
    this.forgetUserCaches(id);
    await this.audit.record('user', id, 'delete', actor.id, {
      userId: id,
      role: user.role,
    });
    await this.files.delete(user.avatarPath);
  }

  /** @deprecated Use removeMember. Kept for existing BIDDER-only callers. */
  async removeBidder(id: number, actor: User): Promise<void> {
    return this.removeMember(id, actor);
  }

  async setAvatar(
    targetId: number,
    actor: User,
    file: { buffer: Buffer; size: number } | undefined,
  ): Promise<UserResponseDto> {
    this.assertCanEditAvatar(actor, targetId);
    if (!file?.buffer?.length) {
      throw new BadRequestException('Choose a PNG, JPG, or WEBP photo.');
    }
    if (file.size > AVATAR_MAX_BYTES) {
      throw new BadRequestException('Photo must be 5 MB or smaller.');
    }
    const kind = detectImageKind(file.buffer);
    if (!kind) {
      throw new BadRequestException(
        'Unsupported file type. Use PNG, JPG, or WEBP.',
      );
    }
    const user = await this.findByIdOrFail(targetId);
    const previous = user.avatarPath;
    const nextPath = `avatars/${user.id}/${randomUUID()}.${kind.ext}`;
    await this.files.put(nextPath, file.buffer);
    user.avatarPath = nextPath;
    const saved = await this.persistPublicUser(user);
    this.forgetUserCaches(user.id);
    this.byIdCache.set(user.id, { at: Date.now(), user: saved });
    if (previous && previous !== nextPath) {
      await this.files.delete(previous);
    }
    await this.audit.record('user', user.id, 'avatar_upload', actor.id, {
      userId: user.id,
    });
    return this.toPublicUser(saved);
  }

  async clearAvatar(targetId: number, actor: User): Promise<UserResponseDto> {
    this.assertCanEditAvatar(actor, targetId);
    const user = await this.findByIdOrFail(targetId);
    const previous = user.avatarPath;
    user.avatarPath = null;
    const saved = await this.persistPublicUser(user);
    this.forgetUserCaches(user.id);
    this.byIdCache.set(user.id, { at: Date.now(), user: saved });
    await this.files.delete(previous);
    await this.audit.record('user', user.id, 'avatar_remove', actor.id, {
      userId: user.id,
    });
    return this.toPublicUser(saved);
  }

  private async persistPublicUser(user: User): Promise<User> {
    const roles = normalizeRoles(user.roles, user.role);
    user.roles = roles;
    user.role = primaryRole(roles);
    await this.usersRepository.update(user.id, {
      name: user.name,
      email: user.email,
      role: user.role,
      roles: user.roles,
      isActive: user.isActive,
      avatarPath: user.avatarPath,
    });
    return user;
  }

  private vaultSecret(): string {
    return this.config.get('JWT_SECRET', { infer: true });
  }

  private encryptPassword(plain: string): string {
    return encryptSecret(plain, this.vaultSecret());
  }

  private decryptPassword(payload: string | null | undefined): string | null {
    if (!payload) {
      return null;
    }
    try {
      return decryptSecret(payload, this.vaultSecret());
    } catch {
      return null;
    }
  }

  private async findByIdWithSecrets(id: number): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.password')
      .addSelect('user.passwordVault')
      .where('user.id = :id', { id })
      .getOne();
  }

  private async resolvePlainPassword(user: User): Promise<string | null> {
    const known = this.decryptPassword(user.passwordVault);
    if (known) {
      return known;
    }
    if (!user.password) {
      return null;
    }
    if (this.unknownPasswordHashes.has(user.password)) {
      return null;
    }
    if (await bcrypt.compare(DEFAULT_MEMBER_PASSWORD, user.password)) {
      await this.rememberPlainPassword(user.id, DEFAULT_MEMBER_PASSWORD);
      return DEFAULT_MEMBER_PASSWORD;
    }
    if (
      hasRole(user, UserRole.ADMIN) &&
      (await bcrypt.compare(DEFAULT_ADMIN_PASSWORD, user.password))
    ) {
      await this.rememberPlainPassword(user.id, DEFAULT_ADMIN_PASSWORD);
      return DEFAULT_ADMIN_PASSWORD;
    }
    this.unknownPasswordHashes.add(user.password);
    return null;
  }

  private resolveIncomingRoles(
    roles: UserRole[] | undefined,
    role: UserRole | undefined,
  ): UserRole[] {
    const next = normalizeRoles(roles?.length ? roles : role ? [role] : []);
    if (!roles?.length && !role) {
      throw new BadRequestException(MEMBER_MESSAGES.rolesRequired);
    }
    return next;
  }

  private assertCanEditAvatar(actor: User, targetId: number) {
    if (actor.id === targetId) {
      return;
    }
    if (hasRole(actor, UserRole.ADMIN)) {
      return;
    }
    throw new ForbiddenException(
      'You can only change your own profile photo.',
    );
  }

  /** Drop the team/calendar people snapshot (e.g. after profile assignment). */
  forgetPeopleCache() {
    this.peopleCache = null;
    this.peopleInflight = null;
  }

  private forgetUserCaches(id?: number) {
    if (id != null) {
      this.byIdCache.delete(id);
    } else {
      this.byIdCache.clear();
    }
    this.forgetPeopleCache();
  }

  private async loadPeople(): Promise<PeopleCache> {
    if (this.peopleCache && Date.now() - this.peopleCache.at < PEOPLE_CACHE_MS) {
      return this.peopleCache;
    }
    if (this.peopleInflight) {
      return this.peopleInflight;
    }
    this.peopleInflight = this.usersRepository
      .createQueryBuilder('user')
      .where(
        `(
          :admin = ANY(user.roles)
          OR :manager = ANY(user.roles)
          OR :bidder = ANY(user.roles)
        )`,
        {
          admin: UserRole.ADMIN,
          manager: UserRole.BID_MANAGER,
          bidder: UserRole.BIDDER,
        },
      )
      .orderBy('user.name', 'ASC')
      .getMany()
      .then((rows) => {
        const cache: PeopleCache = {
          at: Date.now(),
          team: rows,
          calendar: rows.filter((row) => row.isActive !== false),
        };
        this.peopleCache = cache;
        return cache;
      })
      .finally(() => {
        this.peopleInflight = null;
      });
    return this.peopleInflight;
  }

  private async hasManagerHistory(id: number): Promise<boolean> {
    const [salaries, payments] = await Promise.all([
      this.dataSource
        .getRepository(BidManagerCompensation)
        .count({ where: { managerId: id } }),
      this.dataSource
        .getRepository(BidManagerWeeklyPayment)
        .count({ where: { managerId: id } }),
    ]);
    return salaries + payments > 0;
  }
}
