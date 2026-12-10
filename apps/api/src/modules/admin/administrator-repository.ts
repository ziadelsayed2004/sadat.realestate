import { Types, type ClientSession, type Connection } from 'mongoose';
import {
  FIRST_SUPER_ADMIN_BOOTSTRAP_KEY,
  adminUserDataSchema,
  type AdminUserData,
  type AdminPresence
} from '@sadat-real-estate/contracts';
import type { AuditWriter } from '../audit/writer.js';
import type { IdentityModels } from '../identity/models.js';
import { createAuthModels } from '../auth/models.js';
import { createRbacModels } from '../rbac/models.js';
import { AdministratorServiceError } from './administrator-service.js';
import type {
  AdministratorRepository,
  AdministratorWriteResult
} from './administrator-service.js';
import type { AdminAccountRecord, AdminBootstrapRecord, AdminModels } from './models.js';

type LeanUser = {
  _id: Types.ObjectId;
  normalizedEmail?: string;
  roleType: 'admin';
  status: string;
  statusChangedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  version?: number;
};

type LeanAdminAccount = AdminAccountRecord & { _id: Types.ObjectId; version?: number };
type LeanBootstrap = AdminBootstrapRecord & { _id: Types.ObjectId };

export interface AdministratorRepositoryDependencies {
  connection: Connection;
  identityModels: IdentityModels;
  adminModels: AdminModels;
  auditWriter?: AuditWriter;
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

function objectId(value: string): Types.ObjectId | undefined {
  return /^[a-f0-9]{24}$/.test(value) ? new Types.ObjectId(value) : undefined;
}

function fallbackDisplayName(email: string): string {
  const localPart = email.split('@', 1)[0]?.replace(/[._-]+/g, ' ').trim();
  return localPart && localPart.length >= 2 ? localPart : 'Administrator';
}

function accountFor(
  userId: Types.ObjectId,
  accounts: readonly LeanAdminAccount[],
  bootstraps: readonly LeanBootstrap[]
): { account?: LeanAdminAccount; bootstrap?: LeanBootstrap } {
  const key = userId.toHexString();
  const account = accounts.find((value) => value.userId.toHexString() === key);
  const bootstrap = bootstraps.find((value) => value.userId.toHexString() === key);
  return {
    ...(account ? { account } : {}),
    ...(bootstrap ? { bootstrap } : {})
  };
}

function administratorData(
  user: LeanUser,
  account: LeanAdminAccount | undefined,
  bootstrap: LeanBootstrap | undefined,
  roleIds: string[] = []
): AdminUserData | undefined {
  if (!user.normalizedEmail) return undefined;
  const status = user.status === 'verified' ? 'active' : 'disabled';
  const disabledAt = status === 'disabled'
    ? (user.statusChangedAt ?? user.updatedAt).toISOString()
    : undefined;
  return adminUserDataSchema.parse({
    roleIds,
    id: user._id.toHexString(),
    email: user.normalizedEmail,
    displayName: account?.displayName ?? fallbackDisplayName(user.normalizedEmail),
    accessLevel: bootstrap?.accessLevel ?? account?.accessLevel ?? 'standard_admin',
    status,
    version: user.version ?? 0,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    ...(disabledAt ? { disabledAt } : {}),
    availableActions: status === 'active' ? ['update', 'disable'] : ['update', 'enable']
  });
}

async function readAdministrators(
  dependencies: AdministratorRepositoryDependencies,
  session?: ClientSession
): Promise<AdminUserData[]> {
  const userQuery = dependencies.identityModels.User.find({ roleType: 'admin', deletedAt: null })
    .select({ normalizedEmail: 1, roleType: 1, status: 1, statusChangedAt: 1, createdAt: 1, updatedAt: 1, version: 1 });
  const accountQuery = dependencies.adminModels.AdminAccount.find({})
    .select({ userId: 1, displayName: 1, accessLevel: 1, createdAt: 1, updatedAt: 1, version: 1 });
  const bootstrapQuery = dependencies.adminModels.AdminBootstrap.find({})
    .select({ userId: 1, accessLevel: 1 });
  if (session) {
    userQuery.session(session);
    accountQuery.session(session);
    bootstrapQuery.session(session);
  }
  const [users, accounts, bootstraps] = session
    ? [
        await userQuery.lean<LeanUser[]>(),
        await accountQuery.lean<LeanAdminAccount[]>(),
        await bootstrapQuery.lean<LeanBootstrap[]>()
      ]
    : await Promise.all([
        userQuery.lean<LeanUser[]>(),
        accountQuery.lean<LeanAdminAccount[]>(),
        bootstrapQuery.lean<LeanBootstrap[]>()
      ]);
  const assignments = await createRbacModels(dependencies.connection).AdminRoleAssignment.find({ adminUserId: { $in: users.map(user => user._id) } }).session(session ?? null).lean();
  return users.flatMap((user) => {
    const related = accountFor(user._id, accounts, bootstraps);
    const assignment = assignments.find(item => item.adminUserId.equals(user._id));
    const value = administratorData(user, related.account, related.bootstrap, assignment?.roleIds.map(id => id.toHexString()) ?? []);
    return value ? [value] : [];
  });
}

async function readAdministrator(
  dependencies: AdministratorRepositoryDependencies,
  id: string,
  session?: ClientSession
): Promise<AdminUserData | undefined> {
  const userId = objectId(id);
  if (!userId) return undefined;
  const userQuery = dependencies.identityModels.User.findOne({ _id: userId, roleType: 'admin', deletedAt: null })
    .select({ normalizedEmail: 1, roleType: 1, status: 1, statusChangedAt: 1, createdAt: 1, updatedAt: 1, version: 1 });
  const accountQuery = dependencies.adminModels.AdminAccount.findOne({ userId })
    .select({ userId: 1, displayName: 1, accessLevel: 1, createdAt: 1, updatedAt: 1, version: 1 });
  const bootstrapQuery = dependencies.adminModels.AdminBootstrap.findOne({ userId })
    .select({ userId: 1, accessLevel: 1 });
  if (session) {
    userQuery.session(session);
    accountQuery.session(session);
    bootstrapQuery.session(session);
  }
  const [user, account, bootstrap] = session
    ? [
        await userQuery.lean<LeanUser | null>(),
        await accountQuery.lean<LeanAdminAccount | null>(),
        await bootstrapQuery.lean<LeanBootstrap | null>()
      ]
    : await Promise.all([
        userQuery.lean<LeanUser | null>(),
        accountQuery.lean<LeanAdminAccount | null>(),
        bootstrapQuery.lean<LeanBootstrap | null>()
      ]);
  const assignment = user ? await createRbacModels(dependencies.connection).AdminRoleAssignment.findOne({ adminUserId: user._id }).session(session ?? null).lean() : undefined;
  return user ? administratorData(user, account ?? undefined, bootstrap ?? undefined, assignment?.roleIds.map(id => id.toHexString()) ?? []) : undefined;
}

function auditProjection(value: AdminUserData): Record<string, unknown> {
  return {
    id: value.id,
    email: value.email,
    displayName: value.displayName,
    accessLevel: value.accessLevel,
    status: value.status,
    version: value.version,
    roleIds: value.roleIds ?? []
  };
}

async function recordAudit(
  writer: AuditWriter | undefined,
  input: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    requestId: string;
    traceId: string;
    occurredAt: Date;
  },
  session: ClientSession
): Promise<void> {
  if (!writer) return;
  await writer.record({
    actorType: 'admin',
    actorId: input.actorId,
    targetType: 'admin_user',
    targetId: input.targetId,
    action: input.action,
    reason: input.reason,
    before: input.before,
    after: input.after,
    requestId: input.requestId,
    traceId: input.traceId,
    occurredAt: input.occurredAt
  }, session);
}

