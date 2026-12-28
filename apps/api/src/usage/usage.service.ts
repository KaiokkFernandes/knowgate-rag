import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaClient, UsageKind } from '@knowgate/db';
import type { UsageReport } from '@knowgate/shared';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env';
import { PRISMA } from '../database/database.module';
import { REDIS_CLIENT } from '../redis/redis.module';
import { counterKey, LIMITED_KINDS, localDate } from './usage-day';
import { UsageLimitExceededException } from './usage-limit.exception';

/** A counter outlives its day by a day, then Redis drops it by itself. */
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;

/**
 * Increments the counter only if it already exists. A missing counter is rebuilt from
 * PostgreSQL on the next check, and that sum already includes this event: incrementing a
 * missing key would instead create a counter holding only this one event.
 */
const INCREMENT_IF_EXISTS = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  return redis.call('INCRBY', KEYS[1], ARGV[1])
end
return nil`;

export interface UsageRecord {
  organizationId: string;
  userId: string | null;
  kind: UsageKind;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/**
 * Daily token limit per organization. PostgreSQL (UsageEvent) is the source of truth; Redis
 * holds a fast per-day counter that can always be rebuilt from it.
 */
@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);
  private readonly timeZone: string;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('USAGE_TIME_ZONE', { infer: true });
  }

  /** Throws 429 when the organization already used its daily Claude tokens. */
  async assertWithinLimit(organizationId: string): Promise<void> {
    const [organization, used] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { dailyTokenLimit: true },
      }),
      this.usedToday(organizationId),
    ]);
    if (used >= organization.dailyTokenLimit) {
      throw new UsageLimitExceededException(await this.nextReset());
    }
  }

  /** Stores the event (source of truth), then bumps the fast counter for limited kinds. */
  async record(event: UsageRecord): Promise<void> {
    await this.prisma.usageEvent.create({ data: event });
    if (!(LIMITED_KINDS as readonly UsageKind[]).includes(event.kind)) return;

    const tokens = event.inputTokens + event.outputTokens;
    const key = counterKey(event.organizationId, localDate(new Date(), this.timeZone));
    try {
      await this.redis.eval(INCREMENT_IF_EXISTS, 1, key, tokens);
    } catch (error) {
      // The event is already in PostgreSQL; a stale counter is fixed when it expires.
      this.logger.warn(`Usage counter not incremented: ${(error as Error).message}`);
    }
  }

  /** Claude tokens used today: from Redis, rebuilt from PostgreSQL when missing. */
  async usedToday(organizationId: string): Promise<number> {
    const key = counterKey(organizationId, localDate(new Date(), this.timeZone));
    try {
      const cached = await this.redis.get(key);
      if (cached !== null) return Number(cached);
      const used = await this.sumToday(organizationId);
      // NX: never overwrite a counter another request rebuilt (and incremented) meanwhile.
      await this.redis.set(key, used, 'EX', COUNTER_TTL_SECONDS, 'NX');
      return used;
    } catch (error) {
      // Redis is only a cache: without it the limit still holds, at the cost of a SUM query.
      this.logger.warn(
        `Usage counter unavailable, using the database: ${(error as Error).message}`,
      );
      return this.sumToday(organizationId);
    }
  }

  /** Daily usage per kind for the admin panel, read from PostgreSQL. */
  async report(organizationId: string, days: number): Promise<UsageReport> {
    const tz = this.timeZone;
    const [organization, rows, used, resetsAt] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { dailyTokenLimit: true },
      }),
      // Grouped by local day. The lower bound is a timestamptz, so the
      // (organizationId, createdAt) index still applies.
      this.prisma.$queryRaw<
        {
          date: string;
          kind: UsageKind;
          inputTokens: bigint;
          outputTokens: bigint;
          costUsd: number;
          events: bigint;
        }[]
      >`
        SELECT to_char("createdAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS "date",
               "kind",
               sum("inputTokens")::bigint AS "inputTokens",
               sum("outputTokens")::bigint AS "outputTokens",
               sum("costUsd")::float8 AS "costUsd",
               count(*) AS "events"
        FROM "UsageEvent"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "createdAt" >= (date_trunc('day', now() AT TIME ZONE ${tz})
                              - make_interval(days => ${days - 1}::int)) AT TIME ZONE ${tz}
        GROUP BY 1, 2
        ORDER BY 1, 2`,
      this.sumToday(organizationId),
      this.nextReset(),
    ]);

    const dayRows = rows.map((row) => ({
      date: row.date,
      kind: row.kind,
      inputTokens: Number(row.inputTokens),
      outputTokens: Number(row.outputTokens),
      costUsd: row.costUsd,
      events: Number(row.events),
    }));
    return {
      timeZone: tz,
      dailyTokenLimit: organization.dailyTokenLimit,
      today: {
        usedTokens: used,
        remainingTokens: Math.max(0, organization.dailyTokenLimit - used),
        resetsAt: resetsAt.toISOString(),
      },
      days: dayRows,
      totalCostUsd: Number(dayRows.reduce((sum, row) => sum + row.costUsd, 0).toFixed(6)),
    };
  }

  /** Source of truth: today's limited tokens summed in PostgreSQL. */
  private async sumToday(organizationId: string): Promise<number> {
    const tz = this.timeZone;
    const [row] = await this.prisma.$queryRaw<{ tokens: bigint }[]>`
      SELECT coalesce(sum("inputTokens" + "outputTokens"), 0)::bigint AS "tokens"
      FROM "UsageEvent"
      WHERE "organizationId" = ${organizationId}::uuid
        AND "kind"::text IN ('CHAT', 'CONTEXTUALIZE')
        AND "createdAt" >= date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}`;
    return Number(row?.tokens ?? 0);
  }

  /** Next local midnight. PostgreSQL resolves the offset, daylight saving time included. */
  private async nextReset(): Promise<Date> {
    const tz = this.timeZone;
    const [row] = await this.prisma.$queryRaw<{ resetsAt: Date | string }[]>`
      SELECT (date_trunc('day', now() AT TIME ZONE ${tz}) + interval '1 day') AT TIME ZONE ${tz}
             AS "resetsAt"`;
    if (!row) throw new Error('Could not compute the usage reset time');
    return new Date(row.resetsAt);
  }
}
