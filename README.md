# Mindflow
**Think in graphs, not in chat threads.**
An open-source AI workspace that automatically turns conversations into a living, editable knowledge graph. Bring your own API key. Own your data. No paywall.

This repository includes the application foundation and the specifications for its open-source implementation.

## Product modes
- Local: single-user, no mandatory account, SQLite on the user's machine, local server handles encrypted keys and provider requests. Works for manual editing without internet; AI requires provider connectivity.
- Multi-user: self-hosted or optional hosted instance, registration/login, PostgreSQL and Supabase Auth, per-user encrypted API credentials, isolated projects. No cloud sync in v1. Explicit export/import between modes.
- Future managed cloud is optional; billing and paid features are out of scope.

## Execute in Codex
Copy contents into repository root. Read AGENTS.md, docs/01–09, and prompts/00-master.md. Run the master prompt or stages 01–08 sequentially, not both in parallel. Verify acceptance before publication. Use .env.example only as a template. Never commit real secrets. No public release or paid API calls without maintainer approval.

## Documents
01 Product; 02 Architecture; 03 Graph Agent; 04 Auth/Security; 05 Acceptance; 06 Open-source strategy; 07 Local-first and deployment modes; 08 Context integrity/impact analysis; 09 Public launch and community. Prompts 01–08 are implementation stages. English documentation and UI default, Vietnamese translations, Japanese-ready i18n.

## License
Target MIT for original application code. The implementation must generate the standard MIT LICENSE using a maintainer-confirmed copyright holder and year; do not invent ownership or relicense dependencies. Review employer/IP obligations before publication. Third-party components retain their respective licenses.

## Run locally

Use Node.js 22.13 or later. Local storage uses [the built-in SQLite module (experimental in Node.js 22.13)](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html).

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:3000. The interactive graph contains labeled demo data. Choose a topic in the sidebar or on the canvas to inspect its summary and navigate relationships. Use English or Vietnamese from the language menu. Create a project in the sidebar and reopen it after a reload. Projects and saved graphs use SQLite without a login or an API key. Graphs are read-only at this stage. Use Provider settings to manage encrypted OpenAI keys.

`APP_MODE` defaults to `local`. The launcher binds to `127.0.0.1` and requires any explicit `APP_ORIGIN` to match `PORT`. Multi-user mode is rejected until authentication and its adapter are implemented.

Startup initializes and migrates `mindflow.sqlite` in `MINDFLOW_DATA_DIR` (default `./data`). Use a private directory owned by the server user. On Unix, the launcher creates it with mode 0700 and the database with mode 0600. On Windows, restrict access using the directory ACL.

Local API sessions are bootstrapped by a same-origin POST to `/api/local/session`. The server sets an HttpOnly cookie and returns a CSRF token for the `X-Mindflow-CSRF` header on mutations. Sessions last eight hours or until the local server restarts.

The local vault uses a private `vault-master.key` file outside SQLite for version `v1`. Back up the key separately. Set `MINDFLOW_KEYRING_JSON` to a version-to-base64 map of 32-byte keys or use `MINDFLOW_MASTER_KEY_FILE` for a mounted raw 32-byte key. `MINDFLOW_ACTIVE_KEY_VERSION` selects the key for new encryption. Keep older versions available to decrypt existing credentials.

Testing a saved OpenAI key makes a server-side request to the [OpenAI model list](https://developers.openai.com/api/reference/resources/models/methods/list). It makes no inference request and verifies access to the list only.

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. For browser checks, run `npx playwright install chromium` and `npm run test:e2e`.

Dependency setup follows the official [Next.js](https://nextjs.org/docs/app/getting-started/installation), [Tailwind CSS](https://tailwindcss.com/docs/installation/framework-guides/nextjs), [shadcn/ui](https://ui.shadcn.com/docs/installation/next), [React Flow](https://reactflow.dev/learn/concepts/building-a-flow), [ELK](https://github.com/kieler/elkjs), [Zustand](https://zustand.docs.pmnd.rs/getting-started/introduction), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/guide/), and [Playwright](https://playwright.dev/docs/intro) guides. Exact direct versions and transitive resolutions are recorded in the npm lockfile.
