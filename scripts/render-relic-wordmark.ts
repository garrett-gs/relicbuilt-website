// Render the RELIC wordmark + tagline in Relic Blueprint to a PNG that the
// emailed invoices/proposals embed as a static asset (email clients strip
// @font-face, so the live Blueprint font never arrives for the client — we
// ship pixels instead). Writes public/brand/relic/wordmark.png. Re-run this
// when the wordmark design changes:
//
//   PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//     npx tsx scripts/render-relic-wordmark.ts
//
// Uses the project's existing puppeteer-core + @sparticuz/chromium pair.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

async function main() {
  const fontDir = path.join(process.cwd(), "public/fonts/relic-blueprint");
  const regular = fs.readFileSync(path.join(fontDir, "RelicBlueprint-Regular.woff2")).toString("base64");
  const bold = fs.readFileSync(path.join(fontDir, "RelicBlueprint-Bold.woff2")).toString("base64");

  // Layout mirrors the HTML identity row. Render crisp at deviceScaleFactor=3
  // so retina email clients get a sharp image at display size.
  const w = 360;
  const h = 58;

  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "Relic Blueprint"; src: url(data:font/woff2;base64,${regular}) format("woff2"); font-weight: 400; font-style: normal; font-display: block; }
    @font-face { font-family: "Relic Blueprint"; src: url(data:font/woff2;base64,${bold}) format("woff2"); font-weight: 700; font-style: normal; font-display: block; }
    html, body { margin: 0; padding: 0; background: transparent; }
    #target {
      width: ${w}px;
      height: ${h}px;
      padding: 0;
      box-sizing: border-box;
      font-family: "Relic Blueprint", monospace;
      color: #1a1a17;
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .relic { font-weight: 700; font-size: 34px; line-height: 1; letter-spacing: 0.04em; }
    .tag { font-weight: 400; font-size: 12px; margin-top: 6px; letter-spacing: 0.08em; color: #6b6a63; white-space: nowrap; }
  </style></head><body>
    <div id="target">
      <div class="relic">RELIC</div>
      <div class="tag">Architectural Furnishings &amp; Objects</div>
    </div>
  </body></html>`;

  const localChrome = process.env.PUPPETEER_EXECUTABLE_PATH;
  const executablePath = localChrome || await chromium.executablePath();
  const browser = await puppeteer.launch({
    args: localChrome ? [] : chromium.args,
    executablePath,
    headless: true,
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 3 });
    await page.setContent(html, { waitUntil: "load" });
    // Make sure the Blueprint font actually loaded before we snap.
    await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<void> } }).fonts.ready);
    const el = await page.$("#target");
    if (!el) throw new Error("target not found");
    const png = await el.screenshot({ type: "png", omitBackground: true });
    const out = path.join(process.cwd(), "public/brand/relic/wordmark.png");
    fs.writeFileSync(out, png);
    console.log(`wrote ${out} (${(png as Buffer).length} bytes)`);
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
