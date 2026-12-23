# Barkalmo Cloud POS

Barkalmo is a multi-tenant, white-label POS and business operations platform designed for web, desktop and mobile use.

## Repository contents

- `app/` — Next.js App Router application, dashboard and workspace module routes.
- `lib/` — Prisma client, workspace registry and reusable domain helpers.
- `prisma/` — PostgreSQL Prisma schema and versioned migrations.
- `docs/` — product requirements, architecture, security/tenant requirements and implementation status.

## Technology foundation

- Next.js 15, React 19 and TypeScript
- PostgreSQL and Prisma 6
- Responsive Barkalmo design system
- Render web-service deployment configuration (managed in Render)

## Local development

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set a PostgreSQL `DATABASE_URL`.
4. Run `npx prisma generate`.
5. Run `npm run dev`.

Type-check with `npm run typecheck`. Build with `npm run build`.

## Database

Migrations are in `prisma/migrations`. Apply them with `npm run db:migrate` only after reviewing the target database and confirming the environment. Never point a development migration at production by accident.

## Delivery workflow

- Work on feature branches.
- Open pull requests into `main`.
- Do not merge without explicit approval.
- CI checks install dependencies, generate the Prisma client, type-check and build.
- A GitHub commit or open pull request does not mean the application is deployed.

## Scope and status

The product direction includes organization and branch administration, POS checkout, products and barcodes, inventory, purchasing, sales and returns, customers and loyalty, promotions, online ordering, employees and permissions, finance, reports, HR/payroll, accounting, device management, security and platform administration.

The repository contains the application/design foundation, module registry and module landing pages, initial core database schema, and domain helpers. Many listed workflows and integrations remain pending implementation. The exact status is maintained in [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## Important security note

Authentication, tenant enforcement, role enforcement, payment integrations, offline synchronization and production security controls must be implemented and verified before live business use. Never commit secrets or payment credentials. See [docs/SECURITY_AND_TENANCY.md](docs/SECURITY_AND_TENANCY.md).


## Business onboarding

Businesses can request a Barkalmo Cloud POS workspace at `/get-started`. Applications are reviewed by a separately privileged platform administrator before the organisation and first branch are provisioned. Approval links an existing account or issues a one-time owner invitation. This is an application and provisioning foundation, not yet a self-service paid subscription flow; billing, automated email, applicant status notifications and public-launch abuse controls remain pending.

Organisation onboarding foundation: public applications are reviewed by a privileged Barkalmo platform operator before tenant provisioning. Billing and automatic email remain separate pending capabilities.
