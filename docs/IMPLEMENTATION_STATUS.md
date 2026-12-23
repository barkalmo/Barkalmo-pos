# Implementation Status

This document distinguishes committed code from agreed scope that is not yet implemented.

## Present in the repository

- Next.js 15 / React 19 / TypeScript application foundation.
- Barkalmo responsive theme, dashboard and workspace module landing pages.
- Pull-request CI for Prisma generation, TypeScript checking and production build.
- Prisma models and migrations for organizations, branches, users, memberships, roles, permissions, role assignments, branch assignments, products, product codes, stock balances, stock movements, audit events, sales, sale lines and payments.
- Permission catalogue and reusable permission/branch-scope helpers.
- Server-side manual inventory movement service with live membership, role permission and branch-assignment checks, idempotency, negative-stock protection, serializable transaction, balance update and audit event.
- Product requirements, architecture and security documentation.

## UI foundation only

The dashboard and module landing pages communicate the agreed product structure. They are not operational POS screens. Summary metrics are intentionally empty and are not live business data.

## Not implemented or not verified

- Authentication, sessions, password recovery and multi-factor authentication. User and membership records exist, but no sign-in system is wired.
- Organization onboarding and tenant-safe server-side session context.
- Full PostgreSQL row-level security and comprehensive cross-tenant constraints.
- Operational product, branch, employee, customer, supplier and warehouse management screens and APIs.
- Full inventory operations UI, receiving workflow, stock counts and multi-branch transfer orchestration. The first manual movement service is implemented but requires integration testing.
- Transaction-safe checkout, tax/discount validation, receipt issuance, voids and refunds.
- Purchasing and supplier invoice workflows.
- Loyalty points, promotions and redemption.
- M-Pesa Daraja, card processor and bank integrations.
- Shared-data online storefront and fulfillment.
- Finance, accounting, HR and payroll workflows.
- Tauri desktop client, Flutter mobile client and offline synchronization.
- Device management, full audit review UI and background jobs.
- Automated unit, integration, tenant-isolation, concurrency and end-to-end tests.
- Database migrations applied to the connected Render database.
- Production secrets, backups, monitoring and recovery validation.
- Browser-based visual verification of the latest feature branch.

## Deployment notes

The existing Render service tracks GitHub `main`. Feature branch changes are not deployed by that service. The free PostgreSQL instance is a temporary staging resource, expires on 20 January 2027 and is in Oregon while the web service is in Frankfurt. It must not be treated as a production database.

## Release policy

All implementation is committed to feature branches and proposed through pull requests. No changes are merged to `main` without explicit user acceptance. A passing CI build is not a substitute for security review, integration tests or verified deployment.
