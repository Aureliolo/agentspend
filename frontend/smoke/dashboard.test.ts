import { writeFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { snapshotFixture } from "../src/lib/snapshot-fixture";
import { preview, type PreviewServer } from "vite";

// Loads the production build (run "vite build" first) in headless Chromium and walks the demo journey.
let server: PreviewServer;
let browser: Browser;
let page: Page;
const problems: string[] = [];

beforeAll(async () => {
  // The Pages build writes this file from the chain. Here a saved one stands in.
  writeFileSync(
    new URL("../dist/live-snapshot.json", import.meta.url),
    await snapshotFixture(),
  );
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

const openView = async (p: Page, view: string) => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  if (!p.url().startsWith(url)) await p.goto(url, { waitUntil: "load" });
  await p
    .getByRole("button", { name: view, exact: true })
    .click({ timeout: 30_000 });
  await p.getByText("Demo mode").first().waitFor({ timeout: 30_000 });
};

/** Opens the attack tab of the Agent demo and the sign-by-hand disclosure, once. */
const openTool = async (p: Page) => {
  await p
    .getByRole("navigation", { name: "Sections" })
    .getByRole("button", { name: "Agent demo", exact: true })
    .click({ timeout: 30_000 });
  await p.getByRole("tab", { name: "Try an attack" }).click();
  const hand = p.locator("details", { hasText: "Advanced: sign by hand" });
  if (!(await hand.evaluate((el: HTMLDetailsElement) => el.open)))
    await p.getByText("Advanced: sign by hand").click();
};

const documentHeight = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollHeight);

it("walks the journey: sign, pay twice, freeze, and a payment is refused for the freeze only", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  await page.goto(url, { waitUntil: "load" });
  await openView(page, "Overview");
  await page
    .getByRole("button", {
      name: "View the real preprod account (read-only snapshot)",
    })
    .waitFor();

  await openTool(page);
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
    await page.getByLabel("Signed invoice JSON").waitFor({ state: "attached" });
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
    "This invoice number was already paid, or is older than one that was.",
  ]);

  // A failed sign leaves nothing to submit.
  const payee = page.getByLabel("Pay to (address)");
  const goodPayee = await payee.inputValue();
  await payee.fill("addr_test1notanaddress");
  await page.getByRole("button", { name: "Sign invoice" }).click();
  await page.getByText("Pay to is not a valid address").waitFor();
  expect(await page.getByLabel("Signed invoice JSON").count()).toBe(0);
  expect(
    await page.getByRole("button", { name: "Submit as the agent" }).count(),
  ).toBe(0);
  await payee.fill(goodPayee);

  await signAndPay("20");
  await page.getByText(/Paid 20 ADA to Northwind Cloud, invoice #4/).waitFor();
  expect(await number.inputValue()).toBe("5");

  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const slot = page.locator(".notice-slot");
  await page.getByRole("button", { name: "Freeze account" }).click();
  await page
    .locator(".sidebar .account-status", { hasText: "Frozen" })
    .waitFor();
  await page.getByText("Account frozen").waitFor();
  // The notice sits in the page's flow, above the content, so it never covers a figure.
  expect(await slot.evaluate((el) => getComputedStyle(el).position)).toBe(
    "sticky",
  );
  expect((await slot.boundingBox())?.y).toBeLessThan(
    (await page.getByRole("heading", { name: "Recent activity" }).boundingBox())
      ?.y ?? 0,
  );
  await page
    .getByText("Account frozen")
    .waitFor({ state: "detached", timeout: 10_000 });

  await openTool(page);
  expect(await number.inputValue()).toBe("5");
  await signAndPay("20");
  const refusal = page.locator(".verdict.no li");
  await refusal.first().waitFor();
  expect(await refusal.allInnerTexts()).toEqual([
    "The owner has frozen the account.",
  ]);

  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page
    .locator(".feed-item.paid")
    .filter({ hasText: /Northwind Cloud/ })
    .filter({ hasText: /#4/ })
    .filter({ hasText: /20 ADA/ })
    .waitFor({ timeout: 10_000 });
  expect(await page.locator(".feed-item.refused").count()).toBe(5);
  expect(await page.locator(".feed-item.seeded").count()).toBe(6);

  expect(problems).toEqual([]);
});

const freshDemo = async (): Promise<Page> => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const fresh = await browser.newPage();
  await fresh.goto(url, { waitUntil: "load" });
  await openView(fresh, "Agent demo");
  await openTool(fresh);
  await fresh
    .getByRole("button", { name: /Use demo supplier Northwind/ })
    .click();
  return fresh;
};

const signAndSubmit = async (p: Page, amount: string) => {
  await p.getByLabel("Amount").first().fill(amount);
  await p.getByRole("button", { name: "Sign invoice" }).click();
  await p.getByLabel("Signed invoice JSON").waitFor({ state: "attached" });
  await p.getByRole("button", { name: "Submit as the agent" }).click();
};

