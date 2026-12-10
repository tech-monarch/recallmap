# Landing Page Handoff (Phase A delivery)

Owner of this work: the landing-page AI (Phase A and the future Phase B). Date 2026-12-07. Read this first, then `CLAIMS_REGISTER.md` and `VERIFICATION_REPORT.md`.

## 1. Status in one paragraph

The public marketing page is **implemented, committed and inspected in a static Chromium preview**, but it has **never been built or served by Next.js**, its component test has **never been run**, and the project's own typecheck, lint, test and build commands have **not been run** because the authoring sandbox had no npm registry access. Treat the delivery as complete source with an unverified Next.js build. Phase B (integration into the finished B6 to B9 application) has **not** been started.

## 2. Baseline and history

| Item | Value |
|---|---|
| Baseline | branch `b5.5`, commit `c53fb40de1f26a1f586c2559bb11d6b8f1846966` ("B5.5 r1: README revision notice") |
| Baseline provenance checked | bundle HEAD = that commit; baseline ZIP's 430 tracked files byte-identical to the bundle's; SHA256 file matched both packages |
| Work branch | `landing-page`, created from the baseline; tag `baseline-b5.5-r1` marks the baseline |
| History | original ancestry preserved (cloned from the supplied bundle; no `git init`, no unrelated history). The earlier history starts at the reconstructed B4 baseline (KI-55) |
| Landing commits | `3cf3e06` page, `5fc0730` inspection fixes, preview tooling and test, `c231357` final fixes and screenshots, then the documentation commit (see the manifest next to the packages for the exact final hash) |
| Not touched | the original B5.5 r1 ZIP, bundle and patch series supplied by the owner |

## 3. What was built

`app/page.tsx` (server component, metadata) composes, in order: **LandingNav**, **Hero**, **HowItWorks**, **Showcase**, **Features**, **Evidence**, **Retention**, **Audiences**, **FinalCta**, **Footer** (all in `components/landing/`).

| Component | Purpose |
|---|---|
| `LandingNav.tsx` | the **only client component**: sticky header, skip link, desktop links, mobile menu (`aria-expanded`, Escape closes and returns focus, closes on navigation) |
| `Hero.tsx`, `GraphIllustration.tsx` | official tagline; illustrative knowledge graph with the app's four understanding states (shape plus colour, so state is readable without colour) |
| `HowItWorks.tsx` | the eight-step loop in three stages, each step labelled with availability |
| `Showcase.tsx` | three illustrations (library, concept with source, companion with an honest "not covered" reply) |
| `Features.tsx` | eight capabilities, each labelled |
| `Evidence.tsx` | "Activity is not understanding": what is not used, what counts, the states, a sample bar with hatched "not yet assessed" |
| `Retention.tsx` | the review cycle, fully labelled In development, no intervals |
| `Audiences.tsx`, `FinalCta.tsx`, `Footer.tsx` | four audiences with no exam or country restriction; call to action; footer |
| `content.ts` | **single source of truth** for availability labels, nav links, loop steps, features, audiences and entry routes |
| `primitives.tsx`, `icons.tsx` | shared layout, chips, state glyphs; inline SVG icons (no icon dependency) |

**Design decisions**
- Built on the existing tokens (`app/globals.css`), `RecallMark`, `btnPrimary`/`btnSecondary`, Manrope and Source Sans 3. No new colours, fonts or dependencies. Light and dark both work because only tokens are used.
- `components/recallmap/shared.tsx` is deliberately **not imported**: it uses hooks without a `"use client"` directive, which could break a server component. The page re-implements the four state glyphs in `primitives.tsx` (same silhouettes).
- Honesty over spectacle: every illustration is captioned "Not a screenshot" and uses sample content; nothing is shown as a working product screen. No imagery files, no animations (hover transitions only), no external requests.
- Routes: primary CTA, "Sign in" and "Get started" all go to `/auth/login` (sign-up and sign-in are the same Google flow; `/auth/signup` only redirects). `/dashboard` is linked once, in the footer ("Open workspace"). `/onboarding` is not linked (it is reached after sign-in).
- No legal or contact links (none exist). The footer says the product is an early build.
- Section order follows the brief (loop first, then product). Nav order matches page order.

## 4. Files changed against the baseline

Additions and modifications (screenshots summarised: 21 PNG files under `docs/landing/screenshots/`):

    M	app/page.tsx
    A	components/landing/Audiences.tsx
    A	components/landing/Evidence.tsx
    A	components/landing/Features.tsx
    A	components/landing/FinalCta.tsx
    A	components/landing/Footer.tsx
    A	components/landing/GraphIllustration.tsx
    A	components/landing/Hero.tsx
    A	components/landing/HowItWorks.tsx
    A	components/landing/LandingNav.tsx
    A	components/landing/Retention.tsx
    A	components/landing/Showcase.tsx
    A	components/landing/content.ts
    A	components/landing/icons.tsx
    A	components/landing/primitives.tsx
    A	tests/landing-page.test.tsx
    A	tools/landing-preview/build.mjs
    A	tools/landing-preview/entry-client.jsx
    A	tools/landing-preview/entry-ssr.jsx
    A	tools/landing-preview/link-shim.jsx

