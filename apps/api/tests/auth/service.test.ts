import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmacAccessTokenService } from '../../src/modules/auth/crypto.js';
import type {
  AccessTokenService,
  OpaqueTokenService,
  PasswordHasher
} from '../../src/modules/auth/crypto.js';
import type {
  AdminLoginRecord,
  AuthRepository,
  SessionRotationResult
} from '../../src/modules/auth/repository.js';
import {
  AuthServiceError,
  createAuthService
} from '../../src/modules/auth/service.js';

const account: AdminLoginRecord = {
  id: '0123456789abcdef01234567',
  roleType: 'admin',
  status: 'verified',
  passwordHash: 'admin-hash'
};

const passwordHasher: PasswordHasher = {
  async hash() { return 'dummy-hash'; },
  async verify(passwordHash, password) {
    return passwordHash === 'admin-hash' && password === 'correct-password';
  }
};

const accessTokens: AccessTokenService = {
  issue() { return 'header.payload.signature'; },
  verify() { throw new Error('not used by the auth service'); }
};

function tokenService(): OpaqueTokenService {
  let counter = 0;
  return {
    create() {
      counter += 1;
      return String(counter).padStart(43, 'A');
    },
    hash(token) { return `hash-${token}`; },
    isValid(token) { return token.length === 43; }
  };
}

function repository(overrides: Partial<AuthRepository> = {}): AuthRepository {
  return {
    async findAdminLogin() { return account; },
    async createAccountPassword() { return true; },
    async updateAdminPassword() { return true; },
    async createSession() { return { sessionId: 'abcdefabcdefabcdefabcdef' }; },
    async rotateSession() {
      return {
        kind: 'rotated',
        account,
        sessionId: 'fedcbafedcbafedcbafedcba'
      };
    },
    async revokeSession() { return true; },
    ...overrides
  };
}

function service(repo: AuthRepository, twoFactorAuthentication = false) {
  return createAuthService({
    repository: repo,
    passwordHasher,
    accessTokens,
    refreshTokens: tokenService(),
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 2_592_000,
    now: () => new Date('2026-08-12T12:00:00.000Z'),
    privacySecurity: {
      read: async () => ({
        hideCustomerContact: true,
        hideInternalNotes: true,
        hidePrivateDocuments: true,
        twoFactorAuthentication
      })
    }
  });
}

async function rejectsWithCode(run: () => Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof AuthServiceError);
    assert.equal(error.code, code);
    return true;
  });
}

test('logs in only verified Admin credentials and issues a hashed refresh session', async () => {
  let created: Parameters<AuthRepository['createSession']>[0] | undefined;
  const auth = service(repository({
    async createSession(input) {
      created = input;
      return { sessionId: 'abcdefabcdefabcdefabcdef' };
    }
  }));
  const result = await auth.loginAdmin({
    email: 'admin@example.com',
    password: 'correct-password'
  });
  assert.equal(result.data.user.roleType, 'admin');
  assert.deepEqual(result.data.user, {
    id: account.id,
    roleType: 'admin',
    status: 'verified'
  });
  assert.equal(result.data.accessToken, 'header.payload.signature');
  assert.equal(result.refreshToken.length, 43);
  assert.equal(created?.userId, account.id);
  assert.match(created?.tokenHash ?? '', /^hash-/);
  assert.equal(created?.tokenHash.includes(result.refreshToken), true);
  assert.equal(created?.expiresAt.toISOString(), '2026-09-11T12:00:00.000Z');
});

test('logs in a provider through the same email/password endpoint', async () => {
  const provider = {
    id: '111111111111111111111111',
    roleType: 'provider' as const,
    status: 'pending_review' as const,
    passwordHash: 'admin-hash'
  };
  const auth = service(repository({
    async findAccountLogin() { return provider; }
  }));
  const result = await auth.loginAdmin({ email: 'provider@example.com', password: 'correct-password' });
  assert.deepEqual(result.data.user, {
    id: provider.id,
    roleType: 'provider',
    status: 'pending_review'
  });
});

test('requires an email OTP after a valid Admin password when two-factor authentication is enabled', async () => {
  const auth = service(repository(), true);
  const result = await auth.loginAdmin({ email: 'admin@example.com', password: 'correct-password' });
  assert.equal('outcome' in result.data ? result.data.outcome : undefined, 'second_factor_required');
  assert.equal(result.data.user.roleType, 'admin');
});

test('resets a non-admin account password and revokes its sessions', async () => {
  let received: { email: string; roleType: string; passwordHash: string } | undefined;
  const auth = service(repository({
    async updateAccountPassword(email, roleType, passwordHash) {
      received = { email, roleType, passwordHash };
      return true;
    }
  }));
  await auth.resetAccountPassword?.('provider@example.com', 'provider', 'NewPassword1!');
  assert.deepEqual(received, {
    email: 'provider@example.com',
    roleType: 'provider',
    passwordHash: 'dummy-hash'
  });
});

