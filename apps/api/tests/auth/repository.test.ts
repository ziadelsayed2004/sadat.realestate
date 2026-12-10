import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';
import type { IdentityModels } from '../../src/modules/identity/models.js';
import type { AuthModels } from '../../src/modules/auth/models.js';
import { DEFAULT_PRIVACY_SECURITY_RUNTIME_SETTINGS } from '../../src/modules/settings/privacy-security-policy.js';
import {
  createMongooseAuthRepository,
  createMongooseOtpRepository
} from '../../src/modules/auth/repository.js';

function query<T>(value: T) {
  const chain = {
    select() { return chain; },
    lean() { return chain; },
    async exec() { return value; }
  };
  return chain;
}

test('loads only Admin credentials and creates hashed-token sessions', async () => {
  const userId = new Types.ObjectId('0123456789abcdef01234567');
  let created: Record<string, unknown> | undefined;
  let activity: unknown;
  const signedInAt = new Date('2026-09-01T12:00:00Z');
  const identityModels = {
    User: {
      findOne: () => query({ _id: userId, roleType: 'admin', status: 'verified' }),
      updateOne(filter: unknown, update: unknown, options: unknown) { activity = { filter, update, options }; return query({ matchedCount: 1 }); }
    },
    Session: {
      async create(value: Record<string, unknown>) {
        created = value;
        return { _id: new Types.ObjectId('abcdefabcdefabcdefabcdef'), userId, createdAt: signedInAt };
      }
    }
  } as unknown as IdentityModels;
  const authModels = {
    AdminCredential: {
      findOne: () => query({ userId, passwordHash: '$argon2id$synthetic' })
    }
  } as unknown as AuthModels;
  const repository = createMongooseAuthRepository(identityModels, authModels);
  const login = await repository.findAdminLogin('admin@example.com');
  assert.deepEqual(login, {
    id: userId.toHexString(),
    roleType: 'admin',
    status: 'verified',
    passwordHash: '$argon2id$synthetic'
  });
  const session = await repository.createSession({
    userId: userId.toHexString(),
    tokenHash: 'h'.repeat(43),
    expiresAt: new Date('2026-09-11T12:00:00.000Z'),
    authenticatedAt: signedInAt,
    authenticationMethod: 'password'
  });
  assert.equal(session.sessionId, 'abcdefabcdefabcdefabcdef');
  assert.equal(created?.tokenHash, 'h'.repeat(43));
  assert.equal(created?.authenticatedAt, signedInAt);
  assert.equal('refreshToken' in (created ?? {}), false);
  assert.deepEqual(activity, { filter: { _id: userId, roleType: 'admin', status: 'verified', deletedAt: null }, update: { $max: { lastAdminActivityAt: signedInAt } }, options: { timestamps: false } });
});

test('creates account credentials without conflicting with schema-managed timestamps', async () => {
  const userId = new Types.ObjectId('0123456789abcdef01234567');
  let update: Record<string, unknown> | undefined;
  const identityModels = {
    User: { exists: () => Promise.resolve({ _id: userId }) },
    Session: {}
  } as unknown as IdentityModels;
  const authModels = {
    AdminCredential: {
      updateOne(_filter: unknown, value: Record<string, unknown>) {
        update = value;
        return { async exec() { return { upsertedCount: 1, matchedCount: 0 }; } };
      }
    }
  } as unknown as AuthModels;
  const repository = createMongooseAuthRepository(identityModels, authModels);
  const passwordChangedAt = new Date('2026-09-03T00:00:00.000Z');

  assert.equal(await repository.createAccountPassword(
    userId.toHexString(),
    '$argon2id$synthetic',
    passwordChangedAt
  ), true);
  assert.deepEqual(update, {
    $setOnInsert: {
      userId,
      passwordHash: '$argon2id$synthetic',
      passwordChangedAt
    }
  });
  assert.equal('createdAt' in ((update?.$setOnInsert as Record<string, unknown>) ?? {}), false);
  assert.equal('updatedAt' in ((update?.$setOnInsert as Record<string, unknown>) ?? {}), false);
});

