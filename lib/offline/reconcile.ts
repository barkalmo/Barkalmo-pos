export type OfflineCashLine = { productId: string; quantity: string };

function quantityUnits(value: string): bigint | null {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  try {
    const units = BigInt(whole) * 1000n + BigInt((fraction + "000").slice(0, 3));
    return units > 0n ? units : null;
  } catch {
    return null;
  }
}

/** Match an uploaded draft against the cashier-confirmed cart without trusting displayed prices. */
export function matchesOfflineCashDraft(
  payload: unknown,
  currentQuantities: ReadonlyMap<string, string>,
): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const draft = payload as Record<string, unknown>;
  if (draft.paymentMethod !== "CASH" || !Array.isArray(draft.lines) ||
      draft.lines.length < 1 || draft.lines.length > 100 ||
      draft.lines.length !== currentQuantities.size) return false;

  const draftQuantities = new Map<string, bigint>();
  for (const item of draft.lines) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const line = item as Record<string, unknown>;
    if (typeof line.productId !== "string" || typeof line.quantity !== "string" ||
        draftQuantities.has(line.productId)) return false;
    const units = quantityUnits(line.quantity);
    if (units === null) return false;
    draftQuantities.set(line.productId, units);
  }

  if (draftQuantities.size !== currentQuantities.size) return false;
  for (const [productId, quantity] of currentQuantities) {
    const expected = quantityUnits(quantity);
    if (expected === null || draftQuantities.get(productId) !== expected) return false;
  }
  return true;
}
