import { Controller, Get, Query } from '@nestjs/common';
import { type UsageQuery, usageQuerySchema } from '@knowgate/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CurrentMembership, type OrgMembership, Roles } from '../organizations/org-access';
import { UsageService } from './usage.service';

@Controller('orgs/:orgId/usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  /** Tokens and cost per day and kind, plus today's limit status. Admins only. */
  @Get()
  @Roles('ADMIN')
  report(
    @CurrentMembership() membership: OrgMembership,
    @Query(new ZodValidationPipe(usageQuerySchema)) query: UsageQuery,
  ) {
    return this.usage.report(membership.organizationId, query.days);
  }
}