test('allows one concurrent refresh winner without revoking it, and removes the losing orphan session', async () => {
  const userId = new Types.ObjectId('0123456789abcdef01234567');
  const currentId = new Types.ObjectId('111111111111111111111111');
  let updateAttempt = 0;
  let familyRevocations = 0;
  let activityWrites = 0;
  let orphanRemovals = 0;
  const current = {
    _id: currentId,
    userId,
    expiresAt: new Date('2026-09-11T12:00:00.000Z')
  };
  const Session = {
    findOne: () => query(current),
    async create() { return { _id: new Types.ObjectId() }; },
    deleteOne: () => ({ async exec() { orphanRemovals++; return { deletedCount: 1 }; } }),
    updateOne: () => ({
      async exec() {
        updateAttempt += 1;
        return { modifiedCount: updateAttempt === 1 ? 1 : 0 };
      }
    }),
    updateMany: () => ({
      async exec() {
        familyRevocations += 1;
        return { modifiedCount: 2 };
      }
    })
  };
  const identityModels = {
    User: {
      findById: () => query({ _id: userId, roleType: 'admin', status: 'verified' }),
      updateOne() { activityWrites++; return query({ matchedCount: 1 }); }
    },
    Session
  } as unknown as IdentityModels;
  const authModels = { AdminCredential: {} } as unknown as AuthModels;
  const repository = createMongooseAuthRepository(identityModels, authModels);
  const [first, second] = await Promise.all([
    repository.rotateSession({
      currentTokenHash: 'a'.repeat(43),
      replacementTokenHash: 'b'.repeat(43),
      replacementExpiresAt: new Date('2026-09-11T12:00:00.000Z'),
      now: new Date('2026-08-12T12:00:00.000Z')
    }),
    repository.rotateSession({
      currentTokenHash: 'a'.repeat(43),
      replacementTokenHash: 'c'.repeat(43),
      replacementExpiresAt: new Date('2026-09-11T12:00:00.000Z'),
      now: new Date('2026-08-12T12:00:00.000Z')
    })
  ]);
  assert.deepEqual([first.kind, second.kind].sort(), ['rotated', 'rotation_conflict']);
  assert.equal(familyRevocations, 0);
  assert.equal(orphanRemovals, 1);
  assert.equal(activityWrites, 1);
});

test('keeps the original Admin sign-in time on refresh and respects the configured lifetime', async () => {
  const userId = new Types.ObjectId();
  const authenticatedAt = new Date('2026-09-01T12:00:00.000Z');
  const expiresAt = new Date('2026-09-11T12:00:00.000Z');
  let session: { _id: Types.ObjectId; userId: Types.ObjectId; expiresAt: Date; authenticatedAt?: Date } = {
    _id: new Types.ObjectId(), userId, expiresAt, authenticatedAt
  };
  let replacements = 0;
  const models = {
    User: {
      findById: () => query({ _id: userId, roleType: 'admin', status: 'verified' }),
      updateOne: () => query({ matchedCount: 1 })
    },
    Session: {
      findOne: () => query(session),
      async create(value: typeof session) { session = value; replacements++; },
      updateOne: () => query({ modifiedCount: 1 })
    }
  } as unknown as IdentityModels;
  const repository = createMongooseAuthRepository(models, { AdminCredential: {} } as unknown as AuthModels, {
    read: async () => ({ ...DEFAULT_PRIVACY_SECURITY_RUNTIME_SETTINGS, adminSessionTimeoutMinutes: 10 })
  });
  const rotation = { currentTokenHash: 'h'.repeat(43), replacementTokenHash: 'k'.repeat(43), replacementExpiresAt: expiresAt };
  const active = await repository.rotateSession({ ...rotation, now: new Date('2026-09-01T12:09:59.000Z') });
  assert.equal(active.kind, 'rotated');
  if (active.kind === 'rotated') assert.equal(active.authenticatedAt, authenticatedAt);
  assert.equal(session.authenticatedAt, authenticatedAt);
  assert.deepEqual(await repository.rotateSession({ ...rotation, now: new Date('2026-09-01T12:10:00.000Z') }), { kind: 'invalid' });
  delete session.authenticatedAt;
  assert.deepEqual(await repository.rotateSession({ ...rotation, now: new Date('2026-09-01T12:09:59.000Z') }), { kind: 'invalid' });
  assert.equal(replacements, 1);
});

