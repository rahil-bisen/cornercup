// The CornerQR homepage (src/pages/Home.jsx) is what the bare domain "/" renders. It is a marketing page:
// it must render on its own, look nothing up, keep the title, and keep its link to the live demo menu.
// Home.jsx is bundled with esbuild and run in jsdom, like the other component tests.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-cornerqr-home");
const bundlePath = path.join(workDir, "home.bundle.mjs");
const infoBundlePath = path.join(workDir, "info.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><head><title>start</title><meta name='description' content='start'><link rel='canonical' href='https://cornerqr.in/'></head><body></body></html>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.sessionStorage.setItem("cq_intro", "1"); // intro already seen: jsdom has no canvas or animation frames

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
const bundle = (entry, outfile) =>
  build({
    entryPoints: [path.join(root, entry)],
    outfile,
    bundle: true,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react-router-dom"],
    logLevel: "silent",
  });
await bundle("src/pages/Home.jsx", bundlePath);
await bundle("src/pages/Info.jsx", infoBundlePath);

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = await import("react");
const { MemoryRouter, Routes, Route } = await import("react-router-dom");
const { default: Home } = await import(pathToFileURL(bundlePath).href);
const { InfoPage, ContactPage, OwnerLoginPage } = await import(pathToFileURL(infoBundlePath).href);

// The pages use router links (the footer, "Contact us"), so they render inside a router as in the app.
async function render(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(React.createElement(MemoryRouter, null, element)));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return {
    container,
    hrefs: () => [...container.querySelectorAll("a")].map((a) => a.getAttribute("href")),
    unmount: async () => {
      await act(async () => rootNode.unmount());
      container.remove();
    },
  };
}

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

test("the CornerQR homepage renders, looks nothing up and links to the demo menu", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, text: async () => "{}" };
  };
  const page = await render(React.createElement(Home));
  const { container } = page;
  try {
    assert.match(container.textContent, /CornerQR/);
    assert.equal(document.title, "CornerQR – QR Code Menu & Ordering for Cafés in India | UPI Payments");
    assert.deepEqual(calls, [], "no request: the homepage needs no café or API");
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    const demo = [...container.querySelectorAll("a")].filter((a) => a.textContent.includes("Try the demo menu"));
    assert.equal(demo.length, 3, "all three demo buttons are there (hero, scroll story, closing banner)");
    assert.ok(demo.every((a) => a.getAttribute("href") === "#try"), "they scroll to Try it yourself");
    assert.ok(container.querySelector("section#try"), "the section they scroll to");
    const pay = [...container.querySelectorAll("a")].find((a) => a.textContent.includes("Pay your plan"));
    assert.equal(pay.getAttribute("href"), "https://payments.cashfree.com/forms/cornerqr-membership", "the monthly plan links to the payment form");
    assert.equal(pay.getAttribute("rel"), "noopener noreferrer");
    assert.equal(pay.getAttribute("target"), "_blank");
    assert.ok(!hrefs.some((h) => /operator/.test(h || "")), "no public link to the operator console");
    for (const link of ["/about", "/contact", "/terms", "/privacy", "/refund-policy"]) {
      assert.ok(hrefs.includes(link), `the footer links to ${link}`);
    }
  } finally {
    await page.unmount();
  }
});

test("each company page renders its own title and the shared footer", async () => {
  const titles = {
    about: "About us",
    terms: "Terms & conditions",
    privacy: "Privacy policy",
    "refund-policy": "Refund & cancellation policy",
  };
  for (const [name, title] of Object.entries(titles)) {
    const page = await render(React.createElement(InfoPage, { page: name }));
    try {
      assert.equal(page.container.querySelector("h1").textContent, title, name);
      assert.equal(document.title, `${title} · CornerQR`, name);
      const description = document.querySelector('meta[name="description"]').getAttribute("content");
      assert.ok(description.length > 50 && description !== "start", `${name} sets its own description`);
      assert.equal(document.querySelector('link[rel="canonical"]').getAttribute("href"), `https://cornerqr.in/${name}`);
      assert.ok(page.hrefs().includes("/"), `${name} links back home`);
      assert.ok(page.hrefs().includes("/contact"), `${name} has the footer`);
    } finally {
      await page.unmount();
    }
  }
});

test("the contact page shows how to reach CornerQR", async () => {
  const page = await render(React.createElement(ContactPage));
  try {
    assert.equal(page.container.querySelector("h1").textContent, "Contact us");
    const hrefs = page.hrefs();
    assert.ok(hrefs.some((h) => h.startsWith("mailto:")), "an email link");
    assert.ok(hrefs.some((h) => h.startsWith("tel:+91")), "a phone link");
    assert.ok(hrefs.some((h) => h.startsWith("https://wa.me/")), "a WhatsApp link");
  } finally {
    await page.unmount();
  }
});

