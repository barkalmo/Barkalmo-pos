# Barkalmo POS offline architecture

## Storage modes

Every offline installation is paired to exactly one organisation, branch and terminal. The namespace is derived from server-issued IDs, not a user-editable organisation name or URL slug.

- **DEVICE** — each POS device uses its own IndexedDB store. It continues to queue work if the branch LAN is unavailable.
- **BRANCH_LAN** — POS devices use an optional branch server over the LAN for shared local records and a shared sync queue.
- **HYBRID** — each device keeps a durable local queue and uses the branch server when reachable. The branch server is intended to synchronise with the cloud when internet connectivity returns.

The preferred default is HYBRID where a branch server is installed, otherwise DEVICE. Organisation administrators choose the mode and authorised branches/devices during provisioning.

## Current foundation in this branch

- `lib/offline/identity.ts` creates strict organisation/branch/device namespaces and unique operation IDs.
- `lib/offline/indexeddb-store.ts` stores operation payloads encrypted with a non-extractable Web Crypto AES-GCM key held in browser IndexedDB. Acknowledged records are removed only after the receiver confirms durable acceptance.
- `lib/offline/lan-transport.ts` restricts the optional LAN endpoint to private/local HTTPS addresses and defines an idempotent operation transport using a pairing token supplied at runtime.
- `offline-server/Dockerfile`, `docker-compose.offline.yml`, `.env.example` and `offline-server/INSTALL.md` provide an unsigned Docker Compose deployment scaffold for customer-owned branch hardware. It mounts the encrypted journal in a persistent named volume, mounts TLS files read-only, runs the Node process as the unprivileged image user, drops Linux capabilities and uses a read-only root filesystem. It still requires administrator-led TLS, pairing-token and key provisioning; it is not a signed desktop installer.
- `offline-server/server.mjs` implements a minimal branch-local inbox. It is configured for one organisation/branch, authenticates separate per-device pairing tokens, checks each operation’s organisation/branch/device namespace, rejects conflicting idempotency-key reuse (including concurrent races), encrypts journal payloads with AES-256-GCM, fsyncs accepted records before acknowledging, limits request size, and restricts browser origins to one configured HTTPS cloud origin. The service requires HTTPS/TLS.
- `app/api/organizations/[slug]/branches/[branchId]/devices/[deviceId]/pairing/route.ts` issues a device-specific random pairing token once, stores only its SHA-256 hash, rotates prior tokens and supports revocation with permission checks and audit events. The database enforces organisation/branch/device consistency.
- `app/api/offline/sync/route.ts` authenticates a paired device, validates its exact organisation/branch/device namespace and durably accepts bounded batches into a cloud inbox. Operation IDs are idempotent; mismatched retries become explicit conflicts. The cloud inbox does not post sales, stock or accounting entries.
- `lib/offline/cloud-sync.ts` retries device queues when connectivity returns. DEVICE sends directly to cloud; BRANCH_LAN sends to the local branch inbox even when internet is unavailable; HYBRID prefers the branch inbox and falls back to cloud when internet is reachable. Local queue entries are deleted only after an explicit durable acknowledgement.
- `app/api/organizations/[slug]/branches/[branchId]/offline-settings/route.ts` stores branch-specific mode and LAN endpoint settings with permission checks and audit history. `offline-bootstrap` provides non-secret scope/configuration to an authenticated POS terminal.
- `components/offline/branch-offline-settings.tsx` lets branch device managers configure mode, issue/revoke device tokens and optionally save a token encrypted on the target browser. The branch device page links to these controls.
- `public/sw.js` caches only the checkout app shell and immutable Next static assets, not API responses or payment endpoints. Offline reopening requires opening checkout online at least once on that browser.
- The branch server periodically and immediately after new LAN writes uploads unacknowledged journal records to the cloud inbox. The branch offline settings page includes a review inbox for cloud-staged operations, with branch-scoped authorization and audited conflict/rejection decisions. It writes a separate durable cloud-ack journal only after the cloud confirms acceptance, so restarts do not lose pending uploads.
- `offline-server/server.test.mjs` exercises authentication, multi-device namespace isolation, idempotent retries (including concurrent races), encrypted journal storage, restart recovery, origin restrictions and unsafe configuration rejection.

The branch inbox is an **inbound durable queue plus cloud-forwarding layer**. It can accept multiple separately paired POS devices in the same branch and forward accepted records to the cloud inbox. Pairing/revocation is managed in the cloud, but the branch server’s device-token configuration still has to be updated and restarted to apply rotations/revocations locally. The cloud inbox remains a durable staging area until the cashier completes the normal online checkout reconciliation flow. Branch device managers can inspect queued operations, flag them for manual conflict review, or reject them with an audited reason. A basic cash SALE_DRAFT can be loaded into the normal online POS checkout by an authorised cashier. The existing sale transaction revalidates the active cashier shift, current product prices, product status, stock, lot expiry/traceability and branch scope; it requires the same products and quantities, cash-only payment, and no customer/promotion/loyalty adjustments. Sale, inventory, cash/accounting entries and the offline-operation RECONCILED status are committed atomically. The offline draft is never directly treated as a completed sale. Its journal encryption key and pairing token must be provisioned securely by a future signed installer. TLS certificate trust on each POS device must also be established by that installer; a self-signed certificate that browsers reject will not work.

Browser-side encryption is defence-in-depth, not a substitute for operating-system disk encryption, device access controls, XSS prevention or secure key management. The branch server must have encrypted storage and protected backups; never expose its data directory or database to POS clients.

## Sync and transaction rules

1. A device creates a globally unique operation ID before writing to its local queue.
2. Queue writes are durable before the POS shows that an operation is saved locally.
3. The branch inbox stores an accepted operation ID once and acknowledges only after the encrypted journal record is fsynced.
4. A duplicate ID with identical content returns the same acknowledgement; reuse with different content is rejected.
5. The cloud must independently revalidate server-side prices, tax, permissions, stock, shift status and organisation/branch ownership before processing.
6. Conflicts are returned as explicit review items. They are never silently overwritten.
7. A device queue item is removed only after a durable acknowledgement from its configured receiver. A branch inbox record must not be treated as a completed cloud sale.
8. Internet reconnection must trigger background sync with retry/backoff; the POS remains usable while sync is pending.

## Payment and inventory safeguards

Offline sales are **pending local records**, not cloud-completed financial transactions. Cash can be recorded locally subject to the organisation's offline cash policy. M-Pesa, Paystack, card-terminal and bank-provider payments cannot be marked paid based on an offline receipt or an entered reference; provider confirmation is required after connectivity returns. Inventory is a branch-local provisional balance while disconnected and may need conflict review if multiple devices sell the same stock without a branch server.

## Remaining before offline POS can be called operational

This branch still needs installer-driven token distribution and revocation propagation, business-level cloud reconciliation for sale drafts/cash movements/shift notes, branch-level shared inventory snapshots and conflict handling, installer provisioning for keys/TLS trust, signed Windows/macOS/Linux packages, secure update/backup/restore procedures, full multi-device/network-loss/recovery tests, and final security/performance verification. Offline checkout currently supports only basic cash drafts without customer, promotion or loyalty adjustments; these remain pending validation and are not final sales. Do not deploy or describe offline mode as operational until these pieces and full end-to-end tests pass.

The branch server should be installed on customer-owned branch hardware, bind only to the LAN interface, use HTTPS with a certificate trusted by POS devices, and make outbound-only cloud connections. No public inbound database port is needed.
