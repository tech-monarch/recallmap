# Landing Page Verification Report (Phase A)

Date 2026-12-07. Environment: an authoring sandbox **without access to the npm registry** (no `npm ci`, no `node_modules`, no Next.js, no vitest, no ESLint, no PostgreSQL). Chromium 1243 and Playwright 1.63 were available locally, and TypeScript 6.0.3 and Tailwind 4.3.3 were available outside the project.

## 0. Headline

**The real Next.js build, the official test suites, the project typecheck and the project lint have not been run.** Everything below is either a static-preview check (a rendering of the same source files outside Next.js) or a partial check, and is labelled as such. Do not treat this delivery as passing `npm run validate`.

## 1. Verified inside the actual Next.js application

**Nothing.** The application was never started in this delivery.

## 2. Static-preview verification (Chromium, not Next.js)

How the preview is made (`tools/landing-preview/build.mjs`, reproducible): esbuild bundles `app/page.tsx` and every landing component; `react-dom/server` renders it to HTML; the same bundle hydrates in Chromium; Tailwind 4.3.3 (the project pins 4.3.3) compiles the real class names against the project's own `app/globals.css` tokens; the two brand fonts are loaded from `app/fonts/`. `next/link` is replaced by a plain anchor.

What the preview does **not** reproduce: Next's own compilation, `next/link` behaviour and prefetching, the root layout (`app/layout.tsx`: theme bootstrap script, font loading through `next/font`), `proxy.ts` redirects, metadata rendering, and `tw-animate-css` / `shadcn/tailwind.css` (removed from the preview CSS; the landing page uses neither).

| Check | Result |
|---|---|
| Viewports | 1440, 1024, 820 (tablet), 390 (mobile), 320 (smallest) |
| Page-level horizontal overflow | none at any width |
| Element-level overflow past viewport | none (after one fix, see section 6) |
| Console errors, page errors, hydration mismatches | none (desktop, tablet, mobile) |
| Fonts | Manrope and Source Sans 3 loaded |
| Heading structure | 1 h1, 7 h2; landmarks header, main, footer; one decorative `footer` element is a blockquote source line |
| Links | 19 anchors; every `#id` has a target; every route is one of `/`, `/auth/login`, `/dashboard`; 0 bad |
| Anchor scroll | each nav anchor lands 80px below the viewport top (clears the 64px sticky header) |
| Mobile menu | closed by default (`aria-expanded=false`); opens; Escape closes and returns focus to the toggle; choosing a link closes it and scrolls correctly (smooth scroll takes about 1.5s) |
| Skip link | first Tab stop, becomes visible on focus |
| Contrast (WCAG AA, computed for every text node) | 0 failures in light, 0 in dark (after waiting out the 150ms colour transition) |
| Dark theme | rendered via the app's `.dark` tokens; screenshots included |
| Claim-wording scan on rendered text | passes (section 4) |
| Touch target | menu button 40 x 40 px |

## 3. Partial checks that are not the project's own

| Check | Result | Limits |
|---|---|---|
| `tsc --strict --noUnusedLocals --noUnusedParameters` over `app/page.tsx` and `components/landing/**` | exit 0 | Run against **hand-written stubs** for React and Next types because `@types/react` and `next` were unavailable. It checks identifiers, imports, props between my own components and unused code; it does not check against real React or Next types. It found one real defect (an unused import, fixed). `tests/landing-page.test.tsx` was **not** included. |
| `node scripts/check-docs.mjs` | ALL CHECKS PASSED (run on the delivered tree, see section 7) | Covers the handoff documents only, not `docs/landing/`. |
| `node scripts/check-cycles.mjs` | No import cycles in 134 files | Covers `src/` and `worker/` only. The landing page is outside its scope, and the change did not touch those folders. |

## 4. Claim-wording scan (emulates the assertions in `tests/landing-page.test.tsx`)

