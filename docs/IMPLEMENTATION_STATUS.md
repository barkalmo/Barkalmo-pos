# Implementation Status

This document separates code that exists from workflows that are not yet implemented or verified.

## Implemented in the repository

- Next.js 16 / React 19 / TypeScript application foundation and responsive Barkalmo dashboard.
- Pull-request CI for dependency audit, Prisma generation, lint, TypeScript checking and production build.
- Prisma models and versioned migrations for organizations, branches, users, memberships, roles, permissions, products, product codes, inventory, sales, payments, audit events, sessions, login attempts and employee invitations.
- Server-side inventory movement service with membership, role permission and branch checks, idempotency, negative-stock protection, serializable transaction, balance update and audit event.
- Scrypt password hashing and verification.
- Opaque database-backed sessions with hashed tokens, 12-hour expiry, revocation and HTTP-only same-site cookies.
- Database-backed failed-login throttling and session create/inspect/revoke endpoints.
- Server-side organization and branch context resolver.
- Authenticated branch-scoped inventory movement endpoint.
- Branch-scoped employee roster, role assignment/removal, invitation creation/listing/revocation APIs and employee administration UI.
- One-time invitation acceptance endpoint and password setup page.
- Public organization application page and submission API, plus restricted platform-admin review and provisioning foundation.
- `/api/health` process liveness endpoint.
- `/api/ready` dependency readiness endpoint. It reports `not_configured` when `DATABASE_URL` is absent, checks PostgreSQL with a simple query when configured, and returns HTTP 503 when the database is not ready.

## Important operating boundaries

- The current Render web service is deployed, but database-backed workflows are not usable until a persistent PostgreSQL database is configured, reachable, and migrated.
- The currently linked Render PostgreSQL instance is a temporary free staging database in Oregon and expires on 20 January 2027. The web service is in Frankfurt. It is not production infrastructure.
- The Render service currently has no `DATABASE_URL` configured. No migration has been applied to the Render database.
- The liveness endpoint does not prove database availability. Use `/api/ready` to check the database dependency.
- There is no configured email delivery provider. Invitation creation returns a one-time invitation URL to an authorized caller for secure manual delivery. The URL is a bearer credential. Email verification is not implemented.
- Platform-admin grants are not self-service; the first trusted administrator must be provisioned through a controlled operator process after migrations.

## UI foundation only

The dashboard and module landing pages communicate the product structure. They are not operational POS screens. Summary metrics are placeholders, not live business data. Employee administration has a working branch-scoped UI for roster, invitation and role assignment, subject to database setup and permission seeding.

## Not implemented or not verified

- Live database connection, complete migration-chain execution and migration rollback/recovery validation.
- PostgreSQL row-level security and comprehensive tenant-scoped composite foreign keys. The open tenant-integrity PR adds trigger-based guards, but its SQL has not been run against PostgreSQL.
- Automated authentication, authorization, invitation, tenant-isolation, concurrency and browser end-to-end tests.
- Email delivery, email verification, account recovery, existing-user invitation/membership linking and applicant status notifications.
- Application abuse controls, edge/WAF rate limiting and bot protection.
- Subscription plans, billing, invoices, payment collection, trials, renewals and suspension lifecycle.
- Platform-admin bootstrap automation, support access workflows and multi-admin governance.
- Role and permission catalogue administration, employee status changes, department/duty management, casual-worker expiry and branch reassignment.
- Full product, branch, customer, supplier and warehouse management screens and APIs.
- Full inventory operations UI, receiving, stock counts and multi-branch transfer orchestration.
- Transaction-safe checkout, tax/discount validation, receipt issuance, voids and refunds.
- Purchasing and supplier invoice workflows.
- Loyalty points, promotions and redemption.
- M-Pesa Daraja, card processor and bank integrations.
- Shared-data online storefront and fulfilment.
- Finance, accounting, HR and payroll workflows.
- Tauri desktop client, Flutter mobile client and offline synchronization.
- Device management, audit review UI and background jobs.
- Production secrets management, backups, monitoring, alerting and recovery validation.
- Browser-based visual verification of authenticated workflows.

## Release and infrastructure status

- The Render web service tracks GitHub `main` and the last reported deployment completed successfully.
- The current Render service URL is `https://barkalmo-cloud-pos.onrender.com`.
- The current PostgreSQL instance is temporary free staging infrastructure, region-mismatched with the web service and expiring on 20 January 2027.
- Render database allowlisting, a persistent region-aligned database, the private database connection setting, and migration execution require an authorized workspace administrator.
- The Render build does not run Prisma migrations automatically. Migrations must be reviewed and run as a controlled release step after the database is ready.

## Delivery workflow

Continue implementation on feature branches and use pull requests. Do not merge or deploy feature work without explicit approval. Passing CI is not a substitute for database integration tests, security review or verified migration execution.
