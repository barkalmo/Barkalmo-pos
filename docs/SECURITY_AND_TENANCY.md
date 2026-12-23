# Security, Tenant Isolation and Operational Controls

## Identity and sessions

Authentication is not yet implemented in this repository. Before any operational API is exposed:
- Add a maintained authentication provider and secure session handling.
- Enforce secure, HTTP-only cookies and appropriate same-site settings.
- Require multi-factor authentication for privileged platform and organization administration where supported.
- Apply session expiry, revocation and account recovery controls.
- Never store plaintext passwords or secrets.

## Tenant isolation

- Resolve organization membership from the authenticated server-side session.
- Reject client-supplied tenant identifiers unless they match the verified membership context.
- Enforce branch assignment for branch-scoped operations.
- Include organization predicates in every tenant-owned query.
- Add PostgreSQL RLS as defense in depth and test cross-tenant denial.
- Ensure background jobs, exports, reports, webhooks and file storage preserve tenant scope.

## Authorization

Permissions should be action-oriented (for example `inventory.transfer.create`) and assigned through organization-managed roles. Temporary workers need explicit branch scope and expiry. Sensitive operations such as refunds, stock adjustments, employee permission changes and finance exports should support approval thresholds and audit logging.

The helpers in `lib/domain/access-control.ts` are pure policy utilities only. They do not authenticate callers, load roles or protect routes by themselves.

## Audit and privacy

Record actor, organization, branch, action, target, timestamp, request correlation ID and relevant before/after values for sensitive operations. Avoid logging passwords, access tokens, payment credentials, full card data or unnecessary personal information. Apply retention and access controls to customer and employee data.

## Payment security

- Store provider credentials only in a managed secret store or encrypted secret field with managed key rotation.
- Never commit credentials to Git or expose them to browser bundles.
- Verify webhook signatures and timestamps.
- Use idempotency keys and provider transaction references.
- Reconcile asynchronous payment states.
- Do not store sensitive cardholder authentication data.

## Offline security

- Encrypt local databases where supported by the target platform.
- Bind device credentials to registered devices and support revocation.
- Sign or authenticate sync requests.
- Validate all offline operations again on the server.
- Resolve conflicts explicitly and retain an audit trail.

## Production gate

Production release requires implemented authentication, authorization, tenant-isolation tests, payment review, secrets configuration, database backups, monitoring, restore validation and a security review. The current free staging database is not a production database.
