/* eslint-disable */
// STATIC PREVIEW BUILDER (not part of the Next.js app). Renders app/page.tsx with react-dom/server, hydrates it in a browser
// bundle, and compiles the real Tailwind 4 classes with the project's own tokens (app/globals.css).
// It exists only because the authoring sandbox had no registry access (no Next.js). It is NOT the Next.js build.
// Usage: NODE_PATH=<dir with react, react-dom, esbuild, tailwindcss> node tools/landing-preview/build.mjs <outDir>
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../..");
const out = path.resolve(process.argv[2] ?? "preview-out");
const tools = process.env.TOOLS_DIR ?? "/opt/npm-tools";
const req = createRequire(tools + "/");
const esbuild = req("esbuild");
const tw = req("tailwindcss");
fs.mkdirSync(out, { recursive: true });

const shim = {
  name: "shim",
  setup(b) {
    b.onResolve({ filter: /^next\/link$/ }, () => ({ path: path.join(import.meta.dirname, "link-shim.jsx") }));
    b.onResolve({ filter: /^@\// }, (a) => {
      const base = path.join(root, a.path.slice(2));
      for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) return { path: base + ext };
      throw new Error("unresolved " + a.path);
    });
  },
};
const common = { bundle: true, jsx: "automatic", plugins: [shim], nodePaths: [path.join(tools, "node_modules"), "/home/claude/.npm-global/lib/node_modules"], logLevel: "error", define: { "process.env.NODE_ENV": '"production"' } };
await esbuild.build({ ...common, entryPoints: [path.join(import.meta.dirname, "entry-ssr.jsx")], platform: "node", format: "cjs", outfile: path.join(out, "ssr.cjs"), external: [] });
await esbuild.build({ ...common, entryPoints: [path.join(import.meta.dirname, "entry-client.jsx")], platform: "browser", format: "iife", outfile: path.join(out, "client.js"), minify: true });

// Tailwind: compile with the same version the project pins (4.3.3), scanning the landing sources for class candidates.
let css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8")
  .replace('@import "tw-animate-css";', "").replace('@import "shadcn/tailwind.css";', "");
css += `
@font-face{font-family:"Manrope";src:url(fonts/manrope.woff2) format("woff2");font-weight:200 800;font-display:swap}
@font-face{font-family:"Source Sans 3";src:url(fonts/source-sans.woff2) format("woff2");font-weight:200 900;font-display:swap}
:root{--font-manrope:"Manrope";--font-source-sans:"Source Sans 3";--font-jetbrains:ui-monospace}`;
fs.mkdirSync(path.join(out, "fonts"), { recursive: true });
fs.copyFileSync(path.join(root, "app/fonts/manrope-latin-wght-normal.woff2"), path.join(out, "fonts/manrope.woff2"));
fs.copyFileSync(path.join(root, "app/fonts/source-sans-3-latin-wght-normal.woff2"), path.join(out, "fonts/source-sans.woff2"));
const cands = new Set();
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(tsx|ts)$/.test(f.name)) for (const t of fs.readFileSync(p, "utf8").split(/[\s"'`{}()<>,;=]+/)) if (t) cands.add(t); } };
walk(path.join(root, "components/landing")); walk(path.join(root, "components/recallmap")); cands.add("app/page.tsx");
for (const t of fs.readFileSync(path.join(root, "app/page.tsx"), "utf8").split(/[\s"'`{}()<>,;=]+/)) cands.add(t);
const twDir = path.join(tools, "node_modules/tailwindcss");
const compiler = await tw.compile(css, {
  base: root,
  loadStylesheet: async (id, base) => {
    const file = id === "tailwindcss" ? path.join(twDir, "index.css") : id.startsWith("tailwindcss/") ? path.join(twDir, id.slice(12) + (id.endsWith(".css") ? "" : ".css")) : path.resolve(base, id);
    return { path: file, base: path.dirname(file), content: fs.readFileSync(file, "utf8") };
  },
});
fs.writeFileSync(path.join(out, "styles.css"), compiler.build([...cands]));

const { render } = req(path.join(out, "ssr.cjs"));
const body = render();
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html><html lang="en" class="h-full antialiased"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>RecallMap: Understand more. Remember what matters. (STATIC PREVIEW)</title><link rel="stylesheet" href="styles.css"></head><body class="min-h-full flex flex-col"><div id="root" style="display:contents">${body}</div><script src="client.js"></script></body></html>`);
console.log("preview built:", out, "css bytes", fs.statSync(path.join(out, "styles.css")).size);
