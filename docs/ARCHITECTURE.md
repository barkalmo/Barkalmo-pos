# Barkalmo Cloud POS — Architecture

## Current repository architecture

- Web application: Next.js App Router, React and TypeScript.
- Data layer: PostgreSQL through Prisma.
- UI: shared responsive Barkalmo theme and workspace module registry.
- Domain layer: permission helpers, permission catalogue, exact decimal arithmetic and an inventory movement service.
- Authentication layer: scrypt password verification, opaque server-side sessions, session cookies and database-backed login throttling.
- Deployment target: Render web service connected to GitHub.

## Authentication and session lifecycle

The application stores password hashes using scrypt with random salts. Login performs a dummy scrypt derivation when an account is absent or has no password hash, returns generic credential errors and records failures using an atomic PostgreSQL upsert.

On successful login, the server creates a cryptographically random opaque token, stores only its SHA-256 hash and sets the raw token in an HTTP-only, same-site cookie. Sessions expire after 12 hours and can be revoked server-side. Session inspection reads the cookie and confirms the session, expiry and active user status.

Account invitation, password setup, recovery, MFA and session management UI are not yet implemented. No public account-registration route exists.

## Organization identity and access foundations

The database includes users, organization memberships with start and expiry dates, organization-scoped roles, a permission catalogue, role-permission assignments and branch assignments. These records provide the data foundation for configurable employee duties and branch-level access.

The organization/branch context resolver derives the actor from the verified session, loads the active organization membership, checks membership dates, verifies the branch belongs to the organization and checks the employee's branch assignment. Browser-supplied actor or organization IDs are not used as identity claims.

## Data ownership and tenant boundaries

Every business record must be associated with an organization directly or through a parent record. Server-side data access must derive organization identity from a verified session, not trust an organization ID supplied by a browser request. Branch-scoped actions must verify the user's active branch assignment.

The inventory movement service independently verifies that the selected branch and product belong to the requested organization. Comprehensive PostgreSQL row-level security and composite tenant constraints remain pending.

## Inventory movement transaction

The manual inventory movement service supports opening stock, receipts, inbound/outbound adjustments and count variances. It:
- Verifies active organization membership and user status.
- Loads role permissions from current database assignments.
- Verifies branch assignment and active branch/product ownership.
- Requires an idempotency key.
- Prevents negative branch stock.
- Writes an inventory movement, updates the branch balance and records an audit event in a serializable database transaction.

The authenticated inventory movement route derives the actor from the session and resolves the organization and branch from server-side database records. Transfer orchestration and sale-linked stock movements remain separate workflows.

## Transaction boundaries

A completed sale must be processed in one database transaction covering the sale header and lines, validated prices and taxes, payments or payment intent, inventory movement and balance update, receipt identity, idempotency record and audit event.

External payment confirmation is asynchronous. Provider callbacks must be signature-verified, replay-resistant and idempotent before marking a payment settled.

## Offline synchronization

The target offline model uses a durable local database on the POS device, unique operation IDs, server acknowledgements, retry policy and explicit conflict handling. Financial and inventory events must be append-only or otherwise auditable. A client must never silently overwrite a newer server-side balance.

## Target client delivery

- Web: Next.js responsive application.
- Desktop POS: Tauri shell around the approved front-office experience.
- Mobile: Flutter client using versioned APIs.
- Server: TypeScript services and PostgreSQL.
- Realtime: WebSockets or server-sent events for stock, order and till updates where appropriate.

## Integrations

M-Pesa Daraja, card processors, email/SMS, accounting exports and online fulfillment providers are integration adapters. Secrets remain in managed secret storage, never source control. Each adapter needs sandbox/production separation, webhook validation, idempotency and reconciliation.

## Operational requirements

- CI build and type checks on pull requests.
- Database migration review and rollback planning.
- Structured logs with sensitive data redacted.
- Health and readiness endpoints.
- Monitoring, alerting and backup/restore exercises.
- Separate development, staging and production environments.

## Architecture status

The current codebase implements the Next.js/Prisma application foundation, dashboard, module landing pages, access-control data model, manual inventory movement domain service, authentication/session primitives and the first authenticated inventory endpoint. The wider architecture above guides incremental implementation and is not a claim that all described services and clients exist.


## Organisation acquisition and tenant provisioning

Business organisations enter Barkalmo Cloud POS through the public `/get-started` application flow. Applications are stored as pending records and cannot create an active tenant directly. An authenticated account with a non-revoked `PlatformAdminGrant` must review the application. Approval provisions the organisation, its first branch, an initial owner role and a minimum permission set in one serializable database transaction. The applicant is linked to an existing user account when one already exists; otherwise a hashed, single-use, 48-hour employee invitation is issued for the initial owner. Platform-admin grants are deliberately separate from organisation roles and must be bootstrapped through a controlled operator process. Subscription billing, automatic email, bot protection, applicant status lookup and broad tenant RLS remain separate pending work.
