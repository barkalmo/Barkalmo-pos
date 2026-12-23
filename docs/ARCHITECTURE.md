# Barkalmo Cloud POS — Architecture

## Current repository architecture

- Web application: Next.js App Router, React and TypeScript.
- Data layer: PostgreSQL through Prisma.
- UI: shared responsive Barkalmo theme and workspace module registry.
- Domain layer: permission helpers, permission catalogue, exact decimal arithmetic and an inventory movement service.
- Deployment target: Render web service connected to GitHub.

## Organization identity and access foundations

The database includes users, organization memberships with start and expiry dates, organization-scoped roles, a permission catalogue, role-permission assignments and branch assignments. These records provide the data foundation for configurable employee duties and branch-level access.

These tables are not an authentication system. A verified server-side session must establish actor identity before any domain service is called. The inventory movement service loads active membership, current role grants and branch assignments from the database rather than trusting permissions supplied by the browser.

## Data ownership and tenant boundaries

Every business record must be associated with an organization directly or through a parent record. Server-side data access must derive organization identity from a verified session, not trust an organization ID supplied by a browser request. Branch-scoped actions must verify the user's active branch assignment.

The inventory movement service independently verifies that the selected branch and product belong to the requested organization. Comprehensive PostgreSQL row-level security and composite tenant constraints remain pending.

## Inventory movement transaction

The first manual inventory movement service supports opening stock, receipts, inbound/outbound adjustments and count variances. It:
- Verifies active organization membership and user status.
- Loads role permissions from current database assignments.
- Verifies branch assignment and active branch/product ownership.
- Requires an idempotency key.
- Prevents negative branch stock.
- Writes an inventory movement, updates the branch balance and creates an audit event in a serializable database transaction.

The service is a server-side domain function and is not exposed through a public route until authentication and session handling are implemented. Transfer orchestration and sale-linked stock movements are separate workflows still to be implemented.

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

The current codebase implements the Next.js/Prisma application foundation, dashboard, module landing pages, initial access-control data model, permission catalogue and manual inventory movement domain service. The wider architecture above guides incremental implementation and is not a claim that all described services and clients exist.
