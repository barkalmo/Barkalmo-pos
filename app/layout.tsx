import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Barkalmo Cloud POS | Business workspace",
  description: "A unified cloud workspace for point of sale, inventory, sales and business operations.",
  applicationName: "Barkalmo Cloud POS",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
