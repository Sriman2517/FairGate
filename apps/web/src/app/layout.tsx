import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Tickets for cricket, football and live shows | FairGate", template: "%s | FairGate" },
  description: "Tickets for IPL cricket, international football, concerts and comedy, sold through a fair virtual queue so every fan gets a turn.",
};

function BrandMark() {
  // A simple gate: two posts and an arch. Our own mark, not based on any league's logo.
  return <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="1" y="1" width="30" height="30" rx="8" fill="currentColor" />
    <path d="M9 24V13a7 7 0 0 1 14 0v11" fill="none" stroke="#04122b" strokeWidth="3" strokeLinecap="round" />
    <path d="M16 15v9" stroke="#04122b" strokeWidth="3" strokeLinecap="round" />
  </svg>;
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <header className="site-header">
          <div className="utility-bar"><div className="container utility-content">
            <span>Fair queue for every sale · Up to 4 tickets per fan</span>
            <span className="utility-links"><Link href="/bookings">My tickets</Link><Link href="/account">Account</Link></span>
          </div></div>
          <div className="container header-content">
            <Link className="brand" href="/" aria-label="FairGate home"><BrandMark /><span className="brand-name">FairGate</span></Link>
            <nav className="header-nav" aria-label="Main navigation">
              <Link href="/events/ipl">Cricket</Link>
              <Link href="/events/fifa">Football</Link>
              <Link href="/#events">Concerts &amp; Comedy</Link>
              <Link href="/bookings" className="nav-tickets">My bookings</Link>
            </nav>
          </div>
        </header>
        <main id="main-content" className="container">{children}</main>
        <footer className="site-footer">
          <div className="container footer-content">
            <div className="footer-brand"><Link className="brand" href="/"><BrandMark /><span className="brand-name">FairGate</span></Link>
              <p>Big games sell out in minutes. FairGate gives every fan a fair turn.</p></div>
            <nav className="footer-links" aria-label="Footer">
              <div><h2>Events</h2><Link href="/events/ipl">Cricket</Link><Link href="/events/fifa">Football</Link><Link href="/#events">Concerts</Link><Link href="/events/laugh-riot">Comedy</Link></div>
              <div><h2>Your account</h2><Link href="/bookings">My bookings</Link><Link href="/account">Account</Link><Link href="/register">Create account</Link></div>
              <div><h2>Help</h2><Link href="/#how-it-works">How the queue works</Link></div>
            </nav>
          </div>
          <p className="container footer-note">© FairGate · A student project. Fixtures and artists are fictional, no payment is taken, and FairGate is not affiliated with the IPL, FIFA, or any team. Photos from Unsplash.</p>
        </footer>
      </body>
    </html>
  );
}
