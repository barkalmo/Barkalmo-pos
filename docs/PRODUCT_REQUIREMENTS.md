# Barkalmo Cloud POS — Product Requirements

## Product direction

Barkalmo is a multi-tenant, white-label business platform centered on point of sale and retail operations. Each organization controls its own business identity, branches, staff, duties, permissions, catalogue, stock, customers, promotions and online sales channel.

The target experience is hybrid: web access, desktop POS access and mobile access, with offline-capable front-office workflows and controlled synchronization when connectivity returns.

## Organization and access model

- Platform administration is separate from organization administration.
- Each organization owns its branches, warehouses, employees, catalogue, customers, promotions and sales data.
- Organization administrators manage employee credentials, departments, duties and permission assignments.
- Access can be restricted to selected branches and duties.
- Casual and temporary workers must be assignable limited, time-bounded access.
- White-label settings belong to the organization and must not allow one tenant to alter another tenant's branding or data.

## Product and pricing

The product catalogue must support:
- Organization-specific item codes and SKUs.
- Multiple barcodes and PLUs per product where required.
- Product names, descriptions, categories and variants.
- Fixed units and fractional quantities.
- Variable-weight products and unit-based selling.
- Configurable price lists, tax treatment and promotion eligibility.
- Product status and controlled catalogue updates.

## Point of sale

The cashier workflow is expected to support:
1. Select an authorized branch and till.
2. Find products by name, item code, SKU, barcode or PLU.
3. Add items to a cart and edit quantity or unit where permitted.
4. Apply only eligible discounts and promotions.
5. Apply loyalty earning or redemption under organization rules.
6. Accept configured payment methods, including cash, card, bank transfer and mobile money.
7. Complete the sale, issue a receipt and update stock through a consistent transaction.
8. Support approved voids, returns and refunds with an audit record.

## Inventory and purchasing

- Stock is tracked by branch and warehouse.
- Receiving, adjustments, counts, transfers and returns must create traceable stock movements.
- Purchase orders progress through approval, dispatch, receiving and invoice review.
- Stock availability for online ordering must respect the same organization stock rules as physical POS.

## Customers, loyalty and promotions

- Customer records are shared across authorized channels within an organization.
- Loyalty earning, redemption, expiry and adjustment rules are configured by authorized organization staff.
- Promotions support schedules, target products/categories, eligibility and redemption limits.
- Discounts and loyalty redemptions must be validated server-side at checkout.

## Online store

The online store is branded by the organization and uses shared organization catalogue, pricing, promotion, customer and inventory rules. Online orders require a fulfillment lifecycle for pickup or delivery and must not bypass stock reservation and payment reconciliation.

## Employees and management

- Employee records include department, job duties and branch assignment.
- Roles and permissions are configurable by authorized administrators.
- HR and payroll data require stricter permissions than ordinary POS access.
- Finance, accounting and reporting are scoped to authorized organizations and branches.

## Payments and integrations

- Payment methods include cash, card, bank transfer, credit where enabled, and mobile money.
- M-Pesa Daraja is a planned payment integration. Credentials must be stored as encrypted secrets and never committed to Git.
- Payment callbacks must be authenticated, idempotent and reconciled against local payment records.
- External accounting and notification integrations are configuration-driven.

## Offline and device direction

- Front-office workflows should be capable of operating during temporary connectivity loss.
- Offline operations require durable local storage, unique operation identifiers, conflict rules and a synchronization queue.
- Desktop packaging is intended through Tauri; mobile delivery is intended through Flutter.
- Device registration, till assignment and revocation are centrally controlled.

## Non-functional requirements

- Tenant isolation is mandatory at every data-access boundary.
- Monetary arithmetic uses integer minor units or database decimal values, never binary floating point for authoritative totals.
- Quantity precision must support fractional and variable-weight products.
- Sensitive actions require permission checks and audit events.
- Checkout and payment operations must be transactional and idempotent.
- Backups, monitoring, restore procedures and security review are required before production launch.
- The system must be responsive, accessible and usable on touch devices.

## Current implementation truth

The repository currently contains the Next.js application foundation, the styled dashboard, module landing pages, initial Prisma organization/branch/product/inventory/sales entities, and shared domain helper functions. The module registry describes the agreed scope; it is not evidence that each module's workflows are already implemented. See [IMPLEMENTATION_STATUS.md](./IMPLEMENTATION_STATUS.md).


## Business acquisition and organisation onboarding

- A business applies through Barkalmo Cloud POS; public submission creates only a pending application.
- Barkalmo platform operations reviews and approves or rejects applications.
- Approval provisions an isolated organisation workspace, first branch and initial owner access.
- Each organisation controls its own staff, roles, products, inventory, sales and branch operations within the shared platform.
- Subscription plans, billing, trials, automated email and account lifecycle enforcement are separate capabilities and must be implemented before commercial self-service launch.