test("the prerendered homepage hydrates without a mismatch", async () => {
  // What scripts/prerender.mjs puts in dist/home.html, then what src/main.jsx does with it.
  const { renderToString } = await import("react-dom/server");
  const { hydrateRoot } = await import("react-dom/client");
  const element = React.createElement(MemoryRouter, { initialEntries: ["/"] }, React.createElement(Home));
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.appendChild(container);
  assert.ok(container.querySelector("h1"), "the static HTML already has the headline");
  // The CSP has no unsafe-inline, so a style attribute in served HTML is blocked and never comes back.
  assert.equal(container.querySelector("[style]"), null, "no style attributes in the static HTML");

  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  let rootNode;
  try {
    await act(async () => {
      rootNode = hydrateRoot(container, element, { onRecoverableError: (err) => errors.push(String(err)) });
    });
  } finally {
    console.error = original;
  }
  try {
    assert.deepEqual(errors, [], "no hydration warnings");
    assert.equal(document.querySelector('meta[name="description"]').getAttribute("content").startsWith("QR code menu and digital menu"), true);
  } finally {
    await act(async () => rootNode.unmount());
    container.remove();
  }
});

// Types into a React-controlled input the way a browser does.
async function type(input, value) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
const submit = (form) => act(async () => form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));

test("the trial form checks its fields, then opens WhatsApp with the café's details", async () => {
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => "{}" });
  const opened = [];
  dom.window.open = (...args) => { opened.push(args); return null; };
  const page = await render(React.createElement(Home));
  try {
    const form = page.container.querySelector("form.cq-trial");
    assert.ok(form, "the trial form is in #contact");
    assert.ok(page.container.querySelector("#contact").textContent.includes("Start your 14-day free trial"));
    assert.ok(page.hrefs().includes("/owner"), "the navbar and footer link to the owner login");
    const field = (name) => form.elements[name];
    assert.equal(field("phone").getAttribute("inputmode"), "numeric");
    assert.equal(form.querySelector('label[for="trial-cafe"]').textContent, "Café name");

    await submit(form);
    assert.equal(opened.length, 0, "nothing opens while required fields are empty");
    for (const name of ["name", "cafe", "phone", "city"]) assert.equal(field(name).getAttribute("aria-invalid"), "true", name);
    assert.equal(field("tables").getAttribute("aria-invalid"), null, "tables is optional");
    assert.equal(document.activeElement, field("name"), "focus moves to the first problem");

    await type(field("name"), "Asha");
    await type(field("cafe"), "Chai Kona");
    await type(field("phone"), "12345");
    await type(field("city"), "Nagpur");
    await submit(form);
    assert.equal(opened.length, 0, "a short number is refused");
    assert.match(form.querySelector("#trial-phone-error").textContent, /10-digit/);

    await type(field("phone"), "+91 98765 43210");
    await type(field("tables"), "8");
    await submit(form);
    assert.equal(opened.length, 1);
    const [url, target, features] = opened[0];
    assert.equal(target, "_blank");
    assert.equal(features, "noopener");
    assert.ok(url.startsWith("https://wa.me/917875908369?text="), url);
    assert.equal(
      decodeURIComponent(url.split("?text=")[1]),
      "Hi CornerQR, I want the 14-day free trial.\nName: Asha\nCafé: Chai Kona\nPhone: 9876543210\nCity: Nagpur\nTables: 8\nI'll send a photo of my menu here."
    );
    assert.match(form.querySelector('[role="status"]').textContent, /WhatsApp opened\. Send the message and attach a photo of your menu/);
  } finally {
    await page.unmount();
  }
});

test("the owner login turns a pasted café link into that café's owner page, and refuses nonsense", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rootNode = createRoot(container);
  await act(async () =>
    rootNode.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ["/owner"] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: "/owner", element: React.createElement(OwnerLoginPage) }),
          React.createElement(Route, { path: "/c/:slug/owner", element: React.createElement("p", { id: "landed" }, "owner page") })
        )
      )
    )
  );
  try {
    assert.match(container.querySelector("h1").textContent, /Owner login/);
    const input = container.querySelector("#owner-link");
    assert.equal(container.querySelector('label[for="owner-link"]').textContent, "Your café link");
    await type(input, "cornerqr.in");
    await submit(container.querySelector("form"));
    assert.equal(container.querySelector("#landed"), null);
    assert.equal(input.getAttribute("aria-invalid"), "true");
    await type(input, "https://cornerqr.in/c/chai-kona/menu");
    await submit(container.querySelector("form"));
    assert.ok(container.querySelector("#landed"), "it went to /c/chai-kona/owner");
  } finally {
    await act(async () => rootNode.unmount());
    container.remove();
  }
});