it("plays the try-it story from the first screen and shows the refusals", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const p = await browser.newPage();
  await p.goto(url, { waitUntil: "load" });
  await p
    .getByRole("button", { name: "Play the story" })
    .click({ timeout: 30_000 });
  await p.getByRole("button", { name: "Skip ahead" }).click();
  await p.locator(".story-card.paid").first().waitFor();
  expect(await p.locator(".story-card").count()).toBe(9);
  expect(await p.locator(".story-card.pending").count()).toBe(0);
  expect(await p.locator(".story-card.paid").count()).toBe(2);
  expect(
    await p.locator(".story-card.refused .verdict-line").allInnerTexts(),
  ).toEqual([
    "Refused. This invoice number was already paid, or is older than one that was.",
    "Refused. The supplier is not on the owner's approved list.",
    "Refused. The amount is above what the owner allows this supplier per invoice.",
    "Refused. The amount needs the owner to co-sign, which the agent cannot do.",
    "Refused. The owner has frozen the account.",
  ]);
  await p.close();
});

it("runs the story's bills on the compiled validators and sees them refuse", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto(url, { waitUntil: "load" });
  await p
    .getByRole("button", { name: "Agent demo", exact: true })
    .click({ timeout: 30_000 });
  await p.getByRole("tab", { name: "Real validators" }).click();
  await p.getByRole("button", { name: "Run the validators" }).click();
  await p
    .getByText(/Built and accepted, in/)
    .first()
    .waitFor({ timeout: 120_000 });
  await p
    .getByText(/Refused by the \w+ validator, in/)
    .first()
    .waitFor({ timeout: 120_000 });
  await p
    .getByText("Pay a bill that takes the day past its cap: 600 ADA")
    .waitFor();
  expect(await documentHeight(p)).toBeLessThanOrEqual(800);

  // The results stay while the visitor looks at another view.
  await p.getByRole("button", { name: "Overview", exact: true }).click();
  await p.getByRole("button", { name: "Agent demo", exact: true }).click();
  await p
    .getByText(/Refused by the \w+ validator, in/)
    .first()
    .waitFor({ timeout: 5_000 });
  await p.close();
});

it("shows the story's waiting rows before play and never scrolls sideways on a phone", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(url, { waitUntil: "load" });
  await p
    .getByRole("button", { name: "Play the story" })
    .waitFor({ timeout: 30_000 });
  expect(await p.locator(".story-card.pending").count()).toBe(9);
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await p.close();
});

it("shows one refusal, in the verdict and once in the feed", async () => {
  const p = await freshDemo();
  await signAndSubmit(p, "700");
  const reasons = p.locator(".verdict.no li");
  await reasons.first().waitFor();
  expect(await reasons.allInnerTexts()).toEqual([
    "The amount is above what the owner allows this supplier per invoice.",
  ]);
  await p.getByRole("button", { name: "Bills", exact: true }).click();
  expect(await p.locator(".feed-item.refused").count()).toBe(4);
  await p.close();
});

it("asks for the owner's co-signature above the co-sign limit", async () => {
  const p = await freshDemo();
  await signAndSubmit(p, "150");
  const reasons = p.locator(".verdict.no li");
  await reasons.first().waitFor();
  expect(await reasons.count()).toBe(1);
  expect(await reasons.first().innerText()).toMatch(/co-sign/i);
  await p.getByLabel(/Also sign as the owner/).check();
  await p.getByRole("button", { name: "Submit as the agent" }).click();
  await p.getByText(/Paid 150 ADA to Northwind Cloud/).waitFor();
  await p.close();
});

it("fits a 390 px screen on every tab", async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  for (const tab of [
    "Overview",
    "Suppliers",
    "Bills",
    "Settings",
    "Agent demo",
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
      return [...document.querySelectorAll("main *, header *, aside *")]
        .filter(
          (el) =>
            el.getBoundingClientRect().right > window.innerWidth + 1 &&
            !scrolls(el),
        )
        .map((el) => `${el.tagName}.${el.className}`);
    });
    expect(wide, tab).toEqual([]);
    // The sidebar wraps onto more rows, so every item is on screen without scrolling.
    const edges = await page.locator(".sidebar nav button").evaluateAll((els) =>
      els.map((el) => {
        const b = el.getBoundingClientRect();
        return [b.left, b.right];
      }),
    );
    for (const [left, right] of edges) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(390);
    }
  }
});

