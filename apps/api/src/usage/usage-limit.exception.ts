import { HttpException, HttpStatus } from '@nestjs/common';

export const USAGE_LIMIT_MESSAGE =
  'Sua organização atingiu o limite diário de uso do assistente. Tente novamente após o horário indicado em resetsAt.';

/** 429 for an organization over its daily token limit, with the moment the counter resets. */
export class UsageLimitExceededException extends HttpException {
  constructor(readonly resetsAt: Date) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        code: 'DAILY_TOKEN_LIMIT_EXCEEDED',
        message: USAGE_LIMIT_MESSAGE,
        resetsAt: resetsAt.toISOString(),
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Value of the Retry-After header (whole seconds, at least 1). */
  retryAfterSeconds(now = new Date()): number {
    return Math.max(1, Math.ceil((this.resetsAt.getTime() - now.getTime()) / 1000));
  }
}