test('detects replayed rotated tokens, expired tokens, inactive accounts, and logout replay', async () => {
  const userId = new Types.ObjectId('0123456789abcdef01234567');
  let sessionValue: Record<string, unknown> | undefined = {
    _id: new Types.ObjectId(),
    userId,
    expiresAt: new Date('2026-09-11T12:00:00.000Z'),
    revokedAt: new Date('2026-08-12T11:59:29.000Z'),
    replacedBySessionId: new Types.ObjectId()
  };
  let revokedAll = 0;
  let logoutModified = 0;
  const Session = {
    findOne: () => query(sessionValue),
    async create() { return { _id: new Types.ObjectId() }; },
    updateOne: () => ({ async exec() { return { modifiedCount: logoutModified }; } }),
    updateMany: () => ({ async exec() { revokedAll += 1; return { modifiedCount: 1 }; } })
  };
  let accountStatus = 'verified';
  const identityModels = {
    User: { findById: () => query({ _id: userId, roleType: 'admin', status: accountStatus }) },
    Session
  } as unknown as IdentityModels;
  const repository = createMongooseAuthRepository(
    identityModels,
    { AdminCredential: {} } as unknown as AuthModels
  );
  assert.equal((await repository.rotateSession({
    currentTokenHash: 'a'.repeat(43),
    replacementTokenHash: 'b'.repeat(43),
    replacementExpiresAt: new Date('2026-09-11T12:00:00.000Z'),
    now: new Date('2026-08-12T12:00:00.000Z')
  })).kind, 'reuse_detected');
  assert.equal(revokedAll, 1);

  sessionValue = { _id: new Types.ObjectId(), userId, expiresAt: new Date('2026-08-01T00:00:00.000Z') };
  assert.equal((await repository.rotateSession({
    currentTokenHash: 'a'.repeat(43), replacementTokenHash: 'b'.repeat(43),
    replacementExpiresAt: new Date('2026-09-11T12:00:00.000Z'), now: new Date('2026-08-12T12:00:00.000Z')
  })).kind, 'invalid');

  sessionValue = { _id: new Types.ObjectId(), userId, expiresAt: new Date('2026-09-11T00:00:00.000Z') };
  accountStatus = 'suspended';
  assert.equal((await repository.rotateSession({
    currentTokenHash: 'a'.repeat(43), replacementTokenHash: 'b'.repeat(43),
    replacementExpiresAt: new Date('2026-09-11T12:00:00.000Z'), now: new Date('2026-08-12T12:00:00.000Z')
  })).kind, 'account_not_active');
  logoutModified = 1;
  assert.equal(await repository.revokeSession('a'.repeat(43), new Date()), true);
  logoutModified = 0;
  assert.equal(await repository.revokeSession('a'.repeat(43), new Date()), false);
});

test('recently consumed refresh tokens get no credentials, do not revoke the winner, and become replay after the overlap window', async () => {
  let revocations = 0;
  const now = new Date('2026-10-28T10:00:00Z');
  const current = { _id: new Types.ObjectId(), userId: new Types.ObjectId(), expiresAt: new Date(now.getTime() + 86_400_000), revokedAt: now, replacedBySessionId: new Types.ObjectId() };
  const Session = { findOne: () => query(current), updateMany: () => ({ async exec() { revocations++; return { modifiedCount: 1 }; } }) };
  const repository = createMongooseAuthRepository({ Session } as unknown as IdentityModels, {} as AuthModels);
  const input = { currentTokenHash: 'a'.repeat(43), replacementTokenHash: 'b'.repeat(43), replacementExpiresAt: current.expiresAt, now };
  assert.deepEqual(await repository.rotateSession(input), { kind: 'rotation_conflict' });
  assert.equal(revocations, 0);
  assert.deepEqual(await repository.rotateSession({ ...input, now: new Date(now.getTime() + 30_001) }), { kind: 'reuse_detected' });
  assert.equal(revocations, 1);
  Reflect.deleteProperty(current, 'replacedBySessionId');
  assert.deepEqual(await repository.rotateSession(input), { kind: 'invalid' }, 'explicit revocation cannot be treated as a refresh race');
});

