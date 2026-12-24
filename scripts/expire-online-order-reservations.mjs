const baseUrl = process.env.APP_BASE_URL?.replace(/\/$/, "");
const secret = process.env.CRON_SECRET;

if (!baseUrl || !secret) {
  console.error("APP_BASE_URL and CRON_SECRET must be configured for this scheduled task.");
  process.exit(1);
}

const response = await fetch(`${baseUrl}/api/internal/online-order-reservations/expire`, {
  method: "POST",
  headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
  signal: AbortSignal.timeout(25_000),
});

const body = await response.text();
if (!response.ok) {
  console.error(`Reservation expiry request failed (HTTP ${response.status}).`);
  process.exit(1);
}
console.log(body);
