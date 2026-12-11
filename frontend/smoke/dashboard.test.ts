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

it("walks the journey: sign, pay twice, freeze, and a payment is refused for the freeze only", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  await page.goto(url, { waitUntil: "load" });
  await page.getByText("Demo mode").first().waitFor({ timeout: 30_000 });
  await page.getByRole("region", { name: "How to try AgentSpend" }).waitFor();

  await page.getByRole("button", { name: "Supplier tool" }).click();
  await page
    .getByRole("button", { name: /Use demo supplier Northwind/ })
    .click();
  const number = page.getByLabel("Invoice number");
  expect(await number.inputValue()).toBe("3");

  // A generated key must not block the demo supplier buttons (headless dialogs answer no).
  await page.getByRole("button", { name: /^Generate a (new )?key$/ }).click();
  const publicKey = page.locator("dd.mono");
  const generated = await publicKey.innerText();
  await page.getByRole("button", { name: /Use demo supplier Atlas/ }).click();
  expect(await publicKey.innerText()).not.toBe(generated);
  await page
    .getByRole("button", { name: /Use demo supplier Northwind/ })
    .click();
  await page.getByText("Using demo supplier Northwind Cloud.").waitFor();
  expect(await number.inputValue()).toBe("3");

  const signAndPay = async (amount: string) => {
    await page.getByLabel("Amount").first().fill(amount);
    await page.getByLabel("What it is for").first().fill("GPU hours");
    await page.getByRole("button", { name: "Sign invoice" }).click();
    await page.getByLabel("Signed invoice JSON").waitFor();
    await page.getByRole("button", { name: "Submit as the agent" }).click();
  };

  await signAndPay("50");
  await page.getByText(/Paid 50 ADA to Northwind Cloud, invoice #3/).waitFor();
  expect(await number.inputValue()).toBe("4");

  // The replay attack is one click, and the account refuses it.
  await page
    .getByRole("button", { name: /Submit the same invoice again/ })
    .click();
  await page.getByText("The account refused this invoice").waitFor();
  expect(await page.locator(".verdict.no li").allInnerTexts()).toEqual([
    "Invoice number was already used",
  ]);

  // A failed sign leaves nothing to submit.
  const payee = page.getByLabel("Pay to (address)");
  const goodPayee = await payee.inputValue();
  await payee.fill("addr_test1notanaddress");
  await page.getByRole("button", { name: "Sign invoice" }).click();
  await page.getByText("Pay to is not a valid address").waitFor();
  expect(await page.getByLabel("Signed invoice JSON").count()).toBe(0);
  expect(
    await page
      .getByRole("button", { name: "Submit as the agent" })
      .isDisabled(),
  ).toBe(true);
  await payee.fill(goodPayee);

  await signAndPay("20");
  await page.getByText(/Paid 20 ADA to Northwind Cloud, invoice #4/).waitFor();
  expect(await number.inputValue()).toBe("5");

  await page.getByRole("button", { name: "Account", exact: true }).click();
  const slot = page.locator(".notice-slot");
  const slotHeight = (await slot.boundingBox())?.height;
  await page.getByRole("button", { name: "Freeze account" }).click();
  await page.getByText("Frozen", { exact: true }).waitFor();
  await page.getByText("Freeze: done").waitFor();
  expect((await slot.boundingBox())?.height).toBe(slotHeight);

  await page.getByRole("button", { name: "Supplier tool" }).click();
  expect(await number.inputValue()).toBe("5");
  await signAndPay("20");
  const refusal = page.locator(".verdict.no li");
  await refusal.first().waitFor();
  expect(await refusal.allInnerTexts()).toEqual(["Account is frozen"]);

  await page.getByRole("button", { name: "Agent activity" }).click();
  await page
    .locator(".feed-item.paid")
    .filter({ hasText: /20 ADA to Northwind Cloud, invoice #4/ })
    .waitFor({ timeout: 10_000 });
  expect(await page.locator(".feed-item.refused").count()).toBe(2);
  expect(await page.locator(".feed-item.seeded").count()).toBe(2);

  expect(problems).toEqual([]);
});

it("fits a 390 px screen on every tab", async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const tab of [
    "Account",
    "Suppliers",
    "Payments",
    "Agent activity",
    "Supplier tool",
  ]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    const wide = await page.evaluate(() => {
      const scrolls = (el: Element | null): boolean => {
        for (let p = el; p; p = p.parentElement) {
          if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX))
            return true;
        }
        return false;
      };
      return [...document.querySelectorAll("main *, header *")]
        .filter(
          (el) =>
            el.getBoundingClientRect().right > window.innerWidth + 1 &&
            !scrolls(el),
        )
        .map((el) => `${el.tagName}.${el.className}`);
    });
    expect(wide, tab).toEqual([]);
    const tabs = await page
      .locator(".tabs button")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
    for (const box of tabs) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(390);
    }
  }

  await page.getByRole("button", { name: "Payments", exact: true }).click();
  const receipt = await page
    .getByText(/demo, no receipt/)
    .first()
    .boundingBox();
  expect(receipt?.x).toBeGreaterThanOrEqual(0);
  expect((receipt?.x ?? 0) + (receipt?.width ?? 0)).toBeLessThanOrEqual(390);
});
