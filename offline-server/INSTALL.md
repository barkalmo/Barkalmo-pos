# Customer-hosted branch inbox (Docker Compose)

This is an unsigned, self-hosted deployment package for a branch-owned computer or server. It is not a signed Windows/macOS/Linux installer and does not create a Render service. Keep the host on the branch LAN; do not expose port 8787 to the public internet.

## Prerequisites

- A supported 64-bit host with Docker Engine and the Docker Compose plugin.
- A stable LAN address for the host.
- A TLS certificate whose subject alternative name matches the LAN hostname/IP used by POS browsers, and whose issuing CA is trusted by every POS device.
- An active Barkalmo device record for each terminal that will pair with this branch.
- A unique, random 32-byte encryption key for this branch journal.

## Provision

1. Create the branch server certificate and private key using your organisation's trusted internal CA. Put the files at `certs/tls.crt` and `certs/tls.key`. Protect the private key from other users and back it up securely.
2. Copy `.env.example` to `.env`. Set `BARKALMO_OFFLINE_BRANCH_SCOPE` to the exact server-issued `ORGANIZATION_ID:BRANCH_ID` values, and set `BARKALMO_LAN_BIND_ADDRESS` to the host's LAN IP.
3. Generate a random journal key with `openssl rand -base64 32` and set `BARKALMO_LAN_DATA_KEY` to its output. Keep a protected backup; losing this key makes the encrypted journal unreadable.
4. In Barkalmo branch device settings, rotate/create a pairing token for each terminal. Copy the exact device ID and token into `BARKALMO_LAN_DEVICE_TOKENS` as a JSON object. Treat the file as a secret; restrict its filesystem permissions (for example, `chmod 600 .env`). Never commit it or share it in support messages.
5. Ensure each POS browser trusts the certificate authority and resolves the configured LAN hostname. The branch settings URL must be an HTTPS URL such as `https://branch-pos.local:8787`.
6. Start the service with `docker compose --env-file .env -f docker-compose.offline.yml up -d --build`.
7. Check service health with `docker compose --env-file .env -f docker-compose.offline.yml ps` and `docker compose --env-file .env -f docker-compose.offline.yml logs --tail=100`.
8. Configure the same HTTPS URL in the Barkalmo branch offline settings. Pair the POS browser using the matching device token.

## Network and operations

- Permit inbound TCP 8787 only from the branch LAN/VLAN containing authorised POS devices. Block WAN/public ingress at the router and host firewall.
- Permit outbound HTTPS from the branch server to the Barkalmo cloud application so the inbox can forward durable records.
- Keep the Docker host, certificate, `.env`, and Docker daemon access restricted to trusted administrators.
- The journal is held in the named Docker volume `barkalmo-offline-data`. Back up the volume and its encryption key together using an encrypted backup process. Test restores before relying on them.
- Rotate a device token in Barkalmo and update the corresponding entry in `.env`, then recreate the service: `docker compose --env-file .env -f docker-compose.offline.yml up -d`. Until the branch server configuration is updated, cloud-side revocation does not automatically revoke that token at the LAN inbox.
- Monitor disk capacity and logs. Do not delete the journal or cloud acknowledgement journal while records are pending.

## Important limitations

This package is unsigned and requires administrator-led setup. It does not automate certificate issuance/trust, pairing-token distribution, token revocation propagation, secure updates, backup scheduling or restore validation. Those remain part of the coordinated release. Cloud acceptance is only a durable inbox acknowledgement: it does not complete a sale, receipt, stock movement or accounting entry. The cloud-side business reconciliation and conflict-review workflow is still outstanding. No offline payment provider can be marked paid without verified provider confirmation.
