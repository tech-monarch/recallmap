# Landing static preview (authoring aid, not part of the app)

Renders `app/page.tsx` outside Next.js so the landing page could be inspected in a real browser when the authoring sandbox had no registry access. It is **not** the Next.js build and is not run by any npm script. Do not treat its screenshots as proof that `next build` works.

`build.mjs` bundles the page with esbuild, server-renders it with `react-dom/server`, compiles the real Tailwind 4 classes with `app/globals.css`, and writes `index.html`, `styles.css`, `client.js` and fonts to the output directory. `link-shim.jsx` stands in for `next/link`.

```
TOOLS_DIR=<dir whose node_modules contains esbuild and tailwindcss> \
NODE_PATH=<dir containing react and react-dom> \
node tools/landing-preview/build.mjs ./preview-out
```
It can be deleted once the real build is verified; nothing else depends on it.
