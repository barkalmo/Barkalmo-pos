# Implementation Status

This document distinguishes committed code from agreed scope that is not yet implemented.

## Present in the repository

- Next.js 15 / React 19 / TypeScript application foundation and responsive Barkalmo dashboard.
- Pull-request CI for Prisma generation, TypeScript checking and production build.
- Prisma models/migrations for organizations, branches, users, memberships, roles, permissions, products, product codes, inventory, sales, payments, audit events, sessions, login attempts and employee invitations.
- Server-side manual inventory movement service with membership, role permission and branch checks, idempotency, negative-stock protection, serializable transaction, balance update and audit event.
- Scrypt password hashing and verification.
- Opaque database-backed sessions with hashed tokens, 12-hour expiry, revocation and HTTP-only same-site cookies.
- Database-backed failed-login throttling and session create/inspect/revoke endpoints.
- Server-side organization and branch context resolver.
- Authenticated branch-scoped inventory movement endpoint.
- Branch-scoped employee roster API and role assignment/removal APIs, with organization/branch checks and audit events.
- Permission-gated employee invitation creation and revocation APIs. Invitation tokens are random, stored only as hashes and expire after 48 hours.
- One-time invitation acceptance endpoint: validates the invitation and invited email, creates the account, branch membership and assigned roles transactionally, and starts a session.
- Employee invitation acceptance page with password setup.
- Product requirements, architecture, security, authentication and inventory documentation.

## Important operating boundary

There is no configured email delivery provider. The invitation-creation endpoint returns a one-time invitation URL to an authorized caller for secure manual delivery. The URL is a bearer credential: treat it as confidential and send it only to the intended employee. Email verification is not implemented; accepting an invitation proves possession of the invitation link, not ownership of the email mailbox. The invitation acceptance flow does not set the user's emailVerified field.

## UI foundation only

The dashboard and module landing pages communicate the agreed product structure. They are not operational POS screens. Summary metrics are intentionally empty and are not live business data. Employee invitation creation currently has an API, but no administrator invitation-management screen.

## Not implemented or not verified

- Email delivery, email verification and account recovery.
- Employee invitation-management and role/permission administration UI.
- Existing-user invitation/membership linking; invitations currently reject email addresses with an existing user account.
- MFA, session/device management UI and privileged-account controls.
- Default role/permission seeding, including ensuring a deployed organization has the required employees.invite grant.
- PostgreSQL row-level security and comprehensive cross-tenant composite constraints.
- Automated authentication, authorization, invitation, tenant-isolation, concurrency and end-to-end tests.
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

The existing Render service tracks GitHub main. The consolidated foundation merge deployed successfully. The authentication/session branch is not merged or deployed. The free PostgreSQL instance is temporary staging infrastructure, expires on 20 January 2027 and is in Oregon while the web service is in Frankfurt. It must not be treated as a production database. Render does not currently run Prisma migrations as part of the service build.

## Release policy

Continue implementation on feature branches and use pull requests. Do not merge or deploy additional work without explicit user approval. A passing CI build is not a substitute for security review, integration tests or verified database migration.
