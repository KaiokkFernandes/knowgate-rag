import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { validateEnv } from './config/env';
import { DatabaseModule } from './database/database.module';
import { DocumentsModule } from './documents/documents.module';
import { EmbeddingsModule } from './embeddings/embeddings.module';
import { HealthModule } from './health/health.module';
import { LlmModule } from './llm/llm.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { RedisModule } from './redis/redis.module';
import { RetrievalModule } from './retrieval/retrieval.module';
import { SecurityModule } from './security/security.module';
import { UsageModule } from './usage/usage.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Single .env at the monorepo root (dev). In containers, real env vars win.
      envFilePath: '../../.env',
      validate: validateEnv,
    }),
    DatabaseModule,
    RedisModule,
    SecurityModule,
    HealthModule,
    // Order matters: global guards run in registration order, so the JWT guard (AuthModule)
    // authenticates the user before OrgAccessGuard (OrganizationsModule) checks membership.
    AuthModule,
    OrganizationsModule,
    UsersModule,
    EmbeddingsModule,
    DocumentsModule,
    RetrievalModule,
    LlmModule,
    UsageModule,
    ChatModule,
  ],
})
export class AppModule {}
