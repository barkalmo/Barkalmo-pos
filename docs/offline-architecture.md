# Barkalmo POS offline architecture

## Storage modes

Every offline installation is paired to exactly one organisation, branch and terminal. The namespace is derived from server-issued IDs, not a user-editable organisation name or URL slug.

- **DEVICE** — each POS device uses its own IndexedDB store. It continues to queue work if the branch LAN is unavailable.
- **BRANCH_LAN** — POS devices use an optional branch server over the LAN for shared local records and a shared sync queue.
- **HYBRID** — each device keeps a durable local queue and uses the branch server when reachable. The branch server then synchronises with the cloud when internet connectivity returns.

The preferred default is HYBRID where a branch server is installed, otherwise DEVICE. Organisation administrators choose the mode and authorised branches/devices during provisioning.

## Current foundation in this branch

- `lib/offline/identity.ts` creates strict organisation/branch/device namespaces and unique operation IDs.
- `lib/offline/indexeddb-store.ts` stores operation payloads encrypted with a non-extractable Web Crypto AES-GCM key held in browser IndexedDB. Acknowledged records are removed only after the receiver confirms durable acceptance.
- `lib/offline/lan-transport.ts` restricts the optional LAN endpoint to local addresses and defines an idempotent operation transport using a short-lived pairing token supplied at runtime.
- Tests cover namespace isolation, external-payment classification and LAN endpoint validation.

Browser-side encryption is defence-in-depth, not a substitute for operating-system disk encryption, device access controls, XSS prevention or secure key management. The branch server must use encrypted storage and backups and must not expose its database directly to POS clients.

## Sync and transaction rules

1. A device creates a globally unique operation ID before writing to its local queue.
2. Queue writes are durable before the POS shows that an operation is saved locally.
3. The receiving branch server/cloud stores the operation ID under a unique constraint and processes each ID at most once.
4. A duplicate ID returns the original result; it must never create a second sale or stock movement.
5. Server-side prices, tax, permissions, stock, shift status and organisation/branch ownership are revalidated during acceptance.
6. Conflicts are returned as explicit review items. They are never silently overwritten.
7. A queue item is removed only after a durable acknowledgement.
8. Internet reconnection triggers background sync with retry/backoff; the POS remains usable while sync is pending.

## Payment and inventory safeguards

Offline sales are **pending local records**, not cloud-completed financial transactions. Cash can be recorded locally subject to the organisation's offline cash policy. M-Pesa, Paystack, card-terminal and bank-provider payments cannot be marked paid based on an offline receipt or an entered reference; provider confirmation is required after connectivity returns. Inventory is a branch-local provisional balance while disconnected and may need conflict review if multiple devices sell the same stock without a branch server.

## Branch server and installer still required

This foundation does not yet ship a branch-server daemon, its database/migrations, device pairing/revocation APIs, cloud sync endpoints, a signed Windows/macOS/Linux installer, automatic updates, or a production POS UI that switches modes. The `/v1/sync` LAN endpoint is a protocol contract only until the branch server is implemented. Do not deploy or describe offline mode as operational until those pieces and multi-device/network-loss/recovery tests pass.

The branch server installer must bind to the LAN interface only, require authenticated device pairing, use TLS where supported, reject cross-organisation/branch operations, expose health and sync status, and provide backup/restore procedures. Cloud connectivity must be outbound-only from the branch server; no public inbound database port is needed.