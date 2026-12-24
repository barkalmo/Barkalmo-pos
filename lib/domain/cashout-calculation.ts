import { decimalToInteger, formatIntegerDecimal } from "./decimal.ts";

export interface CashDrawerInputs {
  openingFloat: string;
  cashSales: string;
  paidIn: string;
  paidOut: string;
}

export function calculateExpectedCash(inputs: CashDrawerInputs): string {
  const opening = decimalToInteger(inputs.openingFloat, 2);
  const sales = decimalToInteger(inputs.cashSales, 2);
  const incoming = decimalToInteger(inputs.paidIn, 2);
  const outgoing = decimalToInteger(inputs.paidOut, 2);
  const expected = opening + sales + incoming - outgoing;
  if (expected < 0n) {
    throw new Error("Cash drawer expected balance cannot be negative");
  }
  return formatIntegerDecimal(expected, 2);
}

export function calculateCashVariance(countedCash: string, expectedCash: string): string {
  const counted = decimalToInteger(countedCash, 2);
  const expected = decimalToInteger(expectedCash, 2);
  return formatIntegerDecimal(counted - expected, 2);
}
