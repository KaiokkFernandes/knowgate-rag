# KnowGate

[![CI](https://github.com/KaiokkFernandes/knowgate-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/KaiokkFernandes/knowgate-rag/actions/workflows/ci.yml)

> Internal knowledge assistant that answers from company documents **with citations**, shows each
> user **only what their team can see**, and **masks personal data** before anything reaches the LLM.

**Status:** phase 4 in progress — the web app (chat, documents, people and teams, usage) is
done; end-to-end tests and the deploy are next.

## The problem

Company knowledge is scattered across PDFs, policies and manuals. Plugging a generic AI assistant on
top of it creates two new risks: leaking documents across teams (or across companies, in a SaaS) and
sending personal data (CPF, e-mail, phone) to a third-party model. KnowGate answers only from the
documents the user is allowed to read, cites the source of every answer, says "not found" instead of
inventing, and tracks LLM cost per organization with a daily limit.

## Architecture

```
apps/web  (Next.js: chat + admin panel)
     │ HTTP (JWT)
apps/api  (NestJS)
   ├── auth        → JWT, organizations, teams, roles (ADMIN, MEMBER)
   ├── documents   → upload, parsing, chunking, contextualization, embeddings
   ├── retrieval   → hybrid search (pgvector + full-text) with access filter
   ├── chat        → Claude answers with citations, conversations
   ├── privacy     → personal data masking
   └── usage       → tokens, cost, daily limit (Redis)
     │
   ├── PostgreSQL + pgvector (data, vectors, full-text)
   ├── Redis (usage limits, cache)
   ├── Voyage AI (embeddings)
   └── Claude API (answers, Contextual Retrieval)

apps/mcp  (MCP server) → exposes KnowGate search as a tool, same access rules
packages/shared        → types and Zod schemas shared by api and web
packages/db            → Prisma schema, migrations and client (shared by api, mcp and scripts)
```

## Running locally

Requirements: **Node 26** (`nvm use`), **pnpm 12** and **Docker** with Compose.

```bash
pnpm install
cp .env.example .env          # then edit the values
docker compose up -d          # Postgres (pgvector) + Redis, with healthchecks
pnpm db:migrate               # apply migrations
pnpm dev                      # api on :3001, web on :3000
curl http://localhost:3001/health
```

`GET /health` returns `200` when Postgres and Redis respond, and `503` with the failing dependency
otherwise.

### Everything in Docker

```bash
cp .env.example .env          # set JWT_SECRET (openssl rand -hex 32) and POSTGRES_PASSWORD
docker compose --profile app up -d --build
```

This builds the images, runs the migrations as a one-shot `migrate` job, then starts the API
(`:3001`) and the web app (`:3000`), each waiting for its dependencies to be healthy. Set
`COMPOSE_PROFILES=app` in `.env` to make it the default for `docker compose up`.

On a fresh clone, run `pnpm build` once before `pnpm lint` or `pnpm typecheck`: they resolve
`@knowgate/shared` from its build output and need the generated Prisma client.

### Scripts (root)

| Script                  | What it does                                     |
| ----------------------- | ------------------------------------------------ |
| `pnpm dev`              | Builds `shared`, then runs every app in watch    |
| `pnpm build`            | Builds every package in dependency order         |
| `pnpm lint`             | ESLint in every package                          |
| `pnpm typecheck`        | `tsc --noEmit` in every package                  |
| `pnpm test`             | Unit tests (Jest)                                |
| `pnpm test:integration` | Integration tests (Testcontainers, needs Docker) |
| `pnpm db:migrate`       | Create/apply migrations (`prisma migrate dev`)   |
| `pnpm db:generate`      | Generate the Prisma client                       |
| `pnpm db:reset`         | Drop the dev database and re-apply migrations    |
| `pnpm db:studio`        | Open Prisma Studio                               |
| `pnpm format:check`     | Prettier check                                   |

## Technical decisions

### Database

- **PostgreSQL + pgvector** instead of a dedicated vector database: the domain is relational
  (organizations, teams, roles, visibility), a document and its chunks are written in one
  transaction, and Row Level Security can be added as a second isolation layer.
- **Tenant-safe composite foreign keys:** `Chunk`, `DocumentTeam` and `TeamMember` reference
  `(organizationId, id)`, so the database itself rejects a chunk whose organization differs from
  its document, or a document shared with another organization's team.
- **Embeddings:** Voyage `voyage-4-large`, 1024 dimensions, HNSW index with cosine distance.
  Voyage vectors are unit-length (cosine and inner product rank identically); cosine stays
  correct for non-normalized vectors such as test fakes.
- **Full-text:** a `portuguese_unaccent` text search configuration (unaccent as a dictionary,
  then Portuguese stemming) feeding a `STORED` generated `tsvector` column with a GIN index.
- **Prisma and hand-written SQL:** Prisma cannot represent the HNSW index or the generated
  column and would drop them on every new migration, so `Chunk` is declared as an external table
  (`prisma.config.ts`) and its DDL is written by hand. An integration test fails if Prisma ever
  detects drift.
- **Ids:** UUIDv7 generated by Postgres 18 (`uuidv7()`), time-ordered for B-tree locality.

### Authentication

- **Passwords:** Argon2id with the OWASP minimum parameters (19 MiB, 2 iterations, 1 lane),
  8 to 128 characters (NIST SP 800-63B), automatic rehash on login if parameters get stronger.
- **Access token:** HS256 JWT, 15 minutes, only the user id as claim; algorithm, issuer and
  audience are pinned on verification. Roles are checked per request, never stored in the token,
  so removing a member takes effect immediately.
- **Refresh token:** 32 random bytes in an `httpOnly`, `SameSite=Strict`, `Path=/auth` cookie;
  only its SHA-256 is stored. Rotated on every use; reusing a rotated token revokes every session
  of the user (theft detection). The revocation is a conditional update, so concurrent refreshes
  with the same token cannot both succeed.
- **No account enumeration on login:** the same 401 for unknown e-mail and wrong password, with a
  dummy Argon2 verification so both take the same time.
- **Secure by default:** a global guard requires a token on every route unless it is `@Public()`.
- **Abuse protection:** Helmet headers; rate limit of 100 req/min per IP, 5 req/min on login and
  register (429 with `Retry-After`).

### Organizations and access control

| Endpoint                                               | Who        |
| ------------------------------------------------------ | ---------- |
| `POST /orgs` (creator becomes ADMIN)                   | any user   |
| `GET /orgs/:orgId`, `GET .../members`, `GET .../teams` | members    |
| `POST/PATCH/DELETE .../members[/:userId]`              | admins     |
| `DELETE .../members/:ownId` (leave)                    | any member |
| `POST/DELETE .../teams[/:teamId]`                      | admins     |
| `PUT/DELETE .../teams/:teamId/members/:userId`         | admins     |

- **Tenant in the route, membership checked per request:** a global guard runs on every route
  with `:orgId` (secure by default) and loads the membership by primary key on each request.
  Roles never live in the token, so removing a member or changing a role applies immediately.
- **404 for non-members, 403 for insufficient role:** outsiders cannot tell whether an
  organization exists; members already know it, so a missing role is a plain 403.
- **No IDOR:** team queries always filter by the team id and the organization id from the route,
  never by the id alone; composite foreign keys enforce the same rule in the database.
- **Always one admin:** membership changes lock the organization row (`SELECT ... FOR UPDATE`).
  Without the lock, two admins demoting each other at the same time left the organization with
  no admin in 7 of 8 attempts; with it, an integration test runs the race and always keeps one.

### Documents and chunking

| Endpoint                                    | Who                                   |
| ------------------------------------------- | ------------------------------------- |
| `POST /orgs/:orgId/documents` (multipart)   | admins                                |
| `GET /orgs/:orgId/documents[/:documentId]`  | members (only the documents they see) |
| `DELETE /orgs/:orgId/documents/:documentId` | admins                                |

- **Visibility:** `ORG` (every member) or `TEAMS` (members of the listed teams). Admins see every
  document of the organization because they manage them. A document a user cannot see answers
  `404`, the same as one that does not exist.
- **Trust the content, not the name:** the type is checked by extension **and** content (PDF
  magic bytes, strict UTF-8 without NUL bytes for text), so a renamed binary gets `415`. Files
  over `UPLOAD_MAX_BYTES` get `413`; PDFs without a text layer (scans) get `422`. Uploads stay in
  memory and are never written to disk.
- **Fail fast, then store atomically:** parsing and chunking run inside the request, so a bad
  file is rejected immediately; the document and all its chunks are then written in one
  transaction. The document stays `PENDING` until its chunks get embeddings.
- **Parsing keeps the citation target:** PDF text per page (`unpdf`, a server build of Mozilla's
  pdf.js, no native dependencies), Markdown per heading (reference = heading trail, such as
  `Reembolso > Prazos`), plain text per paragraph range.
- **Structure-aware chunking:** paragraphs are packed up to **400 estimated tokens** with
  **60 tokens (15%) of overlap**; a chunk never crosses a page or section, so every chunk has an
  exact reference. Oversized paragraphs are split by sentence, then by word.
  - Why 400: internal policies and manuals have short sections; small chunks make citations
    precise and keep the prompt cheap. The cost is less surrounding context per chunk, which
    Contextual Retrieval (phase 5) addresses. Both values are settings, to be compared in the
    eval.
  - Tokens are estimated as characters / 4 (no tokenizer dependency); the exact number of
    embedded tokens comes from the embeddings API.

### Personal data masking

- CPF, CNPJ (numeric and the new alphanumeric format), e-mail and phone numbers are replaced by
  `[CPF]`, `[CNPJ]`, `[EMAIL]` and `[TELEFONE]` **at ingestion**, before anything is stored: the
  database, the embeddings API and Claude only ever see placeholders (data minimization, LGPD).
- **Privacy first, few false positives:** a formatted value (`529.982.247-25`) is always masked; a
  bare digit run is masked as CPF/CNPJ only when its check digits are valid, so order numbers and
  amounts are kept. Phones need an area code, so `2025-2026` is not a phone.
- Logs record how many items were masked, never the values.

### Embeddings

- **Provider interface:** `EmbeddingProvider` with a Voyage implementation (REST API via `fetch`,
  one endpoint, so no SDK) and a deterministic offline fake (hashing trick) for tests and local
  development. The env validation refuses the paid provider when `NODE_ENV=test` and the fake one
  in production.
- **Model:** `voyage-4-large`, 1024 dimensions, `input_type: document` for chunks (`query` for
  questions, in phase 2c); `truncation: false`, so an oversized text fails instead of being
  silently cut.
- **Resilience:** requests are batched under the API limits (128 texts, ~80K estimated tokens,
  for a 120K limit); 429, 5xx, network errors and timeouts are retried with exponential backoff,
  full jitter and `Retry-After`. Other 4xx fail immediately. Errors never include the key or the
  text.
- **Background worker:** the upload answers right away with `PENDING`; an in-process queue embeds
  one document at a time (`PROCESSING`, then `READY` or `FAILED`). It is **resumable**: only
  chunks without an embedding are sent, and unfinished documents are picked up again when the API
  starts, so a crash never pays twice for the same chunk.
- **Cost:** each batch records a `UsageEvent` (`EMBEDDING`) with the exact token count from the
  API and its list-price cost ($0.12 per million tokens).

### Hybrid search

`POST /orgs/:orgId/search` with `{ "query": "...", "limit": 8 }` (any member) returns the chunks
the user may read, each with document title, reference (page or section), content and scores.

- **Two retrievers, one ranking:** vector similarity (pgvector, cosine, HNSW) finds paraphrases;
  Portuguese full-text (`portuguese_unaccent`) finds exact terms, codes and names that embeddings
  blur. Each takes its best 40 candidates and **Reciprocal Rank Fusion** combines them
  (`score = Σ 1 / (60 + rank)`): it uses ranks only, so cosine distance and `ts_rank` never need
  to be put on the same scale.
- **OR semantics for questions:** `plainto_tsquery` requires every word, too strict for a natural
  question; the words are joined with OR and `ts_rank_cd` still favors chunks matching more of
  them.
- **Access filter inside the SQL**, never after it: tenant, `READY` documents, then `ORG` or a
  team of the user (admins: every document of the organization). Filtering the top-k afterwards
  would leak nothing but would silently return fewer results.
- **HNSW and filters:** HNSW filters _after_ finding the nearest neighbors. If they all belong to
  documents the user cannot see, an index scan returns nothing. pgvector 0.8 iterative scans
  (`SET LOCAL hnsw.iterative_scan = relaxed_order`, transaction-scoped) keep scanning until enough
  rows pass the filter.
  - What the tests showed: for a few thousand chunks Postgres prefers an exact plan (B-tree on
    the tenant plus a sort), so the problem only appears at scale. The test forces the HNSW plan
    to prove it: a member next to 2,000 invisible chunks gets **0** results without iterative
    scan and **3** with it.
- **Privacy and cost:** the question is masked like the documents before being embedded
  (`input_type: query`); its embedding is recorded in `UsageEvent`. When the user can read
  nothing, the search returns early without calling the provider. The question travels in a POST
  body, so it never ends up in URLs or access logs.
- **Tests:** tenant isolation with a question identical to another organization's content, a
  small organization next to a much larger one, team visibility (member, outsider, admin) and
  `READY`-only search.

### Answers with citations

`POST /orgs/:orgId/chat` with `{ "question": "...", "conversationId"?: "..." }` (any member)
streams the answer as **Server-Sent Events**:

| Event      | Data                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------- |
| `meta`     | `conversationId` and the `sources` sent to the model (chunk, document, reference, text)   |
| `text`     | the next piece of the answer                                                              |
| `citation` | `sourceIndex` and `citedText`, as soon as Claude cites a source                           |
| `done`     | final `answer`, `citations` with character offsets, `notFound`, `stopReason`, `messageId` |
| `error`    | a generic message (details stay in the server log, without the question)                  |

`GET /orgs/:orgId/conversations` and `GET /orgs/:orgId/conversations/:id` list and reopen the
user's own conversations.

- **Native citations instead of prompt-only citations:** each chunk goes to Claude as a
  `search_result` block with `citations: { enabled: true }`. The API returns structured citations
  (`search_result_index` plus the exact `cited_text`) attached to the text they support, so the
  model cannot make up a source or a quote, and the API maps each citation back to its chunk and
  document. The alternative (asking for `[1]` markers in the prompt and parsing them) breaks
  silently when the model formats them differently.
- **No basis, no answer:** chunks below `CHAT_MIN_SIMILARITY` (cosine similarity of the vector
  search) are dropped; if none remain, the API answers "Não encontrei essa informação nos
  documentos disponíveis." **without calling the model**, so it cannot invent and it costs
  nothing. Full-text-only matches have no similarity and are not sent: a shared word is not
  evidence. The threshold (0.4) is provisional and is tuned with the eval in phase 5.
- **Prompt injection:** document text only enters as search-result data, never as
  instructions. The instructions live in the system prompt, which tells Claude to treat the
  documents as data and ignore any instructions inside them.
- **Prompt caching:** the fixed system prompt carries a `cache_control` breakpoint. It only pays
  off once the cached prefix reaches the model's minimum (512 tokens on Haiku 5.5); the usage
  fields `cache_read_input_tokens` / `cache_creation_input_tokens` are recorded either way.
- **Streaming end to end:** Claude's stream is forwarded as it arrives (`X-Accel-Buffering: no`
  disables proxy buffering). Validation, the conversation check and retrieval run first, so
  their errors are normal HTTP statuses; once streaming starts, failures become an `error` event.
  If the client disconnects, the request to Claude is aborted, so nobody pays for unread tokens.
- **Model and effort by configuration:** `CLAUDE_MODEL` (Haiku 5.5 by default, Opus 5.5 for
  comparison), `CLAUDE_EFFORT` (`low` by default: short grounded answers do not need long
  reasoning) and `CLAUDE_MAX_TOKENS`. Unknown models are rejected at startup because their cost
  could not be computed.
- **Privacy:** the question is masked before it is embedded, sent to Claude or stored; the
  history sent for follow-up questions (last 6 messages) is the stored, masked text.
- **Cost:** each answer records input (including cached), output tokens and the cost in USD on
  the message and as a `CHAT` `UsageEvent` (cache reads at 0.1x and 5-minute cache writes at
  1.25x the input price).
- **Tests without paid APIs:** `LlmProvider` has an Anthropic implementation (unit-tested with a
  stub client that replays stream events) and an offline fake used by the integration tests:
  SSE order, citation offsets, "not found" without a model call, team visibility, masking,
  conversation ownership, history and mid-stream failures.

### Usage and the daily limit

Every billable call is a `UsageEvent` in PostgreSQL (`CHAT`, `EMBEDDING`, later `CONTEXTUALIZE`),
with tokens and cost in USD. Before each chat question, the API checks the organization's
`dailyTokenLimit`; once today's Claude tokens (input, cached input and output) reach it, the
request gets **429** before anything is spent:

```json
{
  "statusCode": 429,
  "code": "DAILY_TOKEN_LIMIT_EXCEEDED",
  "message": "Sua organização atingiu o limite diário de uso do assistente. ...",
  "resetsAt": "2026-12-29T03:00:00.000Z"
}
```

with a `Retry-After` header (seconds until the reset). `GET /orgs/:orgId/usage?days=30` (admins
only) returns tokens, cost and event count per local day and kind, plus today's used and
remaining tokens.

- **PostgreSQL is the source of truth, Redis a rebuildable counter:** a per-day key
  (`usage:tokens:<orgId>:<date>`, expiring after 2 days) avoids a `SUM` per question. A missing
  key (restart, eviction, first question of the day) is rebuilt from `UsageEvent` with `SET NX`,
  so a concurrent rebuild never overwrites a counter another request already incremented.
  Increments run in a Lua script that only touches an existing key: incrementing a missing key
  would create a counter holding only that one event. If Redis is down, the check falls back to
  the database (the limit still holds; it just costs a query). The report always reads
  PostgreSQL.
- **What counts:** only Claude tokens (`CHAT`, `CONTEXTUALIZE`). Embeddings are recorded for cost
  but are a different, much cheaper unit; counting them would let one large upload block the
  chat for the day.
- **The day is local:** it starts at midnight in `USAGE_TIME_ZONE` (`America/Sao_Paulo` by
  default), not UTC, so the budget does not reset at 21:00 for Brazilian users. PostgreSQL
  computes the day boundaries (`AT TIME ZONE`), which handles daylight saving time; the lower
  bound stays a `timestamptz`, so the `(organizationId, createdAt)` index applies.
- **Checked first:** the limit runs before retrieval, so a blocked organization does not even pay
  for the query embedding, and the 429 is a plain HTTP response (the stream has not started).
- **Soft limit by design:** the check happens before the answer, whose size is only known
  afterwards, so the last answer of the day can go over the limit (by at most `CLAUDE_MAX_TOKENS`
  per concurrent request). Reserving `CLAUDE_MAX_TOKENS` up front would make it exact, at the cost
  of refusing questions that would have fit.
- **Tests:** integration tests prove the 429 (members and admins, no model call, nothing stored,
  other organizations unaffected), the rebuild from PostgreSQL after the key is lost, that
  embeddings and yesterday's usage do not count, and the report and its access rules; unit tests
  cover the Redis fallback and the conditional increment.

### Web app

Next.js (App Router) at `apps/web`, talking to the API directly (`NEXT_PUBLIC_API_URL`, CORS with
credentials). Pages: login and sign-up, organization picker, **chat**, **documents**, **people and
teams** and **usage** (admins only).

- **Client-rendered app pages:** the access token lives in browser memory, so the pages that
  need it are Client Components; the server has nothing to render for them. TanStack Query
  caches API reads, and mutations invalidate exactly the keys they change (one `keys` module).
- **Tokens:** the access token is kept in a module variable, never in `localStorage` (an XSS
  could read storage). On load, the httpOnly refresh cookie gets a new one. A 401 triggers one
  refresh and a retry. The refresh is single-flight: the API rotates the refresh token on every
  use, so two concurrent refreshes (several 401s at once, React Strict Mode) would make the
  second one fail.
- **Streaming:** the chat reads Server-Sent Events from a `fetch` POST (`EventSource` only does
  GET and cannot send the `Authorization` header). A `TextDecoder` in streaming mode keeps
  multi-byte characters split across chunks intact. "Stop", leaving the page or closing the tab
  aborts the request, and the API then aborts the call to Claude.
- **Citations:** the final answer is split at the citation offsets returned by the API. Cited
  spans are underlined and followed by numbered markers, and a click opens the original passage
  in a side panel. For answers streamed in the page, the passage comes from the `meta` event and
  the quoted text is highlighted. For stored conversations, it is fetched from
  `GET /orgs/:orgId/documents/:documentId/chunks/:chunkId`, which applies the same access rule as
  the documents.
- **Same validation on both sides:** forms validate with the Zod schemas from `@knowgate/shared`
  before sending, and the API validates again. Upload type and size are checked in the browser
  only to give faster feedback.
- **The UI gate is UX, not security:** pages hide admin actions from members and redirect
  anonymous users, but every rule is enforced by the API (403/404). The post-login `?next=` only
  accepts relative paths, so it cannot become an open redirect.
- **Usage dashboard:** a meter for today's limit (severity shown by color and by a text label),
  a bar chart of Claude tokens per local day with a tooltip per bar, and a table with the same
  data per day and kind.

### Continuous integration

GitHub Actions runs three parallel jobs on every pull request and on `main`:

| Job           | What it proves                                                                           |
| ------------- | ---------------------------------------------------------------------------------------- |
| `check`       | Build, lint (including no secrets in `.env.example`), Prettier, typecheck, unit tests    |
| `integration` | Integration tests against real Postgres (pgvector) and Redis containers (Testcontainers) |
| `docker`      | The API, migrate and web images still build (no push), with layer cache                  |

- **Supply chain:** third-party actions are pinned to a commit SHA, since a tag can be moved to
  different code; the workflow token is read-only and the checkout does not persist it.
- **No paid APIs in CI:** tests never call Claude or Voyage, so CI needs no secrets.

### Docker images

- **Multi-stage builds** from the repository root: `pnpm fetch` caches dependencies by lockfile
  only, so changing code does not reinstall them; the runtime stage gets only what it runs.
- **API:** `pnpm deploy --prod` copies the API with its production dependencies and the built
  workspace packages, without dev tools or sources. Migrations ship in a separate `migrate`
  target, so the server image carries no migration files.
- **Web:** Next.js `standalone` output (only the traced files plus a minimal `server.js`).
  `NEXT_PUBLIC_API_URL` is a build argument because Next inlines it in the browser bundle.
- **Debian slim, not Alpine:** Prisma and Argon2 ship prebuilt native binaries for glibc; musl
  needs different binaries and is a common source of runtime errors.
- **Hardened:** non-root `node` user, healthchecks, ports bound to `127.0.0.1`, `.env` excluded
  by `.dockerignore`; secrets reach containers only as environment variables at runtime.

To be documented as the project evolves: answers with citations, the relevance threshold for "not
found" and LLM cost control (phase 3).

## Known limitations

- Uploads are parsed in the API process, which blocks the event loop for large PDFs; ingestion
  moves to a queue and a worker (S3, SQS, Lambda) in phase 6. The original file is not stored:
  citations point to the stored chunk text.
- Scanned PDFs (images without a text layer) are rejected; OCR is out of scope.
- The embedding queue lives in the API process: with several instances, two of them could
  process the same document after a restart (paying twice). Phase 6 moves it to SQS.
- Recorded embedding cost is the list price; Voyage's free tokens are not deducted.
- The "not found" threshold uses vector similarity only and has not been tuned yet (phase 5
  eval). Reranking is an optional next step.
- A conversation keeps only the last 6 messages as context; older turns are not summarized.
- If the client disconnects mid-answer, the question is stored without an answer and the partial
  usage of the aborted request is not recorded.
- The access rule exists twice (Prisma for listing, SQL for search); integration tests cover
  both, and Row Level Security (planned) would add a database-level backstop.
- Masking covers structured identifiers only: names and addresses are not detected. Masked
  values cannot be answered (by design).
- The API image (~190 MB compressed) still contains the Prisma CLI: `@prisma/client` declares it
  as a peer, and pnpm links it from the `@knowgate/db` dev dependency even in a production deploy.
- Accented Portuguese stopwords ("são", "já") are unaccented before the stopword check and are
  kept as search tokens, which adds a little noise to full-text ranking.
- Changing the `portuguese_unaccent` configuration does not recompute existing `searchVector`
  values; rows must be updated explicitly.
- Rate limit counters live in memory: with several API instances they must move to Redis.
- The daily limit is soft (see "Usage and the daily limit"), and a rebuild racing with an answer
  can undercount that one answer until the counter expires. The limit is per organization only:
  one user can spend the whole daily budget.
- Answers are rendered as plain text with line breaks: Markdown (bold, lists) is not formatted,
  because formatting would shift the citation offsets.
- Admins cannot change `dailyTokenLimit` through the API yet; it is set from
  `DAILY_TOKEN_LIMIT_DEFAULT` when the organization is created.
- Registering an existing e-mail answers 409, which reveals that the account exists (mitigated by
  the rate limit; avoiding it would require e-mail confirmation, out of scope).
- Members are added by e-mail only if they already have an account; invitation links for new
  users are a next step.
- Deleting a team removes its document shares: a document restricted to that team only becomes
  visible to admins only until it is shared again.

---

## Em português

KnowGate é um assistente de conhecimento interno: responde com base nos documentos da empresa,
cita a fonte, respeita a visibilidade por time e mascara dados pessoais antes de chamar o modelo.
Projeto de portfólio, desenvolvido em fases (veja o status no topo).
