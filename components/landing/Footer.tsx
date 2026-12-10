import Link from "next/link";
import RecallMark from "@/components/recallmap/RecallMark";
import { ENTRY, FOOTER_PRODUCT } from "./content";
import { Container } from "./primitives";

const h = "font-ui text-[12.5px] font-semibold uppercase tracking-[0.1em] text-ink-3";
const a = "text-[15px] text-ink-2 hover:text-brand-text hover:underline underline-offset-4";

export default function Footer() {
  return (
    <footer className="border-t border-line bg-card">
      <Container className="grid gap-10 py-12 sm:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <div className="flex items-center gap-2.5">
            <RecallMark className="h-8 w-8" />
            <span className="font-ui text-[17px] font-bold tracking-[-0.02em] text-ink">RecallMap</span>
          </div>
          <p className="mt-3 max-w-xs text-[15px] text-ink-2">Understand more. Remember what matters.</p>
        </div>
        <nav aria-label="Product">
          <p className={h}>Product</p>
          <ul className="mt-3 space-y-2">
            {FOOTER_PRODUCT.map((l) => (<li key={l.href}><a href={l.href} className={a}>{l.label}</a></li>))}
          </ul>
        </nav>
        <nav aria-label="Account">
          <p className={h}>Get in</p>
          <ul className="mt-3 space-y-2">
            <li><Link href={ENTRY.signIn} className={a}>Sign in</Link></li>
            <li><Link href={ENTRY.workspace} className={a}>Open workspace</Link></li>
          </ul>
        </nav>
      </Container>
      <div className="border-t border-line">
        <Container className="py-5">
          <p className="text-[13px] text-ink-3">RecallMap is an early build. Features marked “Built · in testing” are in the app but still being tested; those marked “In development” are not available yet.</p>
        </Container>
      </div>
    </footer>
  );
}
