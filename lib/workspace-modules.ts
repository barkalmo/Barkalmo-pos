export type WorkspaceModule = {
  slug: string;
  name: string;
  group: "Operations" | "Growth" | "Management" | "Platform";
  summary: string;
  capabilities: string[];
  implementation: "Operational screen" | "UI foundation" | "Planned";
  operationalPath?: string;
};

export const WORKSPACE_MODULES: WorkspaceModule[] = [
  { slug: "pos", name: "Point of sale", group: "Operations", summary: "A cashier workspace for scanning items, building carts, applying approved discounts and completing payments.", capabilities: ["Barcode and product lookup", "Cart and quantity editing", "Split tender and payment capture", "Receipt and return workflow"], implementation: "UI foundation" },
  { slug: "cashout", name: "Cashout", group: "Operations", summary: "Front-office cashier shift control with opening floats, cash movements and end-of-shift drawer reconciliation.", capabilities: ["Open and close cashier shifts", "Cash sales and non-cash payment totals", "Audited cash paid-in and paid-out entries", "Expected cash, counted cash and variance"], implementation: "UI foundation" },
  { slug: "products", name: "Products", group: "Operations", summary: "A shared product catalogue for item codes, SKUs, barcodes, PLUs, prices and selling units.", capabilities: ["SKU, barcode and PLU identity", "Variable weight and fractional units", "Categories, variants and price lists", "Product status and catalogue search"], implementation: "UI foundation" },
  { slug: "inventory", name: "Inventory", group: "Operations", summary: "Stock visibility and controlled stock movement across branches and warehouses.", capabilities: ["Branch and warehouse stock balances", "Receipts, adjustments and transfers", "Stock counts and variance review", "Reorder and low-stock monitoring"], implementation: "UI foundation" },
  { slug: "sales", name: "Sales", group: "Operations", summary: "A unified view of completed sales, receipts, voids, returns and refunds.", capabilities: ["Receipt search", "Sale detail and payment breakdown", "Returns and refund approvals", "Cashier and branch summaries"], implementation: "UI foundation" },
  { slug: "customers", name: "Customers", group: "Growth", summary: "Customer profiles, purchase history and organization-controlled loyalty accounts.", capabilities: ["Customer directory and profiles", "Purchase history", "Points earning and redemption rules", "Loyalty balance and adjustments"], implementation: "Planned" },
  { slug: "employees", name: "Employees", group: "Management", summary: "Organization-managed staff records, job duties, departments and permission assignments.", capabilities: ["Employee records and departments", "Roles and permission sets", "Branch-scoped access", "Casual and temporary worker access"], implementation: "Planned" },
  { slug: "purchasing", name: "Purchasing", group: "Operations", summary: "Supplier records and purchase orders through receiving and supplier invoice review.", capabilities: ["Supplier directory", "Purchase order lifecycle", "Goods receiving", "Supplier invoice matching"], implementation: "Planned" },
  { slug: "online-store", name: "Online store", group: "Growth", summary: "A public organization storefront with customer ordering and branch fulfilment management.", capabilities: ["Public product catalogue", "Customer basket and order submission", "Branch order queue and status workflow", "Pickup and delivery requests"], implementation: "UI foundation" },
  { slug: "promotions", name: "Promotions", group: "Growth", summary: "Configurable offers and promotion rules controlled by authorized organization staff.", capabilities: ["Scheduled offers and discounts", "Product and category targeting", "Eligibility and redemption limits", "Promotion performance reporting"], implementation: "Planned" },
  { slug: "finance", name: "Finance", group: "Management", summary: "Cash control, expenses, payment reconciliation and financial summaries.", capabilities: ["Cash-up and till reconciliation", "Expense tracking", "Payment settlement review", "Accounting export boundaries"], implementation: "Planned" },
  { slug: "reports", name: "Reports", group: "Management", summary: "Operational and management reporting across authorized organizations and branches.", capabilities: ["Sales and margin reporting", "Inventory and purchasing reports", "Employee and branch performance", "Exportable date-range reports"], implementation: "UI foundation" },
  { slug: "branches", name: "Branches", group: "Management", summary: "Organization branch records, operating details and branch-level access boundaries.", capabilities: ["Branch directory", "Branch codes and status", "Branch-scoped staff assignment", "Branch configuration"], implementation: "Planned" },
  { slug: "warehouses", name: "Warehouses", group: "Operations", summary: "Storage locations and stock custody for multi-site inventory operations.", capabilities: ["Warehouse directory", "Receiving and dispatch locations", "Inter-warehouse transfers", "Stock custody reporting"], implementation: "Planned" },
  { slug: "hr-payroll", name: "HR & payroll", group: "Management", summary: "Staff administration and payroll preparation with role-restricted access to sensitive records.", capabilities: ["Employment and department records", "Shift and attendance inputs", "Payroll preparation", "Approval and audit trail"], implementation: "Planned" },
  { slug: "accounting", name: "Accounting", group: "Management", summary: "Financial records and controlled accounting workflows that can integrate with external accounting systems.", capabilities: ["Chart of accounts", "Journal and ledger workflows", "Period close controls", "Accounting exports"], implementation: "Planned" },
  { slug: "devices", name: "Devices", group: "Platform", summary: "Register and manage tills, scanners, printers and other approved point-of-sale devices.", capabilities: ["Device registration", "Till assignment", "Receipt printer configuration", "Device status and revocation"], implementation: "Planned" },
  { slug: "security", name: "Security", group: "Platform", summary: "Security controls for sessions, access reviews, audit events and organization policy.", capabilities: ["Access and session review", "Permission audit", "Security event history", "Policy configuration"], implementation: "Planned" },
  { slug: "settings", name: "Organization settings", group: "Management", summary: "Organization identity, white-label branding, operating preferences and integration settings.", capabilities: ["Organization profile and branding", "Currency, tax and locale settings", "Payment provider configuration", "Integration and notification settings"], implementation: "Planned" },
  { slug: "platform-admin", name: "Platform administration", group: "Platform", summary: "Restricted platform-level administration for service operators, separate from organization administration.", capabilities: ["Organization lifecycle oversight", "Platform health and service status", "Support access with audit trail", "Platform-wide configuration"], implementation: "Planned" },
];

export function getWorkspaceModule(slug: string) {
  return WORKSPACE_MODULES.find((item) => item.slug === slug);
}
