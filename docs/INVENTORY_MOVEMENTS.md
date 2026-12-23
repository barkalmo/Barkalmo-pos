# Inventory Movement Domain Service

## Purpose

The first inventory write service records manual stock events for one product at one authorized branch. It is a server-side domain function, not a public HTTP endpoint.

## Supported movement types

| Type | Quantity input | Effect on stock |
| --- | --- | --- |
| OPENING | Positive | Increase |
| RECEIPT | Positive | Increase |
| ADJUSTMENT_IN | Positive | Increase |
| ADJUSTMENT_OUT | Positive | Decrease |
| COUNT_VARIANCE | Signed | Apply signed difference |

Sale-linked consumption, customer returns and inter-branch transfer orchestration are intentionally not accepted by this manual service. They need their own business transaction boundaries.

## Authorization

The caller must supply identity values obtained from a verified server-side session. The service then loads current database state and verifies:
- Active user and active membership in the requested organization.
- Membership start date and optional expiry.
- Active assignment to the requested branch.
- A current role grant for `inventory.movement.create`.
- Active branch and inventory-tracked product belonging to the same organization.

Do not call this service with organization, user or branch IDs taken directly from an untrusted browser payload. It is not a substitute for an authentication/session layer.

## Transaction and stock rules

The service runs at PostgreSQL serializable isolation. It writes an inventory movement, updates the corresponding branch/product balance and records an audit event in the same transaction. Outbound adjustments cannot reduce stock below zero.

Quantities use decimal strings with at most three fractional places. Unit cost uses decimal strings with at most two places. No binary floating-point arithmetic is used.

## Idempotency

Every request must carry a stable idempotency key. A repeated key with the same branch, product, type and quantity returns the original movement without applying stock twice. Reusing a key for different movement data is rejected.

A caller should retain the same key when retrying an uncertain request. A new business operation must use a new key.

## Current limitations

- No API route calls this service yet.
- Authentication and verified session creation are not implemented.
- No inventory movement UI exists yet.
- Transfer pairing, approval thresholds, stock-count sessions and sale-linked movements are pending.
- Concurrency and database integration tests are pending.
- No migration has been applied to the connected Render database.