export function createMongooseAdministratorRepository(
  dependencies: AdministratorRepositoryDependencies
): AdministratorRepository {
  const { connection, identityModels, adminModels, auditWriter } = dependencies;
  // Serialize staff writes involving the owner and read the immutable identity
  // from the same transaction. The editable access level does not confer authority.
  async function lockStaff(session: ClientSession): Promise<Types.ObjectId | undefined> {
    const bootstrap = await adminModels.AdminBootstrap.findOneAndUpdate(
      { bootstrapKey: FIRST_SUPER_ADMIN_BOOTSTRAP_KEY, accessLevel: 'super_admin' },
      { $inc: { version: 1 } },
      { projection: { userId: 1 }, session }
    ).lean<Pick<AdminBootstrapRecord, 'userId'> | null>();
    if (bootstrap) return bootstrap.userId;
    const legacy = await adminModels.AdminBootstrap.findOneAndUpdate(
      { accessLevel: 'super_admin' },
      { $inc: { version: 1 } },
      { projection: { userId: 1 }, sort: { _id: 1 }, session }
    ).lean<Pick<AdminBootstrapRecord, 'userId'> | null>();
    return legacy?.userId;
  }
  async function hasBootstrapAuthority(bootstrapId: Types.ObjectId | undefined, userId: Types.ObjectId, session: ClientSession): Promise<boolean> {
    // RBAC also recognizes historical authority records without the singleton key.
    return Boolean(bootstrapId?.equals(userId) || await adminModels.AdminBootstrap.exists({ userId, accessLevel: 'super_admin' }).session(session));
  }
  async function protectBootstrapTarget(bootstrapId: Types.ObjectId | undefined, actorId: string, targetId: Types.ObjectId, before: AdminUserData, removesAuthority: boolean, session: ClientSession): Promise<void> {
    if (await hasBootstrapAuthority(bootstrapId, targetId, session)) {
      if (!targetId.equals(actorId)) throw new AdministratorServiceError('ADMINISTRATOR_FORBIDDEN');
      if (removesAuthority) throw new AdministratorServiceError('ADMINISTRATOR_LAST_SUPER_ADMIN');
    }
    if (!bootstrapId && removesAuthority && before.accessLevel === 'super_admin' && before.status === 'active') {
      throw new AdministratorServiceError('ADMINISTRATOR_LAST_SUPER_ADMIN');
    }
  }
  async function saveRoles(adminId: Types.ObjectId, roleIds: string[] | undefined, session: ClientSession, now: Date, actorId: string): Promise<void> {
    if (!roleIds) return;
    const models = createRbacModels(connection);
    if (await models.Role.countDocuments({ _id: { $in: roleIds }, active: true }).session(session) !== roleIds.length) throw new AdministratorServiceError('ADMINISTRATOR_ROLE_INVALID');
    await models.AdminRoleAssignment.findOneAndUpdate({ adminUserId: adminId }, {
      $set: { roleIds: roleIds.map(id => new Types.ObjectId(id)), updatedAt: now, assignedBy: new Types.ObjectId(actorId), assignedAt: now },
      $setOnInsert: { adminUserId: adminId, createdAt: now }, $inc: { version: 1 }
    }, { upsert: true, runValidators: true, session });
  }
  return {
    async remove(input) {
      const userId = objectId(input.id);
      if (!userId) return { kind: 'not_found' };
      if (input.id === input.actorId) throw new AdministratorServiceError('ADMINISTRATOR_SELF_LOCKOUT');
      return connection.transaction(async session => {
        const bootstrapId = await lockStaff(session);
        const before = await readAdministrator(dependencies, input.id, session);
        if (!before) return { kind: 'not_found' as const };
        if (before.version !== input.expectedVersion) return { kind: 'version_conflict' as const };
        await protectBootstrapTarget(bootstrapId, input.actorId, userId, before, true, session);
        const stamp = new Date(input.now);
        const changed = await identityModels.User.updateOne(
          { _id: userId, roleType: 'admin', deletedAt: null, version: input.expectedVersion },
          { $set: { status: 'suspended', deletedAt: stamp, deletedBy: new Types.ObjectId(input.actorId), statusChangedAt: stamp, updatedAt: stamp }, $inc: { version: 1 } },
          { runValidators: true, session }
        );
        if (changed.modifiedCount !== 1) return { kind: 'version_conflict' as const };
        await identityModels.Session.updateMany({ userId, revokedAt: { $exists: false } }, { $set: { revokedAt: stamp, lastUsedAt: stamp } }, { session });
        await createAuthModels(connection).AdminCredential.deleteOne({ userId }, { session });
        await createRbacModels(connection).AdminRoleAssignment.deleteOne({ adminUserId: userId }, { session });
        const data = { id: input.id, deleted: true as const, version: before.version + 1 };
        await recordAudit(auditWriter, { actorId: input.actorId, targetId: input.id, action: 'admin.administrator_deleted', reason: 'Administrator deletion confirmed', before: auditProjection(before), after: data, requestId: input.requestId, traceId: input.traceId, occurredAt: stamp }, session);
        return { kind: 'deleted' as const, data };
      });
    },
    async list() {
      return readAdministrators(dependencies);
    },

    async heartbeat(userId, sessionId, now, expiresAt) {
      const user = objectId(userId);
      const session = objectId(sessionId);
      if (!user || !session) return false;
      const result = await identityModels.Session.updateOne({ _id: session, userId: user, revokedAt: { $exists: false }, expiresAt: { $gt: now } }, {
        $set: { adminPresenceAt: now, adminPresenceExpiresAt: expiresAt }
      }).exec();
      if (result.matchedCount === 1) await identityModels.User.updateOne({ _id: user, roleType: 'admin', status: 'verified', deletedAt: null },
        { $max: { lastAdminActivityAt: now } }, { timestamps: false }).exec();
      return result.matchedCount === 1;
    },

    async presence(userIds, now) {
      if (userIds.length === 0) return {};
      const ids = userIds.flatMap(id => objectId(id) ?? []);
      const [accounts, rows] = await Promise.all([
        identityModels.User.find({ _id: { $in: ids }, roleType: 'admin', lastAdminActivityAt: { $lte: now } })
          .select({ _id: 1, lastAdminActivityAt: 1 }).lean<Array<{ _id: Types.ObjectId; lastAdminActivityAt: Date }>>(),
        identityModels.Session.aggregate<{ _id: Types.ObjectId; lastActiveAt: Date; online: number }>([
        { $match: { userId: { $in: ids }, createdAt: { $lte: now } } },
        { $group: {
          _id: '$userId', lastActiveAt: { $max: { $ifNull: ['$adminPresenceAt', '$createdAt'] } },
          online: { $max: { $cond: [{ $and: [
            { $eq: [{ $ifNull: ['$revokedAt', null] }, null] },
            { $gt: ['$expiresAt', now] }, { $gt: ['$adminPresenceExpiresAt', now] },
            { $gt: ['$adminPresenceAt', new Date(now.getTime() - 120_000)] }
          ] }, 1, 0] } }
        } }
      ]).exec()]);
      const presence: Record<string, AdminPresence> = Object.fromEntries(accounts.map(row => [row._id.toHexString(), { online: false, lastActiveAt: row.lastAdminActivityAt.toISOString() }]));
      for (const row of rows) {
        const id = row._id.toHexString();
        const saved = presence[id]?.lastActiveAt;
        presence[id] = { online: row.online === 1, lastActiveAt: saved && new Date(saved) > row.lastActiveAt ? saved : row.lastActiveAt.toISOString() };
      }
      return presence;
    },

    async findById(id) {
      return readAdministrator(dependencies, id);
    },

    async countActiveSuperAdmins() {
      const administrators = await readAdministrators(dependencies);
      return administrators.filter((value) => value.status === 'active' && value.accessLevel === 'super_admin').length;
    },

    async create(input): Promise<AdministratorWriteResult> {
      try {
        return await connection.transaction(async (session) => {
          if (input.data.accessLevel === 'super_admin') {
            const actorId = objectId(input.actorId);
            if (!actorId || !await hasBootstrapAuthority(await lockStaff(session), actorId, session)) {
              throw new AdministratorServiceError('ADMINISTRATOR_FORBIDDEN');
            }
          }
          const existing = await identityModels.User.exists({ normalizedEmail: input.data.email }).session(session);
          if (existing) return { kind: 'email_conflict' as const };
          const now = new Date(input.now);
          const [user] = await identityModels.User.create([{
            normalizedEmail: input.data.email,
            roleType: 'admin',
            status: 'verified',
            locale: 'ar',
            statusChangedAt: now,
            createdAt: now,
            updatedAt: now
          }], { session });
          if (!user) throw new Error('ADMINISTRATOR_NOT_CREATED');
          if (input.passwordHash) await createAuthModels(connection).AdminCredential.create([{ userId: user._id, passwordHash: input.passwordHash, passwordChangedAt: now, createdAt: now, updatedAt: now }], { session });
          await saveRoles(user._id, input.data.roleIds, session, now, input.actorId);
          await identityModels.AdminProfile.create([{ userId: user._id, createdAt: now, updatedAt: now }], { session });
          const [account] = await adminModels.AdminAccount.create([{
            userId: user._id,
            displayName: input.data.displayName,
            accessLevel: input.data.accessLevel,
            createdAt: now,
            updatedAt: now
          }], { session });
          if (!account) throw new Error('ADMINISTRATOR_ACCOUNT_NOT_CREATED');
          const value = administratorData(
            user.toObject() as LeanUser,
            account.toObject() as LeanAdminAccount,
            undefined,
            input.data.roleIds ?? []
          );
          if (!value) throw new Error('ADMINISTRATOR_PROJECTION_INVALID');
          await recordAudit(auditWriter, {
            actorId: input.actorId,
            targetId: value.id,
            action: 'admin.administrator_created',
            reason: 'Administrator account created',
            before: { exists: false },
            after: auditProjection(value),
            requestId: input.requestId,
            traceId: input.traceId,
            occurredAt: now
          }, session);
          return { kind: 'created' as const, administrator: value };
        });
      } catch (error) {
        if (isDuplicateKey(error)) return { kind: 'email_conflict' };
        throw error;
      }
    },

    async update(input): Promise<AdministratorWriteResult> {
      const userId = objectId(input.id);
      if (!userId) return { kind: 'not_found' };
      try {
        return await connection.transaction(async (session) => {
          const bootstrapId = await lockStaff(session);
          const before = await readAdministrator(dependencies, input.id, session);
          if (!before) return { kind: 'not_found' as const };
          const changesAccessLevel = input.patch.accessLevel !== undefined && input.patch.accessLevel !== before.accessLevel;
          const removesAuthority = input.patch.status === 'disabled' || (changesAccessLevel && input.patch.accessLevel === 'standard_admin');
          await protectBootstrapTarget(bootstrapId, input.actorId, userId, before, removesAuthority, session);
          if (changesAccessLevel && input.patch.accessLevel === 'super_admin') {
            const actorId = objectId(input.actorId);
            if (!actorId || !await hasBootstrapAuthority(bootstrapId, actorId, session)) {
              throw new AdministratorServiceError('ADMINISTRATOR_FORBIDDEN');
            }
          }
          if (input.id === input.actorId && (input.patch.roleIds || input.patch.status === 'disabled' || (input.patch.accessLevel && input.patch.accessLevel !== before.accessLevel))) throw new AdministratorServiceError('ADMINISTRATOR_SELF_LOCKOUT');
          if (input.patch.email) {
            const duplicate = await identityModels.User.exists({
              _id: { $ne: userId },
              normalizedEmail: input.patch.email
            }).session(session);
            if (duplicate) return { kind: 'email_conflict' as const };
          }
          const userChanges: Record<string, unknown> = { updatedAt: new Date(input.now) };
          if (input.patch.email) userChanges.normalizedEmail = input.patch.email;
          if (input.patch.status) {
            userChanges.status = input.patch.status === 'active' ? 'verified' : 'suspended';
            userChanges.statusChangedAt = new Date(input.now);
          }
          const updatedUser = await identityModels.User.findOneAndUpdate(
            { _id: userId, roleType: 'admin', deletedAt: null, version: input.expectedVersion },
            { $set: userChanges, $inc: { version: 1 } },
            { new: true, runValidators: true, session }
          ).lean<LeanUser | null>();
          if (!updatedUser) {
            const stillExists = await identityModels.User.exists({ _id: userId, roleType: 'admin' }).session(session);
            return stillExists ? { kind: 'version_conflict' as const } : { kind: 'not_found' as const };
          }
          const stamp = new Date(input.now);
          if (input.passwordHash) await createAuthModels(connection).AdminCredential.findOneAndUpdate({ userId }, {
            $set: { passwordHash: input.passwordHash, passwordChangedAt: stamp, updatedAt: stamp },
            $setOnInsert: { userId, createdAt: stamp }
          }, { upsert: true, runValidators: true, session });
          await saveRoles(userId, input.patch.roleIds, session, stamp, input.actorId);
          if (input.passwordHash || input.patch.roleIds || input.patch.status === 'disabled'
            || (input.patch.email && input.patch.email !== before.email)
            || (input.patch.accessLevel && input.patch.accessLevel !== before.accessLevel)) {
            await identityModels.Session.updateMany({ userId, revokedAt: { $exists: false } }, { $set: { revokedAt: stamp, lastUsedAt: stamp } }, { session });
          }
          const account = await adminModels.AdminAccount.findOneAndUpdate(
            { userId },
            {
              $set: {
                displayName: input.patch.displayName ?? before.displayName,
                accessLevel: input.patch.accessLevel ?? before.accessLevel,
                updatedAt: new Date(input.now)
              },
              $setOnInsert: { userId, createdAt: before.createdAt }
            },
            { new: true, upsert: true, runValidators: true, session }
          ).lean<LeanAdminAccount>();
          const after = administratorData(updatedUser, account ?? undefined, undefined, input.patch.roleIds ?? before.roleIds ?? []);
          if (!after) throw new Error('ADMINISTRATOR_PROJECTION_INVALID');
          await recordAudit(auditWriter, {
            actorId: input.actorId,
            targetId: after.id,
            action: 'admin.administrator_updated',
            reason: input.patch.reason,
            before: auditProjection(before),
            after: auditProjection(after),
            requestId: input.requestId,
            traceId: input.traceId,
            occurredAt: new Date(input.now)
          }, session);
          return { kind: 'updated' as const, administrator: after };
        });
      } catch (error) {
        if (isDuplicateKey(error)) return { kind: 'email_conflict' };
        throw error;
      }
    }
  };
}
