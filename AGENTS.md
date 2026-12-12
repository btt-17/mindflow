# Mindflow repository instructions
Read README.md, all docs and prompts before implementation. The open-source product and deployment rules in docs/06-open-source.md and docs/07-local-first.md supersede any older cloud-only wording. Implement actual working software, not a mockup. Preserve unrelated user work. Core is MIT-licensed, free, with no commercial feature gates, Stripe, license checks or subscription code. No mandatory hosted account for local mode. Hosted/self-hosted multi-user mode requires authentication and isolated data. Use Next.js App Router, strict TypeScript, React Flow, ELK, Tailwind/shadcn, Zod, Zustand, Vitest and Playwright. Use SQLite for local single-user persistence; PostgreSQL/Supabase Auth for multi-user deployment. Shared domain operations, distinct storage adapters; never silently sync between modes. Verify compatible dependencies against official docs and lock versions. Never log or expose provider credentials; server-side provider calls only. Never execute arbitrary model output. Typed validated graph mutations with transactions, revision checks, idempotency and audit events. Distinguish user decisions, model suggestions and verified evidence. No paid API calls, public repo creation or deployment without explicit approval. Test each stage; report actual commands, failures, skips, and changed files. Do not claim unrun tests or invent credentials. Prefer reproducible Docker setup, accessible original UI, English-first documentation and English/Vietnamese UI with Japanese localization-ready structure. No telemetry by default. Keep dependencies license-compatible and document third-party notices. Do not add copyright holder identity without maintainer input.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
