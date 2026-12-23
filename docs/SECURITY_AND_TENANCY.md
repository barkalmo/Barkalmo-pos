# Security and Tenant Isolation

## Implemented foundations

- Organization-owned records use explicit organization IDs where applicable.
- Memberships, roles and permission assignments are represented in PostgreSQL.
- Memberships support start and expiry dates.
- Employee branch assignments are stored separately from organization membership.
- Permission checks support exact and wildcard grants.
- The inventory movement service loads active membership and role grants from the database, verifies branch assignment and confirms product/branch organization ownership.
- Inventory movements are recorded with idempotency, negative-stock protection, serializable transaction handling and audit events.
- Password hashes use scrypt with random salts and constant-time verification.
- Session tokens are random opaque values; only token hashes are stored. Sessions expire and can be revoked server-side.
- Browser session endpoints enforce same-origin requests when an Origin header is present and set HTTP-only, same-site cookies.
- Login failures are counted atomically in PostgreSQL and temporarily blocked after repeated failures.
- Inventory HTTP requests derive actor identity from the server-side session; browser-supplied actor and organization IDs are not accepted.

## Mandatory security boundaries

- A browser-supplied organization ID, user ID, role, permission or branch assignment must never be trusted.
- Every organization query must be scoped by organization ID from a verified server-side membership.
- Every branch-scoped operation must verify branch ownership and the user's active branch assignment.
- Every sensitive write must check current permission grants from trusted database state.
- Financial and inventory writes must be transactional, idempotent and auditable.
- Passwords, session tokens, payment credentials and provider secrets must never be logged or committed.

## Still required before production

- Employee invitation, secure initial password setup, recovery and verified email workflows.
- MFA and stronger privileged-account protection.
- Session listing, per-device revocation and administrative session controls.
- Trusted edge/WAF rate limiting, abuse monitoring and alerting.
- PostgreSQL row-level security and comprehensive composite tenant constraints.
- Automated authentication, authorization, tenant-isolation, concurrency and penetration tests.
- Security review of every route and server action.
- Secrets management, backup/restore validation and incident response procedures.

## Deployment caution

The authentication and inventory migrations must be applied before the corresponding routes can operate. Do not run migrations against the existing Render database until its environment, region, allowlist, expiry and backup posture have been reviewed. The currently available free database is temporary staging infrastructure, not production.
