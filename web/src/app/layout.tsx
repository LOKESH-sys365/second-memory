import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Second Brain — Phase 3 · Solar System",
  description:
    "Your notes and documents as planets revolving around your brain core. Search and ask; every answer traces back to the exact source.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
