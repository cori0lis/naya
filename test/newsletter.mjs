import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { app } from "../server/http.mjs";
import { openStore } from "../server/store.mjs";

console.log("Naya newsletter controller", process.pid);
const endpoint = "https://api.sheetmonkey.io/form/NewsletterOfflineFixture";
const address = "sample@example.invalid";
const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: "block" };
const exporter = fileURLToPath(new URL("../server/export-letter.mjs", import.meta.url));

function exportLetter(url, directory) {
  return spawnSync(process.execPath, [exporter, directory], {
    env: { ...process.env, NAYA_LETTER_URL: url }, encoding: "utf8",
  });
}

test("newsletter preview and simulated live export stay isolated", async t => {
  const temp = await mkdtemp(join(tmpdir(), "naya-letter-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const directory = join(temp, "letter");
  for (const url of [
    "", "http://api.sheetmonkey.io/form/A", "https://api.sheetmonkey.io.evil.invalid/form/A",
    "https://user@api.sheetmonkey.io/form/A", "https://api.sheetmonkey.io/form/",
    endpoint + "/path", endpoint + "?x", endpoint + "#fragment", endpoint + "%2f", endpoint + "\n",
  ]) {
    const result = exportLetter(url, directory);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Set NAYA_LETTER_URL/);
  }
  const built = exportLetter(endpoint, directory);
  assert.equal(built.status, 0, built.stderr);
  assert.notEqual(exportLetter(endpoint, directory).status, 0, "must not overwrite an existing folder");
  const live = await readFile(join(directory, "index.html"), "utf8");
  assert.ok(live.includes("connect-src " + endpoint + "; form-action 'none'"));
  assert.doesNotMatch(live, /Mode test/);
  assert.match(live, /Google Sheets/);
  assert.match(live, /Désinscription/);

  const store = openStore(":memory:");
  t.after(() => store.close());
  const server = app(store);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  try {
    for (const javaScriptEnabled of [false, true]) {
      const page = await browser.newPage({ ...mobile, javaScriptEnabled });
      page.setDefaultTimeout(4000);
      const requests = [];
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setDisabledImageTypes", { imageTypes: ["avif"] });
      await page.route("**/*", route => {
        const request = route.request();
        const url = new URL(request.url());
        requests.push(url.href);
        if (url.origin === origin && request.method() === "GET") return route.continue();
        return route.abort();
      });
      const res = await page.goto(origin + "/lettre.html", { waitUntil: "networkidle" });
      assert.match(res.headers()["content-security-policy"], /form-action 'none'/);
      assert.match(await page.locator("meta[http-equiv]").getAttribute("content"), /connect-src 'none'; form-action 'none'/);
      assert.equal(await page.locator("[data-subscribe]").count(), 0);
      assert.match(await page.locator("#privacy-summary").innerText(), /Mode test/);
      assert.ok(requests.every(url => new URL(url).origin === origin));
      assert.equal(requests.filter(url => /wide-|naya-\d|chien-voiture/.test(url)).length, 1);
      const image = await page.locator(".scene img").evaluate(async el => {
        await el.decode();
        const resource = performance.getEntriesByName(el.currentSrc)[0];
        return {
          src: new URL(el.currentSrc).pathname, bytes: resource.encodedBodySize,
          ratio: el.naturalWidth / el.naturalHeight, displayed: el.width / el.height,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.equal(image.src, "/assets/img/wide-720.webp");
      assert.ok(image.bytes > 0 && image.bytes < 40000);
      assert.ok(Math.abs(image.ratio - image.displayed) < 0.02);
      assert.equal(image.overflow, 0);
      assert.match(await page.locator("#slogan").textContent(), /Naya, when you care/);
      t.diagnostic("Preview scripts " + javaScriptEnabled + " · " + image.src + " · " + image.bytes + " bytes");
      requests.length = 0;
      const field = page.locator("#email");
      const button = page.locator("button");
      assert.equal(await button.isDisabled(), !javaScriptEnabled);
      await field.fill(address);
      await field.press("Enter");
      if (javaScriptEnabled) {
        await button.press("Enter");
        assert.match(await page.getByRole("status").innerText(), /aucune adresse envoyée/);
      } else {
        // Also try a direct form submission. The policy must stop the POST.
        await page.locator("form").evaluate(form => form.requestSubmit());
      }
      await page.waitForLoadState("networkidle");
      assert.deepEqual(requests, []);
      assert.equal(await field.inputValue(), address);
      await page.close();
    }

    const page = await browser.newPage({ ...mobile, viewport: { width: 1280, height: 844 } });
    page.setDefaultTimeout(4500);
    const unexpected = [], submissions = [];
    let release, lateFinished;
    const delay = new Promise(resolve => { release = resolve; });
    const completed = new Promise(resolve => { lateFinished = resolve; });
    // Serve only the newly exported files. Even the fake form URL never leaves the browser.
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin && request.method() === "GET") {
        if (url.pathname === "/letter/") return route.fulfill({ path: join(directory, "index.html") });
        if (/^\/letter\/assets\/(css|js|img)\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {
          return route.fulfill({ path: join(directory, url.pathname.slice("/letter/".length)) });
        }
      }
      if (url.href !== endpoint || request.method() !== "POST") {
        unexpected.push(request.url());
        return route.abort();
      }
      const payload = new Response(request.postDataBuffer(), {
        headers: { "content-type": request.headers()["content-type"] },
      });
      const attempt = submissions.push([...(await payload.formData()).entries()]);
      const reply = status => route.fulfill({
        status, headers: { "Access-Control-Allow-Origin": origin }, body: "",
      });
      if (attempt === 1) return reply(422);
      if (attempt === 2) return reply(503);
      if (attempt === 3) {
        await delay;
        try {
          await reply(200);
        } finally {
          lateFinished();
        }
        return;
      }
      return reply(200);
    });

    try {
      await page.goto(origin + "/letter/");
      assert.match(await page.locator(".scene img").evaluate(el => el.currentSrc), /\/naya-\d+\.avif/);
      await page.locator('#privacy-summary a').press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.id), "confidentialite");
      await page.evaluate(() => {
        window.messages = [];
        for (const region of document.querySelectorAll('[role="alert"], [role="status"]')) {
          new MutationObserver(() => {
            if (region.textContent) window.messages.push(region.textContent);
          }).observe(region, { childList: true, characterData: true, subtree: true });
        }
      });
      const field = page.locator("#email");
      const error = page.getByRole("alert");
      const button = page.locator("button");
      await field.fill("invalid");
      await field.press("Enter");
      assert.match(await error.innerText(), /Utilisez une adresse au format/);
      assert.equal(await field.getAttribute("aria-invalid"), "true");
      assert.equal(submissions.length, 0);
      await field.fill(address);
      assert.equal(await error.textContent(), "");
      for (const [i, expected] of [/Adresse refusée/, /Service indisponible/, /Délai dépassé/].entries()) {
        await field.press("Enter");
        if (i === 2) {
          assert.equal(await button.getAttribute("aria-disabled"), "true");
          assert.equal(await field.isEditable(), false);
          await field.press("Enter");
          await button.press("Enter");
          await page.locator("form").evaluate(form => form.requestSubmit());
        }
        await error.filter({ hasText: expected }).waitFor({ timeout: i === 2 ? 20000 : 4500 });
        assert.equal(await field.inputValue(), address);
        assert.ok(await field.isEditable());
        assert.equal(submissions.length, i + 1);
      }
      release();
      await completed;
      assert.match(await error.innerText(), /incertaine.*Vérifiez vos e-mails/);
      assert.equal(await field.inputValue(), address);
      await button.press("Enter");
      await page.getByRole("status").filter({ hasText: /Merci/ }).waitFor();
      assert.equal(await field.inputValue(), "");
      assert.equal(submissions.length, 4);
      for (const fields of submissions) {
        assert.deepEqual(fields, [["Email", address], ["Created", "x-sheetmonkey-current-date-time"]]);
      }
      const outcomes = await page.evaluate(() => window.messages.filter(m => !m.startsWith("Envoi en cours")));
      assert.equal(outcomes.length, 5);
      [/Utilisez/, /refusée/, /indisponible/, /incertaine/, /Merci/].forEach((pattern, i) => assert.match(outcomes[i], pattern));
      assert.deepEqual(unexpected, []);
      assert.deepEqual(store.list(), []);
    } finally {
      release();
    }
  } finally {
    await browser.close();
  }
});
