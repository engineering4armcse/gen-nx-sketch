// Builds one offline HTML file: node public/potongan3d/build-single.mjs <out.html>
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const r = p => readFileSync(join(here, p), "utf8");
let html = r("index.html");
const inline = (src, code) => { html = html.replace(`<script src="${src}"></script>`, () => `<script>\n${code.replace(/<\/script/gi, "<\\/script")}\n</script>`); };
inline("../vendor/three.min.js", r("../vendor/three.min.js"));
inline("../vendor/OrbitControls.js", r("../vendor/OrbitControls.js"));
for (const f of ["template.js", "core.js", "app.js"]) inline(f, r(f));
html = html.replace(/@font-face[^\n]*\n/g, "").replace('<link rel="icon" href="../logo.svg">', "");
writeFileSync(process.argv[2] || "Potongan3D.html", html);
console.log("written", html.length);
