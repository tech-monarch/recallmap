// @vitest-environment jsdom
// Component tests for the public landing page. NOTE (authoring record): written in a sandbox without registry access,
// so this file has NOT been executed yet. Run `npm test` before relying on it. See docs/landing/LANDING_PAGE_HANDOFF.md.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import Home from "@/app/page";
import LandingNav from "@/components/landing/LandingNav";
import { AVAILABILITY, AUDIENCES, ENTRY, FEATURES, LOOP_STEPS } from "@/components/landing/content";
import { paths } from "@/utils/paths";

describe("landing page: structure and routes", () => {
  it("has one h1 with the official tagline and the main landmarks", () => {
    const { container } = render(<Home />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Understand more\.\s*Remember what matters\./);
    expect(container.querySelector("main#main")).not.toBeNull();
    expect(container.querySelector("header")).not.toBeNull();
  });

  it("links only to real application routes or to sections that exist on the page", () => {
    const { container } = render(<Home />);
    const real = new Set<string>([paths.home, paths.login, paths.dashboard]);
    for (const a of Array.from(container.querySelectorAll("a[href]"))) {
      const href = a.getAttribute("href")!;
      if (href.startsWith("#")) expect(container.querySelector(href), `anchor ${href} has a target`).not.toBeNull();
      else expect(real.has(href), `route ${href} is a real route`).toBe(true);
    }
    expect(Object.values(ENTRY).every((r) => Object.values(paths).includes(r))).toBe(true);
  });

  it("has every section the brief requires", () => {
    const { container } = render(<Home />);
    for (const id of ["how-it-works", "product", "features", "evidence", "retention", "who-its-for"]) expect(container.querySelector(`#${id}`), id).not.toBeNull();
    for (const a of AUDIENCES) expect(screen.getByText(a.title)).toBeInTheDocument();
  });
});

describe("landing page: product truth", () => {
  it("never presents unverified or unbuilt capabilities as simply available", () => {
    const status = (t: string) => FEATURES.find((f) => f.title === t)?.status;
    // Only the library, the graph and the (extractive) companion are stated as in the app today or early.
    expect(status("Material organisation")).toBe("live");
    expect(status("Connected knowledge graphs")).toBe("live");
    expect(status("Grounded learning conversations")).toBe("early");
    // Built and merged, but not yet verified end to end in the integrated build: labelled "in testing", never "live".
    for (const t of ["Knowledge assessments", "Evidence-based progress", "Personalised recommendations", "Long-term retention"]) expect(status(t), t).toBe("testing");
    // No AI provider is approved, so AI-assisted explanations stay in development.
    expect(status("AI-assisted explanations")).toBe("building");
    for (const s of LOOP_STEPS.filter((s) => s.n >= 4)) expect(s.status, `step ${s.n}`).toBe("testing");
    expect(FEATURES.filter((f) => f.status === "live").length).toBe(2);
  });

  it("labels every feature and loop step with a known availability", () => {
    for (const x of [...FEATURES, ...LOOP_STEPS]) expect(Object.keys(AVAILABILITY)).toContain(x.status);
  });

  it("makes no invented claims (numbers of users, testimonials, partners, exam or country restrictions)", () => {
    const { container } = render(<Home />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\b\d[\d,.]*\s*\+?\s*(learners|users|students|institutions|schools|universities)\b/i);
    expect(text).not.toMatch(/testimonial|trusted by|as seen|award|certified|SOC ?2|ISO ?27001|GDPR compliant/i);
    expect(text).not.toMatch(/WAEC|JAMB|NECO|Page\.?AI|Nigeria/i);
  });

  it("states that the companion is not an AI model yet", () => {
    render(<Home />);
    expect(screen.getAllByText(/no (AI|language) model is connected yet/i).length).toBeGreaterThan(0);
  });

  it("labels illustrations as samples, not screenshots", () => {
    const { container } = render(<Home />);
    expect((container.textContent ?? "").match(/Not a screenshot/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe("landing navigation", () => {
  it("opens, closes with Escape and closes after choosing a link", () => {
    render(<LandingNav />);
    const toggle = screen.getByRole("button", { name: /open menu/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: /close menu/i })).toHaveAttribute("aria-expanded", "true");
    const menu = document.getElementById("mobile-menu")!;
    expect(within(menu).getByRole("link", { name: "Get started" })).toHaveAttribute("href", paths.login);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.getElementById("mobile-menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
    fireEvent.click(within(document.getElementById("mobile-menu")!).getByRole("link", { name: "Features" }));
    expect(document.getElementById("mobile-menu")).toBeNull();
  });
});
