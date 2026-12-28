// node test/ui-sheet.mjs out.png width file...   Puts several shots side by side for review.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import path from "node:path";
const [out, w, ...files] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
const p = await b.newPage({ viewport: { width: (Number(w) + 10) * files.length, height: 300 } });
await p.setContent(`<body style="margin:0;display:flex;gap:10px;background:#888;align-items:start">` + files.map((f) => `<img width=${w} src="data:image/png;base64,${readFileSync(path.join(import.meta.dirname, "shots", f + ".png")).toString("base64")}">`).join(""));
await p.screenshot({ path: out, fullPage: true });
await b.close();
