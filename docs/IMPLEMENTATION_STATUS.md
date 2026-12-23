# Implementation Status

This document distinguishes committed code from agreed scope that is not yet implemented.

## Present in the repository

- Next.js 16 / React 19 / TypeScript application foundation and responsive Barkalmo dashboard.
- Pull-request CI for Prisma generation, TypeScript checking and production build.
- Prisma models/migrations for organizations, branches, users, memberships, roles, permissions, products, product codes, inventory, sales, payments, audit events, sessions, login attempts and employee invitations.
- Server-side manual inventory movement service with membership, role permission and branch checks, idempotency, negative-stock protection, serializable transaction, balance update and audit event.
- Scrypt password hashing and verification.
- Opaque database-backed sessions with hashed tokens, 12-hour expiry, revocation and HTTP-only same-site cookies.
- Database-backed failed-login throttling and session create/inspect/revoke endpoints.
- Server-side organization and branch context resolver.
- Authenticated branch-scoped inventory movement endpoint.
- Branch-scoped employee roster API and role assignment/removal APIs, with organization/branch checks and audit events.
- Permission-gated employee invitation creation, listing and revocation APIs. Invitation tokens are random, stored only as hashes and expire after 48 hours.
- Branch employee administration UI for roster viewing, invitation creation/listing/revocation, initial role selection and employee role assignment/removal. The UI uses the authenticated branch APIs; it does not edit the role catalogue or employee status.
- One-time invitation acceptance endpoint: validates the invitation and invited email, creates the account, branch membership and assigned roles transactionally, and starts a session.
- Employee invitation acceptance page with password setup.
- Product requirements, architecture, security, authentication and inventory documentation.

## Important operating boundary

There is no configured email delivery provider. The invitation-creation endpoint returns a one-time invitation URL to an authorized caller for secure manual delivery. The URL is a bearer credential: treat it as confidential and send it only to the intended employee. Email verification is not implemented; accepting an invitation proves possession of the invitation link, not ownership of the email mailbox. The invitation acceptance flow does not set the user's emailVerified field.

## Organisation acquisition foundation

- Public business application page at `/get-started` with organisation, business type, contact, country and first-branch details.
- Public application submission API with validation and duplicate pending-request guard.
- Platform-admin grant model and server-side platform-admin gate. Grants are intentionally not self-service; the first trusted platform administrator must be provisioned through a controlled operator process after migration.
- Restricted platform application queue with pending/approved/rejected filters and same-origin review action.
- Approval transaction provisions an organisation, its first branch, an initial owner role and minimum employee/inventory permissions. It links an existing account when the applicant email already exists, or creates a one-time 48-hour owner invitation for a new account.
- Organisation provisioning and owner-access events are written to the organisation audit trail.

## UI foundation only

The dashboard and module landing pages communicate the agreed product structure. They are not operational POS screens. Summary metrics are intentionally empty and are not live business data. Employee administration now has a working branch-scoped UI for roster, invitation and role assignment workflows, subject to the documented permission seeding and database migration requirements.

## Not implemented or not verified

- Email delivery, email verification and account recovery.\n- Application spam controls beyond duplicate pending-email checks; edge/WAF rate limiting and bot protection are still required before public launch.\n- Applicant-facing application status lookup and automated application email notifications.\n- Subscription plans, billing, invoices, payment collection, trials, renewals and suspension lifecycle.\n- Platform-admin grant bootstrap automation, support access workflows and multi-admin governance.
- Role and permission catalogue administration UI; the current employee screen assigns existing roles but does not create roles or edit permission grants.
- Employee status changes, department/duty management, casual-worker expiry controls and branch reassignment UI.
- Existing-user invitation/membership linking; invitations currently reject email addresses with an existing user account.
- MFA, session/device management UI and privileged-account controls.
- General-purpose default role/permission catalogue and organisation role-management UI. The organisation-approval transaction seeds only the initial owner permissions needed for the current onboarding foundation.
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
