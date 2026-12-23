# Barkalmo Cloud POS — Architecture

## Current repository architecture

- **Web application:** Next.js App Router, React and TypeScript.
- **Data layer:** PostgreSQL accessed through Prisma.
- **UI:** shared responsive Barkalmo theme and workspace module registry.
- **Domain helpers:** pure TypeScript helpers for permission matching, branch scope and exact decimal arithmetic.
- **Deployment target:** Render web service connected to GitHub.

The current application is a modular Next.js foundation. The repository does not yet contain the complete API, authentication, offline clients or all domain services.

## Logical system boundaries

1. **Platform control plane** — platform operators, tenant lifecycle, service health and platform configuration.
2. **Organization control plane** — organization profile, white-label identity, branches, warehouses, employees, roles and settings.
3. **Back office** — products, purchasing, inventory, customers, promotions, finance, HR, reports and online-store administration.
4. **Front office** — cashier checkout, till operations, receipt handling and authorized returns.
5. **Commerce channel** — organization storefront, online cart, payment and order fulfillment.
6. **Device and sync layer** — desktop/mobile device registration, local operation queue and synchronization.

## Data ownership and tenant boundaries

Every business record must be associated with an organization directly or through a parent record. Server-side data access must derive the organization identity from a verified session, not trust an organization ID supplied by a browser request. Branch-scoped actions must additionally verify the user's branch assignment.

PostgreSQL row-level security is a planned defense-in-depth control. Application-level tenant predicates and database policies must be designed together; RLS is not considered active merely because it appears in an architecture document.

## Transaction boundaries

A completed sale must be processed in one database transaction covering:
- Sale header and line items.
- Validated prices, tax and discounts.
- Payment records or a pending payment intent.
- Inventory movement and balance update.
- Receipt identity and idempotency record.
- Audit event.

External payment confirmation is asynchronous. Provider callbacks must be signature-verified, replay-resistant and idempotent before marking a payment settled.

## Offline synchronization

The target offline model uses a durable local database on the POS device, unique operation IDs, server acknowledgements, retry policy and explicit conflict handling. Financial and inventory events must be append-only or otherwise auditable. A client must never silently overwrite a newer server-side balance.

## Target client delivery

- Web: Next.js responsive application.
- Desktop POS: Tauri shell around the approved front-office experience.
- Mobile: Flutter client using versioned APIs.
- Server: TypeScript services and PostgreSQL; service boundaries can be extracted as load and integration complexity require.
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

The current codebase implements only the initial Next.js application and Prisma foundation. The target boundaries above guide incremental implementation; they are not claims that the described services or clients already exist.
