// The free generator's menu format, shared by the generator and the viewer (and tested in
// tests/seo.pages.test.mjs). One item per line with the price at the end ("Masala Chai 30",
// "Samosa - ₹40", "Cold Coffee Rs. 120/-"); a line with no price ("Snacks:") starts a section.
// The packed text is the café name on the first line, then the cleaned lines, so it stays short.
const PRICE_AT_END = /^(.*?)[\s\-–—:·|,.]*(?:₹|rs\.?|inr)?\s*(\d{1,6}(?:\.\d{1,2})?)\s*(?:\/-)?$/i;

export function parseMenu(name, raw) {
  let lines = String(raw || "").split(/\r?\n/).map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (name === null) {
    name = lines.shift() || "";
  }
  name = String(name || "").trim().slice(0, 60);
  const sections = [];
  let section = { title: "", items: [] };
  const clean = [];
  for (const line of lines.slice(0, 200)) {
    const match = line.endsWith(":") ? null : PRICE_AT_END.exec(line);
    if (match && match[1].trim()) {
      const itemName = match[1].trim().slice(0, 60);
      const price = `₹${match[2].replace(/\.0+$/, "")}`;
      section.items.push({ name: itemName, price });
      clean.push(`${itemName} ${match[2]}`);
    } else {
      const title = line.replace(/:$/, "").trim().slice(0, 40);
      if (section.title || section.items.length) sections.push(section);
      section = { title, items: [] };
      clean.push(`${title}:`);
    }
  }
  if (section.title || section.items.length) sections.push(section);
  return { name, sections: sections.filter((s) => s.items.length), text: [name, ...clean].join("\n") };
}
