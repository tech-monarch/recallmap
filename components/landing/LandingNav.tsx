"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import RecallMark from "@/components/recallmap/RecallMark";
import { btnPrimary } from "@/components/recallmap/styles";
import { ENTRY, NAV_LINKS } from "./content";
import { IconClose, IconMenu } from "./icons";

const linkCls = "rounded-md px-3 py-2 font-ui text-sm font-semibold text-ink-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/** Sticky header. Client-side only for the mobile menu (open state, Escape to close, close on navigate). */
export default function LandingNav() {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/85 backdrop-blur supports-[backdrop-filter]:bg-canvas/70">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:font-ui focus:text-sm focus:font-semibold focus:text-ink focus:shadow">Skip to content</a>
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand" aria-label="RecallMap home">
          <RecallMark className="h-8 w-8" />
          <span className="font-ui text-[17px] font-bold tracking-[-0.02em] text-ink">RecallMap</span>
        </Link>

        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className={linkCls}>{l.label}</a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <Link href={ENTRY.signIn} className={linkCls}>Sign in</Link>
          <Link href={ENTRY.start} className={btnPrimary}>Get started</Link>
        </div>

        <button
          ref={toggleRef}
          type="button"
          className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-line-strong bg-card text-ink md:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <IconClose /> : <IconMenu />}
        </button>
      </div>

      {open && (
        <div id="mobile-menu" className="border-t border-line bg-canvas md:hidden">
          <nav aria-label="Mobile" className="mx-auto flex max-w-6xl flex-col gap-1 px-5 py-4 sm:px-8">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-[10px] px-3 py-3 font-ui text-base font-semibold text-ink hover:bg-brand-soft">{l.label}</a>
            ))}
            <div className="mt-3 flex flex-col gap-2 border-t border-line pt-4">
              <Link href={ENTRY.signIn} onClick={() => setOpen(false)} className="rounded-[10px] border border-line-strong bg-card px-4 py-3 text-center font-ui text-sm font-semibold text-ink">Sign in</Link>
              <Link href={ENTRY.start} onClick={() => setOpen(false)} className={`${btnPrimary} py-3`}>Get started</Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
