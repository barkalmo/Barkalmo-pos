/**
 * Convert a decimal string into an integer at the requested scale without
 * floating-point arithmetic. Examples: "12.34" at scale 2 => 1234.
 */
export function decimalToInteger(value: string, scale: number): bigint {
  if (!Number.isInteger(scale) || scale < 0 || scale > 8) {
    throw new Error("Scale must be an integer between 0 and 8");
  }

  const normalized = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(normalized);
  if (!match) throw new Error("Invalid decimal value");

  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > scale) {
    throw new Error(`Value has more than ${scale} decimal places`);
  }

  const factor = 10n ** BigInt(scale);
  const fractional = fraction.padEnd(scale, "0");
  const result = BigInt(whole) * factor + BigInt(fractional || "0");
  return sign === "-" ? -result : result;
}

export function formatIntegerDecimal(value: bigint, scale: number): string {
  if (!Number.isInteger(scale) || scale < 0 || scale > 8) {
    throw new Error("Scale must be an integer between 0 and 8");
  }
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const factor = 10n ** BigInt(scale);
  const whole = absolute / factor;
  if (scale === 0) return `${negative ? "-" : ""}${whole}`;
  const fraction = (absolute % factor).toString().padStart(scale, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function addMoney(leftMinorUnits: bigint, rightMinorUnits: bigint): bigint {
  return leftMinorUnits + rightMinorUnits;
}
