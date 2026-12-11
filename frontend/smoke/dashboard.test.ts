import { chromium, type Browser, type Page } from "playwright";
import { preview, type PreviewServer } from "vite";

// Loads the production build (run "vite build" first) in headless Chromium and walks the demo journey.
let server: PreviewServer;
let browser: Browser;
let page: Page;
const problems: string[] = [];

beforeAll(async () => {
  server = await preview({ preview: { port: 0, host: "127.0.0.1" } });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console.error: ${m.text()}`);
  });
});

afterAll(async () => {
  await browser.close();
  await server.close();
});

it("signs an invoice, checks it and shows it in the activity feed", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  await page.goto(url, { waitUntil: "load" });
  await page.getByText("Demo mode").first().waitFor({ timeout: 30_000 });

  await page.getByRole("button", { name: "Supplier tool" }).click();
  await page
    .getByRole("button", { name: /Use demo supplier Northwind/ })
    .click();
  await page.getByLabel("Amount").first().fill("50");
  await page.getByLabel("What it is for").first().fill("GPU hours");
  await page.getByRole("button", { name: "Sign invoice" }).click();
  await page.getByLabel("Signed invoice JSON").waitFor();
  await page.getByRole("button", { name: "Check against the account" }).click();
  const verdict = page.locator(".verdict");
  await verdict.waitFor();
  expect(await verdict.innerText()).not.toMatch(/refus/i);
  await page.getByRole("button", { name: "Submit as the agent" }).click();

  await page.getByRole("button", { name: "Agent activity" }).click();
  await page
    .locator(".feed-item.paid")
    .filter({ hasText: /50 ADA to Northwind Cloud, invoice #3/ })
    .waitFor({ timeout: 10_000 });

  expect(problems).toEqual([]);
});
