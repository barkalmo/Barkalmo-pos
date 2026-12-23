# Barkalmo Cloud POS

Barkalmo is a multi-tenant, white-label POS and business operations platform designed for web, desktop and mobile use.

## Repository contents

- `app/` — Next.js App Router application, dashboard, authentication and workspace module routes.
- `lib/` — Prisma client, authentication, workspace context and reusable domain helpers.
- `prisma/` — PostgreSQL Prisma schema and versioned migrations.
- `docs/` — product requirements, architecture, security/tenant requirements and implementation status.

## Technology foundation

- Next.js 16, React 19 and TypeScript
- PostgreSQL and Prisma 7
- Responsive Barkalmo design system
- Render web-service deployment

## Local development

1. Install Node.js 20.19 or newer.
2. Run `npm install`.
3. Set `DATABASE_URL` to a PostgreSQL development database in your local environment.
4. Run `npx prisma generate`.
5. Run `npm run dev`.

Type-check with `npm run typecheck`. Lint with `npm run lint`. Build with `npm run build`.

## Database and runtime checks

Migrations are in `prisma/migrations`. Apply them manually in a reviewed environment with `npm run db:migrate`.

The production start lifecycle also runs `prisma migrate deploy` through npm's `prestart` hook before `next start`. This makes the Render web-service startup apply any pending, committed migrations and fail the startup if a migration fails, rather than silently serving against an outdated schema. Keep `DATABASE_URL` configured on the service and review every migration before merging it. Do not run application instances from multiple unrelated releases against incompatible schemas.

- `/api/health` is a process liveness check. It does not prove database availability.
- `/api/ready` checks that `DATABASE_URL` is configured and PostgreSQL responds to a simple query. It returns HTTP 503 when the database is missing or unavailable.

## Delivery workflow

- Work on feature branches.
- Open pull requests into `main`.
- Do not merge without explicit approval.
- CI checks dependency vulnerabilities, Prisma generation, lint, type-check and production build.
- A passing CI build or successful Render deploy does not prove database connectivity or end-to-end workflow readiness.

## Scope and status

The product direction includes organization and branch administration, POS checkout, products and barcodes, inventory, purchasing, sales and returns, customers and loyalty, promotions, online ordering, employees and permissions, finance, reports, HR/payroll, accounting, device management, security and platform administration.

The repository contains an application foundation and selected authentication, employee, inventory and organization-onboarding workflows. Many listed workflows and integrations remain pending. See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for the verified implementation boundary.

## Security

Authentication, tenant enforcement, role enforcement, payment integrations, offline synchronization and production security controls must be implemented and verified before live business use. Never commit secrets or payment credentials. See [docs/SECURITY_AND_TENANCY.md](docs/SECURITY_AND_TENANCY.md).

## Business onboarding

Businesses can request a Barkalmo Cloud POS workspace at `/get-started`. Applications are reviewed by a separately privileged platform administrator before the organization and first branch are provisioned. This is an application and provisioning foundation, not a self-service paid subscription flow. Billing, automated email, applicant status notifications and public-launch abuse controls remain pending.
