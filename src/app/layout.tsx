import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { SignOut, ThemeToggle } from "@/components/client";
import { accessGateOn } from "@/middleware";

export const metadata: Metadata = { title: "Basil & Brass · Headcount Agent", description: "Upload a guest list, get a reliable headcount." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("bb-theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}` }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body className="min-h-screen">
        <header className="border-b border-line bg-surface/70 backdrop-blur sticky top-0 z-20">
          <nav className="mx-auto max-w-6xl px-4 h-16 sm:h-20 flex items-center gap-3 sm:gap-5 text-xs sm:text-sm whitespace-nowrap">
            <Link href="/" className="font-serif text-2xl sm:text-4xl font-semibold tracking-tight text-primary mr-auto whitespace-nowrap">
              Basil <span className="text-brass">&amp;</span> Brass
            </Link>
            <Link href="/" className="hover:text-primary">Events</Link>
            <Link href="/insights" className="hover:text-primary">Insights</Link>
            <Link href="/how-it-works" className="hover:text-primary">How it works</Link>
            <ThemeToggle />
            {accessGateOn() && <SignOut />}
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
