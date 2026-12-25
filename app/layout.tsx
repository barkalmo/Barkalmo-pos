import type { Metadata } from "next";
import "./globals.css";
import "./design-system.css";
import "./platform-foundation.css";

export const metadata: Metadata = {
  title: "Barkalmo Cloud POS | Run your business. Grow with clarity.",
  description: "Bring point of sale, inventory, staff, customers, promotions and online orders into one connected workspace for your organisation.",
  applicationName: "Barkalmo Cloud POS",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
