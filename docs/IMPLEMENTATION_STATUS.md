# Implementation Status

This document distinguishes committed code from agreed scope that is not yet implemented.

## Present in the repository

- Next.js 15 / React 19 / TypeScript application foundation.
- Barkalmo responsive theme, dashboard and workspace module landing pages.
- Pull-request CI for Prisma generation, TypeScript checking and production build.
- Prisma models and migrations for organizations, branches, users, memberships, roles, permissions, role assignments, branch assignments, products, product codes, inventory balances/movements, audit events, sales, sale lines and payments.
- Server-side manual inventory movement service with current membership, role permission and branch checks, idempotency, negative-stock protection, serializable transaction, balance update and audit event.
- Scrypt password hashing and verification.
- Opaque database-backed sessions with hashed tokens, 12-hour expiry, revocation and HTTP-only same-site cookies.
- Database-backed failed-login throttling.
- Session create/inspect/revoke HTTP endpoints.
- Server-side organization and branch context resolver.
- Authenticated branch-scoped inventory movement HTTP endpoint.
- Branch-scoped employee roster API requiring `employees.read`.
- Employee role assignment/removal APIs requiring `employees.roles.assign`, validating organization and branch scope and recording audit events.
- Product requirements, architecture, security, authentication and inventory documentation.

## UI foundation only

The dashboard and module landing pages communicate the agreed product structure. They are not operational POS screens. Summary metrics are intentionally empty and are not live business data.

## Not implemented or not verified

- Employee invitation, initial password provisioning, password recovery, email verification and MFA.
- Employee management UI and session/device management UI.
- Permission/role administration UI and default role/permission seeding.
- PostgreSQL row-level security and comprehensive cross-tenant composite constraints.
- Automated authentication, authorization, tenant-isolation, concurrency and end-to-end tests.
- Full product, branch, employee, customer, supplier and warehouse management screens and APIs.
- Full inventory operations UI, receiving workflow, stock counts and multi-branch transfer orchestration.
- Transaction-safe checkout, tax/discount validation, receipt issuance, voids and refunds.
- Purchasing and supplier invoice workflows.
- Loyalty points, promotions and redemption.
- M-Pesa Daraja, card processor and bank integrations.
- Shared-data online storefront and fulfillment.
- Finance, accounting, HR and payroll workflows.
- Tauri desktop client, Flutter mobile client and offline synchronization.
- Device management, full audit review UI and background jobs.
- Database migrations applied to the connected Render database.
- Production secrets, backups, monitoring, edge rate limiting and recovery validation.
- Browser-based visual verification of the latest feature branch.

## Deployment notes

The existing Render service tracks GitHub `main`. The consolidated foundation merge deployed successfully. The authentication/session branch is not merged or deployed. The free PostgreSQL instance is temporary staging infrastructure, expires on 20 January 2027 and is in Oregon while the web service is in Frankfurt. It must not be treated as a production database. Render does not currently run Prisma migrations as part of the service build.

## Release policy

Continue implementation on feature branches and use pull requests. Do not merge or deploy additional work without explicit user approval. A passing CI build is not a substitute for security review, integration tests or verified database migration.