**Dependencies introduced: none.** `package.json`, the lockfile, `drizzle/`, `src/`, `app/api/`, `proxy.ts`, `app/layout.tsx`, `app/globals.css` and every authenticated route are unchanged. Verify with `git diff c53fb40..HEAD --stat -- package.json package-lock.json src drizzle app/api app/layout.tsx app/globals.css proxy.ts` (expect no output).

## 5. How the page decides what to claim

Four labels (`AVAILABILITY` in `content.ts`): **In the app today**, **Early version**, **Preview, sample data**, **In development**. Only the first is unconditional. At the baseline: library and knowledge graph are live; the companion is early (extractive, no AI model); Progress, Gaps and History are preview (demo data); assessment, evidence, learner state, recommendations, retention and AI explanations are in development. Real learner material is never sent to any AI model, and AI concept extraction on real material is gated off (DR-18, DR-37); the page does **not** claim AI extraction. Full mapping: `CLAIMS_REGISTER.md`.

## 6. Verification summary (details in `VERIFICATION_REPORT.md`)

- **Static preview, Chromium, five widths, light and dark:** no overflow, no console or hydration errors, 19 links all valid, mobile menu and skip link work, contrast passes WCAG AA, claim-wording scan passes, 10 defects found and fixed.
- **Partial:** strict `tsc` on landing files with stubbed React and Next types; `check:docs` and `check:cycles` pass (limited scope).
- **NOT verified:** real Next.js build and runtime, `npm run typecheck`, `npm run lint`, `npm test` (including the new `tests/landing-page.test.tsx`), `npm run test:db`, `npm run test:e2e`, metadata output, Safari and Firefox, real devices, screen readers, performance.

## 7. Resume checklist (first thing to do with registry access)

1. Extract the ZIP (or clone the bundle: `git clone <bundle> RecallMap && git checkout landing-page`), then `npm ci`.
2. `npm run typecheck`, `npm run lint` (baseline: 0 errors, 1 warning; any increase is mine), `npm test` (baseline 426 unit and component tests, see the r1 README; expect 8 more from `tests/landing-page.test.tsx`).
3. Likely fix-ups: the test's use of `next/link` under jsdom; whether `toBeInTheDocument` matchers are registered; ESLint rules on the new files; any Tailwind class that the real compiler treats differently from the preview (e.g. `text-balance`, `text-pretty`, `max-[380px]` was removed already).
4. `npm run build`: confirm `/` is static, only `LandingNav` is a client component, metadata accepted.
5. `npm run dev`, open `/` at 1440, 820 and 390 widths and compare with `docs/landing/screenshots/`. Check signed-out and signed-in visits, the CTA targets, and that `proxy.ts` treats `/` as public.
6. `npm run test:db` and `npm run test:e2e` to confirm no regression (none expected: no server code changed).
7. Record the real numbers in `docs/landing/VERIFICATION_REPORT.md` and close KI-L1.

## 8. Phase B plan (not started)

Wait for the integrated B6 to B9 package from the main integration AI (order B6, B7, B9, B8). Then, without overwriting its files: verify its README, handoff, bundle, commit and manifest; diff its `app/page.tsx`, `lib/recallmap/nav.ts`, `app/dashboard/page.tsx`, `proxy.ts`, `app/layout.tsx` and `app/globals.css` against `c53fb40`; port the landing files onto it (the landing files import only `@/components/recallmap/RecallMark`, `@/components/recallmap/styles` and `@/utils/paths`; they do not import `lib/recallmap/state.ts`); re-verify every row in `CLAIMS_REGISTER.md` against the running application; update `content.ts` only for behaviour actually observed; rerun all checks; deliver ZIP, bundle, patches, checksums, manifest. The integrated application is the source of truth. If it changed the home route, the nav, the design tokens or the paths helper, adapt the landing page, not the application.

## 9. Known limitations

- Illustrations, not product screenshots (deferred L1). No share image or `metadataBase` (L2, KI-L3). No legal or contact links (L3). No analytics (L4).
- The four understanding-state names and descriptions in `Evidence.tsx` and `primitives.tsx` are copies of `STATE_META` (`lib/recallmap/state.ts`), not imports. If the app's wording changes (B7 may), update them.
- Availability text is hand-maintained and will go stale at integration (KI-L2).
- The sample graph and cards use invented example content (photosynthesis) and are captioned as samples.
- Sign-in with Google has never been run against real Google (project-wide, FEATURES.md); the page's CTA only leads to the existing sign-in route.
- Some wording uses British spelling ("organise", "personalised") to match the founder's usage; change in `content.ts` and the components if US spelling is preferred.
- Document ids: landing issues and deferrals use the `KI-L` and `L` prefixes so they cannot collide with the `KI-64+` and `39+` ids the B6 to B9 agents will take. The integration owner may renumber; keep the original ids in the changelog.

## 10. Evidence in this folder

`screenshots/` (21 PNG, static preview), `truth_scan.txt` (claim-wording scan output), `CLAIMS_REGISTER.md`, `VERIFICATION_REPORT.md`. Preview tooling: `tools/landing-preview/`.
