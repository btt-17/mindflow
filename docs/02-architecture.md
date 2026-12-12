# Architecture

Next.js App Router + React/TypeScript, Supabase Auth/Postgres, React Flow + ELK, Zustand for ephemeral UI, Zod validation. Route handlers for application operations; server-only provider adapter. Use provider SDK or documented API; OpenAI first, then optional Anthropic/Gemini. No direct browser-to-provider calls. Vercel-compatible; validate runtime limits and cancellation behavior. Use Node runtime for encryption.

## Data model (migrations, UUID IDs, timestamps)
- profiles(user_id PK auth.users, locale, settings)
- projects(id, owner_id, title, graph_revision bigint, archived_at)
- nodes(id, project_id, title, summary, kind, status, verification, position_x/y, pinned, version, archived_at)
- edges(id, project_id, source_id, target_id, relation, rationale, version); unique active (project_id, source_id, target_id, relation); no self edges; composite foreign keys enforce same project for both endpoints.
- threads(id, project_id, scope_node_id nullable, title); nullable scope is project-wide chat.
- messages(id, project_id, thread_id, role, content, status, client_request_id, created_at, model); composite constraints for same-project references; idempotency uniqueness scoped appropriately.
- node_sources(node_id, message_id, project_id, excerpt, source_type) with same-project constraints.
- graph_events(id, project_id, revision, actor_type, actor_user_id, turn_id, operations jsonb, inverse jsonb, created_at), unique project/revision; append-only to ordinary clients.
- turns(id, project_id, thread_id, request_id, status, base_revision, context_manifest jsonb, error_code); unique project/request_id.
- provider_credentials(id, user_id, provider, label, ciphertext, iv, auth_tag, key_version, masked_suffix, last_test_at, test_status). Keep in private schema inaccessible to browser roles; access through narrowly scoped server-only credential repository. Metadata API returns an allowlisted projection only.
- optional node embeddings later; lexical retrieval sufficient for v1; do not require pgvector or embedding charges for core functionality.

RLS on exposed tables: authenticated owner only via project ownership; enforce USING and WITH CHECK; cross-project references forbidden at database layer. Service role must never enter client bundle; scope privileged operations explicitly and verify authenticated user. For mutations prefer security-invoker RPC with validated arguments and RLS; if using security-definer RPC, fix search_path, fully qualify names, revoke public execute and enforce auth.uid ownership. Prevent bypass of event/revision path by restricting direct graph writes and exposing controlled mutation RPC. Test actual DB policies using separate accounts.

## API contracts
GET/POST /api/projects; GET/PATCH/DELETE /api/projects/:id; GET /api/projects/:id/graph; POST /api/projects/:id/graph/operations (baseRevision, requestId, operations); POST /api/projects/:id/graph/undo and redo; GET /api/projects/:id/threads; POST /api/projects/:id/chat (threadId, scopeNodeId, content, providerCredentialId, model, requestId); POST /api/projects/:id/turns/:id/retry-graph; GET /api/projects/:id/events; GET/POST /api/settings/providers; POST /api/settings/providers/:id/test; DELETE /api/settings/providers/:id; PATCH for replacement. Server validates all IDs, ownership, model allowlist, max sizes, rate limits. Use consistent errors (400 validation, 401 unauthenticated, 403/404 unauthorized resource, 409 conflict, 429 limit, 502 provider failure).

Chat event stream: turn.started, assistant.delta, assistant.completed, graph.updated (revision, committed operations), graph.proposal, graph.failed, turn.completed/error. Persist messages and graph outcome separately; a graph failure does not discard successful chat. Reconnect fetches persisted status and graph; retry graph uses same turn, no duplicate events. Abort stream/provider call when feasible; mark interrupted state honestly. Provider billing may still apply. Persist incomplete messages as interrupted, not final evidence. Avoid promising background work after request ends. Use durable jobs only if actually implemented and deployed.

## Revised deployment architecture (normative)
The PostgreSQL schema above applies to multi-user mode. Local mode uses SQLite with equivalent logical entities, foreign keys, unique constraints and transaction guarantees; repository interfaces and domain contracts are shared, not duplicated business logic. Local owner is a fixed installation identity, never client supplied. Use a trusted loopback Node server, not static browser-only delivery. Local transaction uses an immediate write lock and compare-and-swap graph revision; PostgreSQL uses project row locks. Use mode-specific migrations, adapter parity tests and a versioned import/export format. See docs/07. Multi-user does not read local files. Vercel is optional for hosted mode only, never a SQLite host. No payment, entitlement or billing tables. Add impact review records described in docs/08.
