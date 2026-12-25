const baseUrl = process.env.APP_BASE_URL?.replace(/\/$/, "");
const secret = process.env.CRON_SECRET;

if (!baseUrl || !secret) {
  console.error("APP_BASE_URL and CRON_SECRET must be configured for platform scheduled jobs.");
  process.exit(1);
}

const jobs = [
  ["/api/internal/online-order-reservations/expire", "online-order reservation expiry"],
  ["/api/internal/subscriptions/invoices", "subscription invoice generation"],
];

let failed = false;
for (const [path, label] of jobs) {
  try {
    const response = await fetch(baseUrl + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, Accept: "application/json" },
      signal: AbortSignal.timeout(25000),
    });
    const body = await response.text();
    if (!response.ok) {
      console.error(label + " failed (HTTP " + response.status + ").");
      failed = true;
    } else {
      console.log(label + ": " + body);
    }
  } catch (error) {
    console.error(label + " failed: " + (error instanceof Error ? error.message : "request error"));
    failed = true;
  }
}
if (failed) process.exit(1);
