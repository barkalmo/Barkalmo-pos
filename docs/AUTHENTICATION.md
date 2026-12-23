# Authentication and Session Foundation

## Current implementation

The authentication foundation adds:
- Scrypt password hashing with a per-password random salt and fixed, versioned parameters.
- Constant-time comparison for stored password hashes.
- A dummy derivation when an account is missing or has no password hash, reducing account-enumeration timing differences.
- Opaque 256-bit session tokens. Only SHA-256 token hashes are stored in PostgreSQL.
- HTTP-only, same-site cookies with the Secure flag in production.
- Twelve-hour server-side sessions with expiry and revocation.
- Generic credential errors and a PostgreSQL-backed failed-login counter. Eight failures in a 15-minute window block further attempts for 15 minutes.
- Same-origin checks on browser session creation and revocation requests.
- Session inspection and sign-out endpoints.
- A server-side organization/branch context resolver that derives the actor from the session and verifies active membership and branch assignment.
- An authenticated inventory movement endpoint that resolves organization and branch context from the URL and database, then rechecks inventory permission in the domain service.

## HTTP endpoints

- `POST /api/auth/session`: authenticate an existing active user and set a session cookie.
- `GET /api/auth/session`: return a minimal authenticated user profile or `authenticated: false`.
- `DELETE /api/auth/session`: revoke the current server-side session and clear the cookie.

The login endpoint accepts an email and password only. It does not create accounts or accept organization/role claims from the browser. Accounts must already be provisioned with a compatible scrypt password hash.

## Inventory endpoint

`POST /api/organizations/{slug}/branches/{branchId}/inventory/movements`

Requires a valid session, active organization membership, branch assignment and the `inventory.movement.create` permission. Organization and branch identity are resolved and verified server-side. The request cannot supply actor user or organization IDs.

## Provisioning and remaining controls

There is not yet an employee invitation, password setup, recovery, email verification, MFA, session management UI, administrator provisioning flow, IP/device-aware rate limiting, or automated authentication test suite. Until a secure provisioning workflow exists, no public account-registration endpoint is exposed.

The failed-login throttle is keyed by a SHA-256 digest of the normalized email. It is database-backed and atomic, but it is not a replacement for edge-level abuse protection. Production deployment should add a trusted edge/WAF rate limit and monitoring.

The database migration must be applied before the new endpoints can run. The current Render deployment does not automatically apply Prisma migrations.
