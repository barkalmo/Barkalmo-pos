# Authentication and Session Foundation

## Current implementation

- Scrypt password hashing with random salts and constant-time comparison.
- Opaque 256-bit session tokens stored only as SHA-256 hashes.
- HTTP-only, same-site cookies with the Secure flag in production.
- Twelve-hour server-side sessions with expiry and revocation.
- Generic credential errors and a PostgreSQL-backed failed-login counter.
- Same-origin checks on browser session creation, revocation and invitation writes.
- Session inspection and sign-out endpoints.
- Server-side organization/branch context derived from the session and verified membership.
- Authenticated branch-scoped inventory movement endpoint.
- Branch-scoped employee roster and role assignment/removal endpoints, with permission checks and audit events.
- Employee invitation creation and revocation endpoints. Invitation creation requires employees.invite, restricts selected roles to the current organization and branch, creates a 48-hour one-time bearer token, stores only its hash and audits the operation.
- Invitation acceptance validates the token, invited email, expiry, revocation state and active organization/branch. It creates the user, active membership, branch assignment and invited roles in a serializable transaction, records an audit event and starts a session.
- Invitation acceptance page for email and password setup.

## HTTP endpoints

- POST /api/auth/session: authenticate an existing active user.
- GET /api/auth/session: inspect the current session.
- DELETE /api/auth/session: revoke the current session.
- GET /api/organizations/{slug}/branches/{branchId}/employees: list active branch memberships.
- POST /api/organizations/{slug}/branches/{branchId}/employees: assign an existing role to a branch employee.
- DELETE /api/organizations/{slug}/branches/{branchId}/employees/{membershipId}/roles/{roleId}: remove a role assignment.
- POST /api/organizations/{slug}/branches/{branchId}/employees/invitations: create an invitation. Body: { email, displayName, roleIds }.
- DELETE /api/organizations/{slug}/branches/{branchId}/employees/invitations/{invitationId}: revoke an unused invitation.
- POST /api/auth/invitations/accept: accept an invitation. Body: { token, email, password }.

## Invitation delivery and email verification boundary

No email provider is configured. An authorized invitation creator receives the invitation URL for manual delivery. It contains a one-time bearer token; keep it confidential and deliver it only to the intended employee. Tokens expire after 48 hours and can be revoked before use.

The invitation is bound to the normalized invited email. The recipient must enter that email and set a password of at least 12 characters. Acceptance creates a new user account, organization membership, branch assignment and the invitation's preselected roles in one database transaction. If a user already exists for that email, acceptance is rejected; existing-user membership linking is not implemented.

The flow does not prove mailbox ownership and does not set emailVerified. Email delivery, mailbox verification and account recovery must be implemented before treating this as a complete production identity lifecycle. No public account registration endpoint is exposed.

## Remaining controls

MFA, session/device management, default role/permission seeding, edge/WAF rate limiting, abuse monitoring, automated security tests, RLS and comprehensive tenant constraints remain pending. A deployed organization must have a trusted role granting employees.invite before administrators can issue invitations.

All corresponding Prisma migrations must be applied before the new endpoints can run. The current Render deployment does not automatically apply migrations; no migration has been applied to the Render database.
