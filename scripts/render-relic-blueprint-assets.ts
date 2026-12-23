// Render every static Relic Blueprint image the emailed invoices and
// proposals need. Email clients strip @font-face, so we ship pixels instead
// of relying on the font to load. Writes:
//
//   public/brand/relic/wordmark.png       — "RELIC" + tagline
//   public/brand/relic/invoice-label.png  — the word "Invoice" in white
//   public/brand/relic/proposal-label.png — the word "Proposal" in white
//
// Re-run this when the design changes:
//
//   PUPPETEER_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//     npx tsx scripts/render-relic-blueprint-assets.ts
//
// Uses the project's existing puppeteer-core + @sparticuz/chromium pair.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

interface Asset {
  outFile: string;
  // Logical CSS dimensions of the rendered element.
  w: number;
  h: number;
  // The element's inner HTML + its own style block. body.background is
  // always transparent (so the PNG can sit on any color).
  innerHtml: string;
  cssExtra?: string;
}

const fontDir = path.join(process.cwd(), "public/fonts/relic-blueprint");
const regular = fs.readFileSync(path.join(fontDir, "RelicBlueprint-Regular.woff2")).toString("base64");
const bold = fs.readFileSync(path.join(fontDir, "RelicBlueprint-Bold.woff2")).toString("base64");

const SHARED_CSS = `
@font-face { font-family: "Relic Blueprint"; src: url(data:font/woff2;base64,${regular}) format("woff2"); font-weight: 400; font-style: normal; font-display: block; }
@font-face { font-family: "Relic Blueprint"; src: url(data:font/woff2;base64,${bold}) format("woff2"); font-weight: 700; font-style: normal; font-display: block; }
html, body { margin: 0; padding: 0; background: transparent; }
`;

const ASSETS: Asset[] = [
  {
    // Shield-side wordmark: "RELIC" + tagline in bronze-document ink.
    // Compact so the identity row leaves real breathing room before the
    // right-aligned address block.
    outFile: "public/brand/relic/wordmark.png",
    w: 304,
    h: 46,
    innerHtml: `
      <div class="relic">RELIC</div>
      <div class="tag">Architectural Furnishings &amp; Objects</div>`,
    cssExtra: `
      #target { font-family: "Relic Blueprint", monospace; color: #1a1a17; display: flex; flex-direction: column; justify-content: center; }
      .relic { font-weight: 700; font-size: 26px; line-height: 1; letter-spacing: 0.04em; }
      .tag { font-weight: 400; font-size: 11px; margin-top: 5px; letter-spacing: 0.07em; color: #6b6a63; white-space: nowrap; }`,
  },
  {
    // Title-bar word "Invoice" — white Blueprint on transparent; sits on
    // the bronze title bar in emailed invoices. Blueprint renders caps-only
    // so this reads INVOICE even though the HTML says Invoice.
    outFile: "public/brand/relic/invoice-label.png",
    w: 180,
    h: 32,
    innerHtml: `<div class="label">Invoice</div>`,
    cssExtra: `
      #target { font-family: "Relic Blueprint", monospace; color: #ffffff; display: flex; align-items: center; }
      .label { font-weight: 700; font-size: 22px; line-height: 1; letter-spacing: 0.04em; }`,
  },
  {
    // Title-bar word "Proposal" — same treatment for proposals.
    outFile: "public/brand/relic/proposal-label.png",
    w: 200,
    h: 32,
    innerHtml: `<div class="label">Proposal</div>`,
    cssExtra: `
      #target { font-family: "Relic Blueprint", monospace; color: #ffffff; display: flex; align-items: center; }
      .label { font-weight: 700; font-size: 22px; line-height: 1; letter-spacing: 0.04em; }`,
  },
  // All bronze-bar section labels — Blueprint white on transparent. The
  // canvas is generously wide so no label gets clipped; the <img>
  // consumer displays at the label's natural width.
  ...(
    [
      { slug: "section-project", label: "Project" },
      { slug: "section-project-highlights", label: "Project highlights" },
      { slug: "section-scope-of-work", label: "Scope of work" },
      { slug: "section-final-drawing", label: "Final drawing" },
      { slug: "section-project-images", label: "Project images" },
      { slug: "section-reference-notes", label: "Reference notes" },
      { slug: "section-schedule", label: "Schedule" },
      { slug: "section-attachments", label: "Attachments" },
      { slug: "section-investment", label: "Investment" },
      { slug: "section-gallery", label: "Gallery" },
      { slug: "whats-included-label", label: "What&rsquo;s Included" },
    ] as const
  ).map(({ slug, label }) => ({
    outFile: `public/brand/relic/${slug}.png`,
    w: 320,
    h: 24,
    innerHtml: `<div class="label">${label}</div>`,
    cssExtra: `
      #target { font-family: "Relic Blueprint", monospace; color: #ffffff; display: flex; align-items: center; }
      .label { font-weight: 700; font-size: 15px; line-height: 1; letter-spacing: 0.1em; white-space: nowrap; }`,
  })),
];

async function main() {
  const localChrome = process.env.PUPPETEER_EXECUTABLE_PATH;
  const executablePath = localChrome || await chromium.executablePath();
  const browser = await puppeteer.launch({
    args: localChrome ? [] : chromium.args,
    executablePath,
    headless: true,
  });

  try {
    const page = await browser.newPage();
    for (const asset of ASSETS) {
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        ${SHARED_CSS}
        #target { width: ${asset.w}px; height: ${asset.h}px; box-sizing: border-box; }
        ${asset.cssExtra || ""}
      </style></head><body>
        <div id="target">${asset.innerHtml}</div>
      </body></html>`;

      await page.setViewport({ width: asset.w, height: asset.h, deviceScaleFactor: 3 });
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<void> } }).fonts.ready);
      const el = await page.$("#target");
      if (!el) throw new Error("target not found");
      const png = await el.screenshot({ type: "png", omitBackground: true });
      const out = path.join(process.cwd(), asset.outFile);
      fs.writeFileSync(out, png);
      console.log(`wrote ${out} (${(png as Buffer).length} bytes)`);
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