it.each([
  [1440, 900],
  [1280, 800],
])("fits every view in one screen at %i x %i", async (width, height) => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const p = await browser.newPage({ viewport: { width, height } });
  const nav = p.getByRole("navigation", { name: "Sections" });
  // The agent server adds this tag to the shell it serves, so measure the hosted page.
  await p.route(url, async (route) => {
    const res = await route.fetch();
    const html = (await res.text()).replace(
      "</head>",
      '<meta name="agent-connect" content="/connect"></head>',
    );
    await route.fulfill({ response: res, body: html });
  });
  const tall: string[] = [];
  const measure = async (mode: string, view: string) => {
    await nav.getByRole("button", { name: view, exact: true }).click();
    await p.locator(".sidebar .account-status").waitFor({ timeout: 30_000 });
    if (view === "Agent demo")
      for (const tab of ["Story", "Try an attack", "Real validators"]) {
        await p.getByRole("tab", { name: tab }).click();
        if ((await documentHeight(p)) > height)
          tall.push(`${mode} ${view} ${tab}`);
      }
    else if ((await documentHeight(p)) > height) tall.push(`${mode} ${view}`);
  };
  await p.goto(url, { waitUntil: "load" });
  await p
    .getByRole("button", { name: "Play the story" })
    .click({ timeout: 30_000 });
  await p.getByRole("button", { name: "Skip ahead" }).click();
  await expect
    .poll(() =>
      p
        .getByRole("link", { name: "Connect an agent to this demo" })
        .isVisible(),
    )
    .toBe(true);
  if (height >= 900)
    expect(
      await p
        .locator(".story-cards")
        .evaluate((el) => el.scrollHeight - el.clientHeight),
      "story step list scroll",
    ).toBeLessThanOrEqual(1);
  for (const view of [
    "Agent demo",
    "Overview",
    "Bills",
    "Suppliers",
    "Settings",
  ])
    await measure("demo", view);
  // The tallest states: the sign panel open, a supplier open in its drawer, a frozen account.
  await openTool(p);
  await p.getByRole("button", { name: /Use demo supplier Northwind/ }).click();
  await p.getByLabel("Amount").first().fill("50");
  const sign = p.getByRole("button", { name: "Sign invoice" });
  // With the panel open the button is on screen, not behind an inner scroll.
  const box = await sign.boundingBox();
  if (height >= 900)
    expect(
      (box?.y ?? height) + (box?.height ?? 0),
      "Sign invoice",
    ).toBeLessThanOrEqual(height);
  await sign.click();
  await p.getByLabel("Signed invoice JSON").waitFor({ state: "attached" });
  if ((await documentHeight(p)) > height) tall.push("demo sign panel");
  await nav.getByRole("button", { name: "Suppliers", exact: true }).click();
  await p.getByRole("button", { name: "Northwind Cloud" }).click();
  await p.getByRole("dialog", { name: "Edit supplier" }).waitFor();
  await measure("demo", "Suppliers");
  await p.getByRole("button", { name: "Cancel" }).click();
  await nav.getByRole("button", { name: "Overview", exact: true }).click();
  await p.getByRole("button", { name: "Freeze account" }).click();
  await p.locator(".sidebar .account-status", { hasText: "Frozen" }).waitFor();
  for (const view of ["Overview", "Bills", "Settings"])
    await measure("frozen", view);
  await p
    .getByRole("button", {
      name: "View the real preprod account (read-only snapshot)",
    })
    .click();
  for (const view of ["Overview", "Bills", "Suppliers", "Settings"])
    await measure("preprod", view);
  expect(tall).toEqual([]);

  await nav.getByRole("button", { name: "Bills", exact: true }).click();
  await p.getByRole("tab", { name: "Paid" }).click();
  const receipt = p.locator(".view:not([hidden]) td.receipt a").first();
  expect(
    await receipt.evaluate((el) => getComputedStyle(el).textDecorationLine),
  ).toBe("underline");

  // The snapshot's single-table pages use the full width of the page.
  for (const view of ["Bills", "Suppliers"]) {
    await nav.getByRole("button", { name: view, exact: true }).click();
    const [card, page] = await Promise.all([
      p.locator(".view:not([hidden]) .card").first().boundingBox(),
      p.locator("main").boundingBox(),
    ]);
    expect(card?.width, view).toBeGreaterThan((page?.width ?? 0) - 80);
  }
  await p.close();
});

it("keeps its heading sizes and reason bullets after the dashboard chunk and the Mesh styles load", async () => {
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error("preview server has no URL");
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto(url, { waitUntil: "load" });
  await p.getByRole("button", { name: "Overview", exact: true }).click();
  await p.locator(".sidebar .account-status").waitFor({ timeout: 30_000 });
  const style = (selector: string, prop: string) =>
    p
      .locator(selector)
      .first()
      .evaluate(
        (el, name) => getComputedStyle(el).getPropertyValue(name),
        prop,
      );
  expect(
    parseFloat(await style(".view:not([hidden]) .page-head h1", "font-size")),
  ).toBeGreaterThanOrEqual(24);
  expect(
    parseFloat(await style(".view:not([hidden]) .card-head h2", "font-size")),
  ).toBeGreaterThanOrEqual(15);

  await p.getByRole("button", { name: "Agent demo", exact: true }).click();
  expect(parseFloat(await style(".intro .card-head h2", "font-size"))).toBe(15);
  expect(await style(".story-card h3", "font-weight")).toBe("600");
  expect(await style(".story-cards", "list-style-type")).toBe("none");
  expect(await style(".intro p", "margin-bottom")).not.toBe("0px");

  await openTool(p);
  await p.getByRole("button", { name: "Over the cap, 700 ADA" }).click();
  await p.locator(".verdict.no li").first().waitFor();
  expect(await style(".verdict.no ul", "list-style-type")).toBe("disc");
  await p.close();
});
