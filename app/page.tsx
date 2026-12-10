import type { Metadata } from "next";
import Audiences from "@/components/landing/Audiences";
import Evidence from "@/components/landing/Evidence";
import Features from "@/components/landing/Features";
import FinalCta from "@/components/landing/FinalCta";
import Footer from "@/components/landing/Footer";
import Hero from "@/components/landing/Hero";
import HowItWorks from "@/components/landing/HowItWorks";
import LandingNav from "@/components/landing/LandingNav";
import Retention from "@/components/landing/Retention";
import Showcase from "@/components/landing/Showcase";

const TITLE = "RecallMap: Understand more. Remember what matters.";
const DESCRIPTION = "RecallMap helps you organise what you study, see how ideas connect, measure what you actually understand and keep the knowledge that matters.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "RecallMap", title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

/** Public marketing page. A server component: only LandingNav (the mobile menu) ships client JavaScript. */
export default function Home() {
  return (
    <>
      <LandingNav />
      <main id="main" className="flex-1 bg-canvas">
        <Hero />
        <HowItWorks />
        <Showcase />
        <Features />
        <Evidence />
        <Retention />
        <Audiences />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