Run in Chromium against `document.body.innerText` of the preview (1,577 words). Results: no counts of users or institutions; no testimonial, award or certification wording; no WAEC, JAMB, NECO, Page.AI or Nigeria; tagline present; the companion honesty sentence present; at least four "Not a screenshot" captions; at least eight "In development" labels. Output saved as `docs/landing/truth_scan.txt`.

## 5. Not verified (must be done with registry access)

1. `npm ci`, `npm run typecheck`, `npm run lint` (the new files may add lint warnings or errors that I could not see; `eslint-config-next` rules such as `@next/next/no-html-link-for-pages` are unchecked).
2. `npm test`, in particular `tests/landing-page.test.tsx`: **written, never executed**. It may need adjustment (for example how `next/link` renders under jsdom, and whether `@testing-library/jest-dom` matchers are registered in `tests/setup.ts`, which I assumed).
3. `npm run build` and `npm start`: route output, bundle size, that `app/page.tsx` is statically rendered, that the `metadata` export is accepted, that only `LandingNav` ships client JavaScript.
4. `npm run test:db` and `npm run test:e2e` (the baseline suites). The landing change touches no server code, schema or migration, so no regression is expected, but none was measured.
5. Real browser behaviour in the Next app: `next/link` navigation to `/auth/login` and `/dashboard`, the proxy redirect for signed-out visitors, signed-in visitors' experience of `/`.
6. Social metadata: Open Graph and Twitter tags are declared without an image and without `metadataBase`; their rendered output and appearance in link previews are unchecked.
7. Safari and Firefox (only Chromium was used), real devices, and screen-reader behaviour (only structural and computed checks were run).
8. Performance measurement (Lighthouse or similar). The page ships no images and no new dependency, but nothing was measured.

## 6. Defects found by visual inspection and fixed

1. Graph node label "Cellular respiration" clipped its box: graph re-laid out in two compact columns, label shortened to "Respiration".
2. Hero headline broke "Remember" onto its own line on desktop: hero column widened, size tuned, no-wrap at large widths only.
3. Same no-wrap forced overflow at mobile width (caught by element-level measurement): restricted to `lg`.
4. Graph illustration became very large on tablet: capped at 460px.
5. Stage columns in "How it works" misaligned (blurb lengths differ): fixed minimum height at large widths.
6. Evidence left column stretched with empty space: aligned to start.
7. Retention status chip floated at the far edge: moved under the intro; "Time passes" icon changed to a clock.
8. Final CTA body text used 90% white: changed to full white.
9. Sample library status wording changed to the app's real "Ready"; suggestion wording aligned to the app's "Suggested".
10. Unused `Glyph` import removed (found by the partial typecheck).

## 7. Screenshots (`docs/landing/screenshots/`, 21 files, produced from the final source)

| File | Shows |
|---|---|
| `final_desktop_full.png`, `final_tablet_full.png`, `final_mobile_full.png` | whole page at 1440, 820, 390 |
| `final_desktop_hero.png` ... `final_desktop_cta.png` (hero, how, product, features, evidence, retention, who, cta) | each section at 1440 |
| `final_tablet_hero.png`, `final_tablet_product.png` | tablet |
| `final_mobile_hero.png`, `final_mobile_evidence.png`, `final_mobile_menu_open.png` | mobile and the open menu |
| `final_laptop1024_hero.png`, `final_mobile320_hero.png` | 1024 and 320 |
| `final_desktop_dark_hero.png`, `final_desktop_dark_evidence.png` | dark theme |
| `final_desktop_skiplink_focus.png` | keyboard focus on the skip link |

All screenshots are of the **static preview**, not the Next.js app. The section screenshots taken with a sticky header sometimes show the previous section's tail at the top; that is the scroll offset of the capture script, not a layout defect.

## 8. How to repeat the static preview

```
NODE_PATH=<dir containing react, react-dom> TOOLS_DIR=<dir whose node_modules has esbuild and tailwindcss 4.3.3> \
  node tools/landing-preview/build.mjs ./preview-out
```
Then open `preview-out/index.html` in a browser (or script it with Playwright). The builder is not part of the application and is not referenced by any npm script.
