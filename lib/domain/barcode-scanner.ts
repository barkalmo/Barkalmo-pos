export type ScannableProduct = { sku: string; codes: readonly { value: string }[] };

/** Exact-match resolver for keyboard-wedge barcode scanners. */
export function findProductForScan<T extends ScannableProduct>(products: readonly T[], rawValue: string): T | null {
  const value = rawValue.trim().toLocaleLowerCase();
  if (!value) return null;
  return products.find((product) =>
    product.sku.trim().toLocaleLowerCase() === value ||
    product.codes.some((code) => code.value.trim().toLocaleLowerCase() === value),
  ) ?? null;
}
