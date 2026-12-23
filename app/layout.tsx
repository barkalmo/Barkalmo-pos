import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Barkalmo Cloud POS",
  description: "Cloud business operations and point of sale platform",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}