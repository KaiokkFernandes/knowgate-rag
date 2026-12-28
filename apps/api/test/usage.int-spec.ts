import type { INestApplication } from '@nestjs/common';
import type { UsageReport } from '@knowgate/shared';
import type { Redis } from 'ioredis';
import { Pool } from 'pg';
import request from 'supertest';
import type { App } from 'supertest/types';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { type AnswerEvent, type AnswerRequest, LLM_PROVIDER } from '../src/llm/llm-provider';
import { REDIS_CLIENT } from '../src/redis/redis.module';
import { counterKey, localDate } from '../src/usage/usage-day';
import { createApp } from './setup/create-app';
import { registerUser, type TestUser } from './setup/users';

class SpyLlm extends FakeLlmProvider {
  calls = 0;

  override answer(request: AnswerRequest, onEvent: (event: AnswerEvent) => void) {
    this.calls++;
    return super.answer(request, onEvent);
  }
}

const TIME_ZONE = 'America/Sao_Paulo';
const QUESTION = 'Em quantos dias úteis o reembolso de despesas de viagem é pago?';

describe('Usage limit and report (integration)', () => {
  let app: INestApplication<App>;
  let pool: Pool;
  let redis: Redis;
  const llm = new SpyLlm();
  let admin: TestUser;
  let member: TestUser;
  let outsider: TestUser;

  const server = () => request(app.getHttpServer());
  const auth = (user: TestUser, r: request.Test) => r.set('Authorization', `Bearer ${user.token}`);

  /** A new organization of `admin` (with `member`) holding one embedded document. */
  async function createOrg(withDocument = true): Promise<string> {
    const orgId = (
      (await auth(admin, server().post('/orgs')).send({ name: 'Acme' }).expect(201)).body as {
        id: string;
      }
    ).id;
    await auth(admin, server().post(`/orgs/${orgId}/members`))
      .send({ email: member.email })
      .expect(201);
    if (!withDocument) return orgId;

    const upload = await auth(admin, server().post(`/orgs/${orgId}/documents`))
      .field('title', 'Política de reembolso')
      .attach(
        'file',
        Buffer.from('# Prazos\nO reembolso de despesas de viagem é pago em até cinco dias úteis.'),
        'doc.md',
      )
      .expect(201);
    const documentId = (upload.body as { id: string }).id;
    for (let i = 0; i < 100; i++) {
      const { rows } = await pool.query<{ status: string }>(
        'SELECT status FROM "Document" WHERE id = $1',
        [documentId],
      );
      if (rows[0]?.status === 'READY') return orgId;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error('Document was not embedded');
  }

  const ask = (user: TestUser, orgId: string) =>
    auth(user, server().post(`/orgs/${orgId}/chat`)).send({ question: QUESTION });

  const setLimit = (orgId: string, limit: number) =>
    pool.query('UPDATE "Organization" SET "dailyTokenLimit" = $2 WHERE id = $1', [orgId, limit]);

  async function insertEvent(orgId: string, kind: string, tokens: number, createdAt = new Date()) {
    await pool.query(
      `INSERT INTO "UsageEvent" ("organizationId", kind, model, "inputTokens", "outputTokens", "costUsd", "createdAt")
       VALUES ($1, $2::"UsageKind", 'test-model', $3, 0, 0.5, $4)`,
      [orgId, kind, tokens, createdAt],
    );
  }

  async function chatTokensToday(orgId: string): Promise<number> {
    const { rows } = await pool.query<{ tokens: string }>(
      `SELECT coalesce(sum("inputTokens" + "outputTokens"), 0) AS tokens FROM "UsageEvent"
       WHERE "organizationId" = $1 AND kind = 'CHAT'`,
      [orgId],
    );
    return Number(rows[0]?.tokens);
  }

  const todayKey = (orgId: string) => counterKey(orgId, localDate(new Date(), TIME_ZONE));

  beforeAll(async () => {
    app = await createApp(
      {
        AUTH_RATE_LIMIT_PER_MINUTE: '1000',
        RATE_LIMIT_PER_MINUTE: '10000',
        CHAT_MIN_SIMILARITY: '0.5',
        USAGE_TIME_ZONE: TIME_ZONE,
      },
      [{ token: LLM_PROVIDER, value: llm }],
    );
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    redis = app.get(REDIS_CLIENT);
    [admin, member, outsider] = await Promise.all([
      registerUser(app),
      registerUser(app),
      registerUser(app),
    ]);
  });

  afterAll(async () => {
    await pool.end();
    await app.close();
  });

  beforeEach(() => {
    llm.calls = 0;
  });

  it('answers 429 once the daily limit is used, without calling the model', async () => {
    const orgId = await createOrg();
    const otherOrgId = await createOrg();
    await setLimit(orgId, 1);

    // Under the limit (0 used): the answer goes through and its tokens are counted.
    await ask(member, orgId).expect(200);
    expect(llm.calls).toBe(1);
    const used = await chatTokensToday(orgId);
    expect(used).toBeGreaterThan(1);
    expect(Number(await redis.get(todayKey(orgId)))).toBe(used);

    const { rows: before } = await pool.query(
      'SELECT id FROM "Conversation" WHERE "organizationId" = $1',
      [orgId],
    );
    const blocked = await ask(member, orgId).expect(429);
    expect(blocked.body).toMatchObject({
      statusCode: 429,
      code: 'DAILY_TOKEN_LIMIT_EXCEEDED',
      message: expect.stringMatching(/limite diário/) as string,
    });
    const resetsAt = new Date((blocked.body as { resetsAt: string }).resetsAt);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(resetsAt.getTime()).toBeGreaterThan(Date.now());
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(24 * 60 * 60);
    // The admin is limited too; nothing was spent or stored for the blocked requests.
    await ask(admin, orgId).expect(429);
    expect(llm.calls).toBe(1);
    const { rows: after } = await pool.query(
      'SELECT id FROM "Conversation" WHERE "organizationId" = $1',
      [orgId],
    );
    expect(after).toHaveLength(before.length);

    // The limit belongs to the organization: another one keeps answering.
    await ask(member, otherOrgId).expect(200);
  });

  it('rebuilds a missing counter from PostgreSQL, the source of truth', async () => {
    const orgId = await createOrg();
    await setLimit(orgId, 1000);
    await ask(member, orgId).expect(200);
    expect(await redis.get(todayKey(orgId))).not.toBeNull();

    // Redis lost the counter (restart, eviction) while the database got more usage.
    await redis.del(todayKey(orgId));
    await insertEvent(orgId, 'CHAT', 1000);
    await ask(member, orgId).expect(429);
    expect(Number(await redis.get(todayKey(orgId)))).toBe(await chatTokensToday(orgId));
  });

  it('counts only Claude tokens of the current local day', async () => {
    const orgId = await createOrg();
    await setLimit(orgId, 1000);
    // Embeddings are recorded for cost but are not Claude tokens.
    await insertEvent(orgId, 'EMBEDDING', 1_000_000);
    // 23:59 of yesterday in São Paulo (02:59 UTC today) belongs to yesterday's budget.
    const yesterday = new Date(`${localDate(new Date(), TIME_ZONE)}T02:59:00Z`);
    await insertEvent(orgId, 'CHAT', 5000, yesterday);
    await ask(member, orgId).expect(200);
    // Contextual Retrieval calls Claude too, so it counts.
    await insertEvent(orgId, 'CONTEXTUALIZE', 1000);
    await redis.del(todayKey(orgId));
    await ask(member, orgId).expect(429);
  });

  it('reports usage per day and kind to admins only', async () => {
    const orgId = await createOrg();
    await setLimit(orgId, 50_000);
    await ask(member, orgId).expect(200);
    const yesterday = new Date(`${localDate(new Date(), TIME_ZONE)}T02:59:00Z`);
    await insertEvent(orgId, 'CHAT', 300, yesterday);

    const response = await auth(admin, server().get(`/orgs/${orgId}/usage?days=7`)).expect(200);
    const report = response.body as UsageReport;
    const today = localDate(new Date(), TIME_ZONE);
    const yesterdayDate = localDate(yesterday, TIME_ZONE);
    const chatToday = (await chatTokensToday(orgId)) - 300;

    expect(report).toMatchObject({
      timeZone: TIME_ZONE,
      dailyTokenLimit: 50_000,
      today: { usedTokens: chatToday, remainingTokens: 50_000 - chatToday },
    });
    expect(report.days.map((d) => [d.date, d.kind])).toEqual([
      [yesterdayDate, 'CHAT'],
      [today, 'CHAT'],
      [today, 'EMBEDDING'],
    ]);
    expect(report.days[0]).toMatchObject({ inputTokens: 300, costUsd: 0.5, events: 1 });
    expect(report.totalCostUsd).toBeCloseTo(
      0.5 + report.days.slice(1).reduce((s, d) => s + d.costUsd, 0),
    );

    // Only today with days=1.
    const todayOnly = await auth(admin, server().get(`/orgs/${orgId}/usage?days=1`)).expect(200);
    expect((todayOnly.body as UsageReport).days.every((d) => d.date === today)).toBe(true);

    await auth(member, server().get(`/orgs/${orgId}/usage`)).expect(403);
    await auth(outsider, server().get(`/orgs/${orgId}/usage`)).expect(404);
    await auth(admin, server().get(`/orgs/${orgId}/usage?days=0`)).expect(400);
    await auth(admin, server().get(`/orgs/${orgId}/usage?days=91`)).expect(400);
  });

  it('starts an empty report for a new organization', async () => {
    const orgId = await createOrg(false);
    const response = await auth(admin, server().get(`/orgs/${orgId}/usage`)).expect(200);
    expect(response.body).toMatchObject({ days: [], totalCostUsd: 0, today: { usedTokens: 0 } });
  });
});
