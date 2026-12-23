# Barkalmo Cloud POS

Multi-tenant cloud point-of-sale and business operations platform.

## Stack
- Next.js 15 / React 19
- TypeScript
- PostgreSQL with Prisma 6

## Local development
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and configure `DATABASE_URL`.
4. Run `npx prisma generate`.
5. Run `npm run dev`.

## Deployment
Build command: `npm install && npm run build`
Start command: `npm start`
Health endpoint: `/api/health`

Database migrations are in `prisma/migrations`. Apply with `npm run db:migrate` after configuring the database.

## Current implementation scope
This repository contains the initial application shell, health endpoint, Prisma client and initial organisation/branch/product/inventory/sales schema. Authentication, tenant enforcement, checkout workflows, inventory ledger, payments and operational modules remain to be implemented and verified.