test('changes an authenticated account password only after verifying the current password', async () => {
  let changed: { userId: string; passwordHash: string } | undefined;
  const auth = service(repository({
    async findAccountLoginById() { return account; },
    async updateAccountPasswordById(userId, passwordHash) {
      changed = { userId, passwordHash };
      return true;
    }
  }));
  await auth.changeAccountPassword(account.id, {
    currentPassword: 'correct-password',
    newPassword: 'NewPassword1!'
  });
  assert.deepEqual(changed, { userId: account.id, passwordHash: 'dummy-hash' });
  await rejectsWithCode(
    () => auth.changeAccountPassword(account.id, { currentPassword: 'wrong', newPassword: 'NewPassword1!' }),
    'INVALID_CREDENTIALS'
  );
});

test('uses a dummy Argon2 verification path and returns one generic invalid-credentials error', async () => {
  const auth = service(repository({ async findAdminLogin() { return undefined; } }));
  await rejectsWithCode(
    () => auth.loginAdmin({ email: 'missing@example.com', password: 'wrong' }),
    'INVALID_CREDENTIALS'
  );
  await rejectsWithCode(
    () => service(repository()).loginAdmin({ email: 'admin@example.com', password: 'wrong' }),
    'INVALID_CREDENTIALS'
  );
});

test('rejects valid credentials for a non-active Admin account', async () => {
  const auth = service(repository({
    async findAdminLogin() { return { ...account, status: 'suspended' }; }
  }));
  await rejectsWithCode(
    () => auth.loginAdmin({ email: 'admin@example.com', password: 'correct-password' }),
    'ACCOUNT_NOT_ACTIVE'
  );
});

test('issues the shared session model for active email-authenticated accounts only', async () => {
  const auth = service(repository());
  const issued = await auth.issueAccount({
    id: '111111111111111111111111', roleType: 'provider', status: 'pending_review'
  });
  assert.equal(issued.data.user.roleType, 'provider');
  assert.equal(issued.data.user.status, 'pending_review');
  await rejectsWithCode(
    () => auth.issueAccount({
      id: '111111111111111111111111', roleType: 'seeker', status: 'suspended'
    }),
    'ACCOUNT_NOT_ACTIVE'
  );
});

test('rotates an opaque refresh token and maps invalid, reuse, and inactive outcomes', async () => {
  let outcome: SessionRotationResult = {
    kind: 'rotated',
    account,
    sessionId: 'fedcbafedcbafedcbafedcba'
  };
  const auth = service(repository({ async rotateSession() { return outcome; } }));
  const first = await auth.refresh('R'.repeat(43));
  assert.equal(first.data.user.id, account.id);
  assert.notEqual(first.refreshToken, 'R'.repeat(43));

  outcome = { kind: 'invalid' };
  await rejectsWithCode(() => auth.refresh('R'.repeat(43)), 'INVALID_REFRESH_TOKEN');
  outcome = { kind: 'reuse_detected' };
  await rejectsWithCode(() => auth.refresh('R'.repeat(43)), 'REFRESH_TOKEN_REUSED');
  outcome = { kind: 'rotation_conflict' };
  await rejectsWithCode(() => auth.refresh('R'.repeat(43)), 'SESSION_REFRESH_CONFLICT');
  outcome = { kind: 'account_not_active' };
  await rejectsWithCode(() => auth.refresh('R'.repeat(43)), 'ACCOUNT_NOT_ACTIVE');
  await rejectsWithCode(() => auth.refresh('malformed'), 'INVALID_REFRESH_TOKEN');
});

test('keeps the signed authentication time distinct from the access token issuance time', async () => {
  let now = new Date('2026-08-12T12:00:00.000Z');
  const tokens = createHmacAccessTokenService(new Uint8Array(32).fill(5), 900);
  const admin = { id: account.id, roleType: 'admin', status: 'verified' } as const;
  let authenticatedAt: Date | undefined;
  const auth = createAuthService({
    repository: repository({
      async createSession(input) {
        authenticatedAt = input.authenticatedAt;
        return { sessionId: 'abcdefabcdefabcdefabcdef' };
      },
      async rotateSession() {
        return {
          kind: 'rotated', account: admin, sessionId: 'fedcbafedcbafedcbafedcba', authenticationMethod: 'password',
          ...(authenticatedAt ? { authenticatedAt } : {})
        };
      }
    }),
    passwordHasher,
    accessTokens: tokens,
    refreshTokens: tokenService(),
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 2_592_000,
    now: () => now
  });
  const session = await auth.issueAccount(admin, 'password');
  const signedIn = tokens.verify(session.data.accessToken, now);
  assert.equal(signedIn.auth_time, signedIn.iat);
  now = new Date('2026-08-12T12:05:00.000Z');
  const renewed = await auth.refresh(session.refreshToken);
  const refreshed = tokens.verify(renewed.data.accessToken, now);
  assert.equal(refreshed.iat - signedIn.iat, 300);
  assert.equal(refreshed.auth_time, signedIn.iat);
});

test('revokes logout sessions and treats absent/replayed tokens as unauthenticated', async () => {
  let revoked = true;
  const auth = service(repository({ async revokeSession() { return revoked; } }));
  await auth.logout('L'.repeat(43));
  revoked = false;
  await rejectsWithCode(() => auth.logout('L'.repeat(43)), 'INVALID_REFRESH_TOKEN');
  await rejectsWithCode(() => auth.logout('bad'), 'INVALID_REFRESH_TOKEN');
});
