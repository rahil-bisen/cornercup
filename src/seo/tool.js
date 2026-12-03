// The free QR menu generator (/free-qr-menu-generator) and the menu its QR codes open (/m).
// No account and no server storage: the menu text is compressed into the link after "#", which phones
// never send to a server. Plain DOM, no framework, so this chunk stays small.
import QRCode from "qrcode";
import { parseMenu } from "./menuText.js";

const VIEW_URL = `${location.origin}/m#`;
const MAX_LINK = 2300; // what a scannable QR code can hold at medium error correction

// ---- packing the menu into the link ----
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const streamBytes = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function pack(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === "function") return `1${toB64(await streamBytes(bytes, new CompressionStream("deflate-raw")))}`;
  return `0${toB64(bytes)}`;
}

export async function unpack(code) {
  const body = fromB64(code.slice(1));
  const bytes = code[0] === "1" ? await streamBytes(body, new DecompressionStream("deflate-raw")) : body;
  return new TextDecoder().decode(bytes);
}

// ---- drawing ----
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function menuList(menu, { lineClass, headingTag = "h3" }) {
  const frag = document.createDocumentFragment();
  for (const section of menu.sections) {
    if (section.title) frag.append(el(headingTag, "", section.title));
    for (const item of section.items) {
      const row = el("div", lineClass);
      row.append(el("span", "", item.name), el("span", "", item.price));
      frag.append(row);
    }
  }
  return frag;
}

async function qrSvg(link) {
  return QRCode.toString(link, { type: "svg", errorCorrectionLevel: link.length > 1800 ? "L" : "M", margin: 2, color: { dark: "#241711", light: "#ffffff" } });
}

// ---- the generator page ----
function startGenerator(form) {
  const preview = document.getElementById("qr-preview");
  const status = document.getElementById("qr-status");
  const buttons = form.querySelectorAll("[data-print]");
  let current = null; // { menu, link, svg }
  let timer = 0;

  const say = (text, warn = false) => {
    status.textContent = text;
    status.classList.toggle("warn", warn);
  };

  async function update() {
    const name = form.name.value.trim();
    const menu = parseMenu(name, form.menu.value);
    const count = menu.sections.reduce((n, s) => n + s.items.length, 0);
    buttons.forEach((b) => (b.disabled = true));
    current = null;
    if (!name || !count) {
      preview.className = "seo-preview-empty";
      preview.textContent = "Your QR code and menu appear here as you type.";
      say(name || count ? (name ? "Add at least one item with a price." : "Add your café's name.") : "");
      return;
    }
    const link = VIEW_URL + (await pack(menu.text));
    if (link.length > MAX_LINK) {
      say("This menu is too long for one QR code. Shorten item names or keep only your main items.", true);
      return;
    }
    const svg = await qrSvg(link);
    current = { menu, link, svg };
    preview.className = "seo-menuview";
    preview.replaceChildren();
    const box = el("div", "seo-qrbox");
    box.innerHTML = svg; // the qrcode library's own SVG, no user text inside
    box.querySelector("svg").setAttribute("aria-label", `QR code for the ${name} menu`);
    box.querySelector("svg").setAttribute("role", "img");
    const open = el("a", "", "Open this menu as guests will see it");
    open.href = link;
    open.target = "_blank";
    open.rel = "noopener";
    preview.append(box, el("p", "seo-fine", ""), el("h2", "", name), menuList(menu, { lineClass: "seo-menuline" }));
    preview.children[1].append(open);
    buttons.forEach((b) => (b.disabled = false));
    say(`${count} item${count === 1 ? "" : "s"} ready.${link.length > 1500 ? " The code is dense: print it at least 5 cm wide." : ""}`);
  }

  form.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(update, 250);
  });
  form.addEventListener("submit", (event) => event.preventDefault());
  buttons.forEach((button) =>
    button.addEventListener("click", () => {
      if (current) printSheet(button.dataset.print, current, Math.min(40, Math.max(1, Number(form.tables.value) || 1)));
    })
  );
  update();
}

function printSheet(kind, { menu, svg }, tables) {
  let sheet = document.getElementById("root-print");
  if (!sheet) {
    sheet = el("div");
    sheet.id = "root-print";
    document.body.append(sheet);
  }
  sheet.replaceChildren();
  if (kind === "menu") {
    const page = el("div", "pr-menu");
    const cols = el("div", "pr-cols");
    cols.append(menuList(menu, { lineClass: "pr-line" }));
    const qr = el("div", "pr-qr");
    const code = el("div");
    code.innerHTML = svg;
    qr.append(code, el("p", "", "Scan to see this menu on your phone"));
    page.append(el("h1", "", menu.name), cols, qr);
    sheet.append(page);
  } else {
    const grid = el("div", "pr-cards");
    for (let n = 1; n <= tables; n++) {
      const card = el("div", "pr-card");
      const code = el("div");
      code.innerHTML = svg;
      card.append(el("div", "pr-name", menu.name), code, el("div", "", "Scan to see the menu"), el("div", "pr-table", `Table ${n}`));
      grid.append(card);
    }
    sheet.append(grid);
  }
  document.body.classList.add("seo-printing");
  const done = () => {
    document.body.classList.remove("seo-printing");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}

// ---- the menu a QR code opens ----
async function startViewer(root) {
  const code = location.hash.slice(1);
  try {
    if (!code) throw new Error("empty");
    const text = await unpack(code);
    const menu = parseMenu(null, text);
    if (!menu.name) throw new Error("no name");
    document.title = `${menu.name} · Menu`;
    root.replaceChildren(el("h1", "", menu.name), el("div", "seo-menuview"));
    root.lastChild.append(menuList(menu, { lineClass: "seo-menuline" }));
  } catch {
    root.replaceChildren(el("h1", "", "Menu not found"), el("p", "", "This link doesn't hold a menu. Ask the café for its QR code, or make your own with the free generator below."));
  }
}

const form = document.getElementById("qr-form");
if (form) startGenerator(form);
const view = document.getElementById("qr-view");
if (view) startViewer(view);
