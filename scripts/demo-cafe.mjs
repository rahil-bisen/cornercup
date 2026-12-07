#!/usr/bin/env node
// Creates or resets the sales-demo café, and nothing else.
//
//   node scripts/demo-cafe.mjs                      # reset the LOCAL database (wrangler dev / npm start)
//   node scripts/demo-cafe.mjs --print              # print the SQL and touch nothing
//   node scripts/demo-cafe.mjs --remote --confirm chai-kona
//                                                   # reset the demo café on the LIVE database
//
// What a reset leaves behind: one café at /c/chai-kona with table service, IST (UTC+5:30), six tables,
// an Indian menu priced in INR across five categories, one item marked sold out, and no orders. It is
// safe to run before every demo.
//
// Why it cannot touch another café: every statement is scoped to the demo slug, either by
// `WHERE slug = 'chai-kona'` on the cafes row or by `cafe_id = (SELECT id FROM cafes WHERE slug =
// 'chai-kona')` everywhere else. The slug is a constant, not an argument, and tests/demo-cafe.test.mjs
// runs this exact SQL against a database holding other cafés and checks they come out byte-identical.
//
// What it never does: set, print or change a password. A newly created demo café has no owner password,
// so its board refuses sign-in until you set one in /operator → Reset password. A reset keeps whatever
// password, sign-in sessions and two-factor setup the café already has.
//
// Payments: online payment is a deployment setting (Razorpay keys). This script stores nothing about
// it, so with no keys on the deployment the demo café takes payment at the counter only.

import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEMO_SLUG = "chai-kona";

// Shown to guests on the menu and on the About, Contact and policy pages. Edit freely; the slug above is
// what keeps the reset scoped, not the name.
export const DEMO_CAFE = {
  name: "Chai Kona Café",
  serviceMode: "tables",
  tzOffsetMin: 330, // IST, UTC+5:30
  address: "Demo café, Bengaluru",
  phone: "Demo café (no phone line)",
  email: "hello@chaikona.example",
};

export const DEMO_TABLES = [
  { number: 1, seats: 2 },
  { number: 2, seats: 2 },
  { number: 3, seats: 4 },
  { number: 4, seats: 4 },
  { number: 5, seats: 4 },
  { number: 6, seats: 6 },
];

// [category, name, description, price in paise, emoji, available, diet]. Diet is "veg", "nonveg" or
// "egg" and shows as the green, red or brown mark next to the item name. Items show the café's own uploaded
// photograph when there is one and a placeholder tile otherwise (see src/lib/menuImages.js). One item is
// sold out so the demo can show how that looks to a guest.
export const DEMO_MENU = [
  ["Chai & Coffee", "Masala Chai", "Kadak chai with house masala, served in a kulhad.", 4000, "🫖", true, "veg"],
  ["Chai & Coffee", "Filter Coffee", "South Indian degree coffee, frothed and poured tall.", 5000, "☕", true, "veg"],
  // The only bundled hot-drink photograph is chai in a kulhad, so the hot drinks are chais: a cappuccino
  // or hot chocolate would have shown a picture of something else.
  ["Chai & Coffee", "Adrak Chai", "Fresh ginger, brewed strong.", 4500, "🫖", true, "veg"],
  ["Chai & Coffee", "Elaichi Chai", "Cardamom chai, lightly sweet.", 4500, "🫖", true, "veg"],

  ["Cold Drinks", "Cold Coffee", "Blended with vanilla ice cream, chocolate on top.", 14000, "🥤", true, "veg"],
  ["Cold Drinks", "Iced Americano", "Long black over ice.", 12000, "🧊", true, "veg"],
  ["Cold Drinks", "Fresh Lime Soda", "Sweet or salted, your call.", 7000, "🍋", true, "veg"],
  ["Cold Drinks", "Buttermilk", "Chilled chaas with curry leaf and ginger.", 5000, "🥛", true, "veg"],

  ["Appetizer", "Veg Grilled Sandwich", "Mint chutney, cheese and vegetables, pressed on the grill.", 11000, "🥪", true, "veg"],
  ["Appetizer", "Paneer Tikka Sandwich", "Tandoori paneer, onion and capsicum.", 15000, "🥪", true, "veg"],
  ["Appetizer", "Cheese Garlic Bread", "Molten cheese on toasted garlic bread.", 13000, "🧄", true, "veg"],
  ["Appetizer", "Veg Momos (6)", "Steamed, with fiery red chutney.", 9000, "🥟", true, "veg"],

  ["Mains", "Veg Biryani", "Dum-cooked, with raita and mirchi ka salan.", 21000, "🍚", true, "veg"],
  ["Mains", "Chicken Biryani", "Long-grain rice, tender chicken, raita.", 27000, "🍗", false, "nonveg"],
  ["Mains", "Paneer Butter Masala", "With two butter rotis.", 23000, "🍛", true, "veg"],
  ["Mains", "Masala Maggi", "Onion, tomato and plenty of butter.", 7000, "🍜", true, "veg"],

  ["Desserts", "Chocolate Brownie", "Warm, fudgy, dark chocolate.", 11000, "🍫", true, "egg"],
  ["Desserts", "Choco Lava Cake", "Molten centre, vanilla ice cream on the side.", 13000, "🍫", true, "egg"],
  ["Desserts", "Brownie with Ice Cream", "The full works.", 17000, "🍨", true, "egg"],
];

