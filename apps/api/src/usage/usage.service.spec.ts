import type { ConfigService } from '@nestjs/config';
import type { PrismaClient } from '@knowgate/db';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env';
import { UsageLimitExceededException } from './usage-limit.exception';
import { UsageService, type UsageRecord } from './usage.service';

const ORG = '00000000-0000-0000-0000-000000000001';

function setup(redis: Partial<Record<'get' | 'set' | 'eval', jest.Mock>>, dbTokens = 0) {
  const resetsAt = new Date(Date.now() + 3_600_000);
  const prisma = {
    organization: { findUniqueOrThrow: jest.fn().mockResolvedValue({ dailyTokenLimit: 100 }) },
    usageEvent: { create: jest.fn().mockResolvedValue({}) },
    // sumToday and nextReset are the only raw queries on these paths.
    $queryRaw: jest.fn((strings: TemplateStringsArray) =>
      Promise.resolve(
        strings.join('').includes('resetsAt') ? [{ resetsAt }] : [{ tokens: BigInt(dbTokens) }],
      ),
    ),
  };
  const config = { get: () => 'America/Sao_Paulo' } as unknown as ConfigService<Env, true>;
  const service = new UsageService(
    prisma as unknown as PrismaClient,
    redis as unknown as Redis,
    config,
  );
  return { service, prisma };
}

const event = (kind: UsageRecord['kind']): UsageRecord => ({
  organizationId: ORG,
  userId: null,
  kind,
  model: 'm',
  inputTokens: 30,
  outputTokens: 12,
  costUsd: 0,
});

describe('UsageService', () => {
  it('uses the Redis counter when it exists', async () => {
    const { service, prisma } = setup({ get: jest.fn().mockResolvedValue('99') }, 500);
    await expect(service.assertWithinLimit(ORG)).resolves.toBeUndefined();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects at the limit (used >= limit)', async () => {
    const { service } = setup({ get: jest.fn().mockResolvedValue('100') });
    await expect(service.assertWithinLimit(ORG)).rejects.toBeInstanceOf(
      UsageLimitExceededException,
    );
  });

  it('rebuilds a missing counter from the database without overwriting a newer one', async () => {
    const set = jest.fn().mockResolvedValue('OK');
    const { service } = setup({ get: jest.fn().mockResolvedValue(null), set }, 150);
    await expect(service.assertWithinLimit(ORG)).rejects.toBeInstanceOf(
      UsageLimitExceededException,
    );
    expect(set).toHaveBeenCalledWith(
      expect.stringContaining(ORG),
      150,
      'EX',
      expect.any(Number),
      'NX',
    );
  });

  it('falls back to the database when Redis is down', async () => {
    const { service } = setup({ get: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) }, 150);
    await expect(service.assertWithinLimit(ORG)).rejects.toBeInstanceOf(
      UsageLimitExceededException,
    );
  });

  it('increments the counter only for Claude usage, and only if it exists', async () => {
    const evalMock = jest.fn().mockResolvedValue(42);
    const { service, prisma } = setup({ eval: evalMock });

    await service.record(event('EMBEDDING'));
    expect(evalMock).not.toHaveBeenCalled();
    await service.record(event('CHAT'));
    expect(evalMock).toHaveBeenCalledWith(
      expect.stringContaining('EXISTS'),
      1,
      expect.stringContaining(ORG),
      42,
    );
    expect(prisma.usageEvent.create).toHaveBeenCalledTimes(2);
  });

  it('keeps the recorded event when Redis fails to increment', async () => {
    const { service, prisma } = setup({ eval: jest.fn().mockRejectedValue(new Error('down')) });
    await expect(service.record(event('CHAT'))).resolves.toBeUndefined();
    expect(prisma.usageEvent.create).toHaveBeenCalled();
  });
});

describe('UsageLimitExceededException', () => {
  it('derives Retry-After from the reset time, never below 1 second', () => {
    const now = new Date('2026-12-28T12:00:00Z');
    expect(
      new UsageLimitExceededException(new Date('2026-12-28T12:00:10.2Z')).retryAfterSeconds(now),
    ).toBe(11);
    expect(new UsageLimitExceededException(now).retryAfterSeconds(now)).toBe(1);
  });
});