test('persists only hashed OTP material and enforces resend cooldown by normalized target', async () => {
  let created: Record<string, unknown> | undefined;
  const state: { active?: { createdAt: Date; expiresAt: Date } } = {};
  const OtpChallenge = {
    findOne: () => query(state.active),
    updateMany: () => ({ async exec() { return { modifiedCount: 1 }; } }),
    async create(value: Record<string, unknown>) { created = value; return value; }
  };
  const repository = createMongooseOtpRepository(
    { User: {} } as unknown as IdentityModels,
    { AdminCredential: {}, OtpChallenge } as unknown as AuthModels
  );
  const input = {
    publicId: '123e4567-e89b-42d3-a456-426614174000',
    email: 'seeker@example.com',
    roleType: 'seeker' as const,
    purpose: 'login' as const,
    codeHash: 'H'.repeat(43),
    attempts: 5,
    now: new Date('2026-08-13T12:00:00.000Z'),
    expiresAt: new Date('2026-08-13T12:05:00.000Z'),
    resendAfterSeconds: 60
  };
  assert.deepEqual(await repository.createChallenge(input), { kind: 'created' });
  assert.equal(created?.codeHash, 'H'.repeat(43));
  assert.equal('code' in (created ?? {}), false);
  assert.equal(created?.activeKey, 'seeker:login:seeker@example.com');

  state.active = {
    createdAt: new Date('2026-08-13T12:00:30.000Z'),
    expiresAt: input.expiresAt
  };
  assert.deepEqual(await repository.createChallenge({
    ...input,
    now: new Date('2026-08-13T12:01:00.000Z')
  }), { kind: 'cooldown', retryAfterSeconds: 30 });
});

test('atomically bounds failed OTP attempts, one-time verification, and grant redemption', async () => {
  const userId = new Types.ObjectId('0123456789abcdef01234567');
  let retryRemaining: number | undefined = 4;
  let updateModified = 1;
  let redeemed = true;
  const OtpChallenge = {
    findOneAndUpdate: () => query(redeemed
      ? {
          _id: new Types.ObjectId(),
          normalizedEmail: 'seeker@example.com',
          roleType: 'seeker',
          purpose: 'registration',
          attemptsRemaining: retryRemaining ?? 0
        }
      : undefined),
    updateOne: () => ({ async exec() { return { modifiedCount: updateModified }; } })
  };
  const User = {
    findOne: () => query({ _id: userId, roleType: 'seeker', status: 'verified' })
  };
  const repository = createMongooseOtpRepository(
    { User } as unknown as IdentityModels,
    { AdminCredential: {}, OtpChallenge } as unknown as AuthModels
  );
  assert.deepEqual(
    await repository.recordFailedAttempt('111111111111111111111111', new Date()),
    { kind: 'retry', attemptsRemaining: 4 }
  );
  retryRemaining = undefined;
  redeemed = false;
  assert.deepEqual(
    await repository.recordFailedAttempt('111111111111111111111111', new Date()),
    { kind: 'exhausted' }
  );
  assert.equal(await repository.consumeLoginChallenge('111111111111111111111111', new Date()), true);
  assert.equal(await repository.verifyRegistrationChallenge(
    '111111111111111111111111', 'V'.repeat(43), new Date(), new Date(Date.now() + 60_000)
  ), true);
  assert.deepEqual(await repository.findOtpAccount(
    'seeker@example.com',
    'seeker'
  ), {
    id: userId.toHexString(), roleType: 'seeker', status: 'verified'
  });
  redeemed = true;
  assert.deepEqual(await repository.redeemRegistrationGrant('V'.repeat(43), 'seeker', new Date()), {
    email: 'seeker@example.com', roleType: 'seeker', purpose: 'registration'
  });
  redeemed = false;
  assert.equal(await repository.redeemRegistrationGrant('V'.repeat(43), 'seeker', new Date()), undefined);
  updateModified = 0;
  assert.equal(await repository.consumeLoginChallenge('111111111111111111111111', new Date()), false);
});