// Option groups: [name, type, required, min, max, options [name, priceDelta, isDefault], items using it].
const COFFEES = ["Filter Coffee", "Cold Coffee", "Iced Americano"];
const CHAIS = ["Masala Chai", "Adrak Chai", "Elaichi Chai"];
export const DEMO_OPTION_GROUPS = [
  ["Size", "single", true, 1, 1, [["Regular", 0, true], ["Large", 4000, false]], [...COFFEES, ...CHAIS]],
  ["Milk", "single", true, 1, 1, [["Dairy", 0, true], ["Oat", 4000, false], ["Almond", 5000, false]], ["Filter Coffee", "Cold Coffee"]],
  ["Sugar level", "single", false, 0, 1, [["Normal", 0, true], ["Less sugar", 0, false], ["No sugar", 0, false]], [...COFFEES, ...CHAIS]],
  ["Add-ons", "multi", false, 0, 2, [["Extra shot", 3000, false], ["Whipped cream", 2000, false]], COFFEES],
];

// SQLite string literal. Every value here is a constant from this file, but quoting stays correct anyway.
function q(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

// The SQL for one reset, as an ordered list of statements. Exported so the test runs exactly this.
export function buildDemoStatements() {
  const slug = q(DEMO_SLUG);
  const cafeId = `(SELECT id FROM cafes WHERE slug = ${slug})`;
  const c = DEMO_CAFE;
  const statements = [];

  // Create the row only if it is missing. pass_hash stays NULL: sign-in fails closed until an operator
  // sets the owner password, and an existing café keeps its own.
  statements.push(
    `INSERT INTO cafes (slug, name, service_mode, tz_offset_min, contact_phone, contact_email, contact_address) ` +
      `SELECT ${slug}, ${q(c.name)}, ${q(c.serviceMode)}, ${Number(c.tzOffsetMin)}, ${q(c.phone)}, ${q(c.email)}, ${q(c.address)} ` +
      `WHERE NOT EXISTS (SELECT 1 FROM cafes WHERE slug = ${slug})`
  );
  // Settings are put back to the demo values every time, in case they were edited during a demo.
  statements.push(
    `UPDATE cafes SET name = ${q(c.name)}, service_mode = ${q(c.serviceMode)}, tz_offset_min = ${Number(c.tzOffsetMin)}, ` +
      `contact_phone = ${q(c.phone)}, contact_email = ${q(c.email)}, contact_address = ${q(c.address)} ` +
      `WHERE slug = ${slug}`
  );

  // Last demo's orders go, children first so no order_items row is left pointing at nothing.
  statements.push(`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE cafe_id = ${cafeId})`);
  statements.push(`DELETE FROM checkout_claims WHERE cafe_id = ${cafeId}`);
  statements.push(`DELETE FROM orders WHERE cafe_id = ${cafeId}`);

  // Menu and tables are rebuilt from the lists above. Guests reach a table by its number (/t/1), not by
  // its row id, so printed QR codes keep working across resets.
  statements.push(`DELETE FROM item_option_groups WHERE cafe_id = ${cafeId}`);
  statements.push(`DELETE FROM options WHERE cafe_id = ${cafeId}`);
  statements.push(`DELETE FROM option_groups WHERE cafe_id = ${cafeId}`);
  statements.push(`DELETE FROM menu_items WHERE cafe_id = ${cafeId}`);
  statements.push(`DELETE FROM tables WHERE cafe_id = ${cafeId}`);

  for (const table of DEMO_TABLES) {
    statements.push(
      `INSERT INTO tables (cafe_id, number, label, seats) ` +
        `SELECT id, ${table.number}, ${q(`Table ${table.number}`)}, ${table.seats} FROM cafes WHERE slug = ${slug}`
    );
  }

  DEMO_MENU.forEach(([category, name, description, price, emoji, available, diet], index) => {
    statements.push(
      `INSERT INTO menu_items (cafe_id, category, name, description, price_cents, emoji, available, sort, diet) ` +
        `SELECT id, ${q(category)}, ${q(name)}, ${q(description)}, ${Number(price)}, ${q(emoji)}, ${available ? 1 : 0}, ${(index + 1) * 10}, ${q(diet)} ` +
        `FROM cafes WHERE slug = ${slug}`
    );
  });

  DEMO_OPTION_GROUPS.forEach(([name, type, required, min, max, options, items], index) => {
    const groupId = `(SELECT id FROM option_groups WHERE cafe_id = ${cafeId} AND name = ${q(name)})`;
    statements.push(
      `INSERT INTO option_groups (cafe_id, name, type, required, min_select, max_select, sort) ` +
        `SELECT id, ${q(name)}, ${q(type)}, ${required ? 1 : 0}, ${min}, ${max}, ${(index + 1) * 10} FROM cafes WHERE slug = ${slug}`
    );
    options.forEach(([option, delta, isDefault], at) => {
      statements.push(
        `INSERT INTO options (cafe_id, group_id, name, price_delta_cents, is_default, available, sort) ` +
          `SELECT ${cafeId}, ${groupId}, ${q(option)}, ${Number(delta)}, ${isDefault ? 1 : 0}, 1, ${(at + 1) * 10}`
      );
    });
    statements.push(
      `INSERT INTO item_option_groups (item_id, group_id, cafe_id, sort) ` +
        `SELECT m.id, ${groupId}, m.cafe_id, ${(index + 1) * 10} FROM menu_items m ` +
        `WHERE m.cafe_id = ${cafeId} AND m.name IN (${items.map(q).join(", ")})`
    );
  });

  return statements;
}

export function buildDemoSql() {
  return `${buildDemoStatements().join(";\n")};\n`;
}

function usage(message) {
  if (message) console.error(`\n${message}`);
  console.error(
    [
      "",
      "Usage:",
      "  node scripts/demo-cafe.mjs                               reset the demo café in the local database",
      "  node scripts/demo-cafe.mjs --print                       print the SQL only",
      `  node scripts/demo-cafe.mjs --remote --confirm ${DEMO_SLUG}   reset the demo café on the LIVE database`,
      "",
    ].join("\n")
  );
  process.exit(message ? 1 : 0);
}

async function main(argv) {
  const args = new Set(argv);
  if (args.has("--help") || args.has("-h")) usage();

  const sql = buildDemoSql();
  if (args.has("--print")) {
    process.stdout.write(sql);
    return;
  }

  const remote = args.has("--remote");
  if (remote) {
    // Typing the slug is the guard against running a live reset by accident.
    const at = argv.indexOf("--confirm");
    if (at === -1 || argv[at + 1] !== DEMO_SLUG) {
      usage(`A live reset needs --confirm ${DEMO_SLUG}. Nothing was changed.`);
    }
  }

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dir = await mkdtemp(path.join(tmpdir(), "demo-cafe-"));
  const file = path.join(dir, "demo-cafe.sql");
  try {
    await writeFile(file, sql, "utf8");
    // The project's own wrangler, run by this same Node with no shell in between, so no argument is
    // ever re-parsed by cmd.exe or sh.
    const wrangler = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");
    const wranglerArgs = [wrangler, "d1", "execute", "corner-cup", remote ? "--remote" : "--local", "--file", file];
    if (remote) wranglerArgs.push("--yes");
    console.log(`Resetting /c/${DEMO_SLUG} on the ${remote ? "LIVE" : "local"} database…`);
    const result = spawnSync(process.execPath, wranglerArgs, { cwd: root, stdio: "inherit" });
    if (result.status !== 0) {
      console.error("\nThe reset did not complete. Nothing outside the demo café was part of it.");
      process.exit(result.status || 1);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  console.log(
    [
      "",
      `Done. ${DEMO_CAFE.name}: ${DEMO_TABLES.length} tables, ${DEMO_MENU.length} menu items ` +
        `(${DEMO_MENU.filter((item) => !item[5]).length} sold out), no orders.`,
      `Guests: /c/${DEMO_SLUG}   Staff: /c/${DEMO_SLUG}/owner`,
      "If this is the first run, set the owner password in /operator → Reset password before signing in.",
    ].join("\n")
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await main(process.argv.slice(2));
}
