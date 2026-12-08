import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Live events | FairGate", template: "%s | FairGate" },
  description: "Tickets for cricket, football, concerts and comedy, through a fair virtual queue. Demo events; no payment required.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <header className="site-header">
          <div className="container header-content">
            <Link className="brand" href="/">FairGate<span>LIVE EVENTS</span></Link>
            <nav className="header-nav" aria-label="Main navigation">
              <Link href="/">Events</Link><span className="demo-label">Demo tickets</span>
              <Link href="/bookings">My bookings</Link>
              <Link href="/account">Account</Link>
            </nav>
          </div>
        </header>
        <main id="main-content" className="container">{children}</main>
        <footer className="container site-footer">
          FairGate Live · Real competitions, fictional fixtures, and made-up artists. Not affiliated with the IPL, FIFA, or any team. Demo bookings only; no payment is collected.
        </footer>
      </body>
    </html>
  );
}
