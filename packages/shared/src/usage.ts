import { z } from 'zod';

/** GET /orgs/:orgId/usage?days=N: how many local days of history to return (today included). */
export const usageQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});

export const usageKindSchema = z.enum(['CHAT', 'EMBEDDING', 'CONTEXTUALIZE']);

/** Usage of one kind on one local day. */
export const usageDaySchema = z.object({
  date: z.string(), // YYYY-MM-DD in the usage time zone
  kind: usageKindSchema,
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  costUsd: z.number(),
  events: z.number().int(),
});

export const usageReportSchema = z.object({
  timeZone: z.string(),
  dailyTokenLimit: z.number().int(),
  today: z.object({
    /** Claude tokens (input + output) counted against the daily limit. */
    usedTokens: z.number().int(),
    remainingTokens: z.number().int(),
    /** When the daily counter starts over (next local midnight, ISO 8601). */
    resetsAt: z.string(),
  }),
  days: z.array(usageDaySchema),
  totalCostUsd: z.number(),
});

export type UsageQuery = z.infer<typeof usageQuerySchema>;
export type UsageDay = z.infer<typeof usageDaySchema>;
export type UsageReport = z.infer<typeof usageReportSchema>;
