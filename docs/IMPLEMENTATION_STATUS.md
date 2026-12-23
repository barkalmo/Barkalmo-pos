# Implementation Status

This document distinguishes committed code from agreed scope that is not yet implemented.

## Present in the repository

- Next.js 15 / React 19 / TypeScript application foundation.
- Barkalmo forest-green theme, typography, responsive layout and dashboard design.
- Workspace module registry and navigable module landing pages for the agreed product areas.
- Pull-request CI workflow for Prisma generation, TypeScript checking and Next.js production build.
- Prisma client setup.
- Initial Prisma schema and SQL migration for organizations, branches, products, barcodes, inventory balances, sales, sale lines and payments.
- Health endpoint.
- Pure helpers for permission matching, branch access checks and exact decimal conversion.
- Product requirements, architecture and security documentation.

## UI foundation only

The dashboard and module landing pages communicate the agreed product structure. They are not operational POS screens. The summary metrics are intentionally empty and must not be interpreted as live business data.

## Not implemented or not verified

- Authentication, sessions, password recovery and multi-factor authentication.
- Organization onboarding and tenant-safe server-side request context.
- Enforced RBAC/ABAC and PostgreSQL row-level security.
- Functional product, branch, employee, customer, supplier and warehouse management.
- Transaction-safe checkout, tax/discount validation, receipt issuance and refunds.
- Inventory ledger, receiving, stock counts and transfers.
- Purchasing and supplier invoice workflows.
- Loyalty points, promotions and redemption.
- M-Pesa Daraja, card processor and bank integrations.
- Shared-data online storefront and fulfillment.
- Finance, accounting, HR and payroll workflows.
- Tauri desktop client, Flutter mobile client and offline synchronization.
- Device management, audit log pipeline and background jobs.
- Automated unit, integration, tenant-isolation and end-to-end tests.
- Database migrations applied to the connected Render database.
- Production secrets, backups, monitoring and recovery validation.
- Browser-based visual verification of the latest feature branch.

## Deployment notes

The existing Render service was created from the GitHub `main` branch. A previous build of the dashboard foundation succeeded and Render reported that deployment as live. New feature-branch changes are not deployed by that service while it remains configured to track `main`.

The existing free PostgreSQL instance is a temporary staging resource and expires on 20 January 2027. It is in Oregon while the web service is in Frankfurt. It must not be treated as a production database.

## Release policy

All new implementation is committed to feature branches and proposed through pull requests. No changes are merged to `main` without explicit user acceptance. A successful Git commit or pull request is not a substitute for a passing build, tests or a verified deployment.
