// The free QR menu generator page and the viewer its QR codes open (/m). The tool itself is
// src/seo/tool.js, a small script of its own; this is the text around it.

export const TOOL = {
  path: "/free-qr-menu-generator",
  title: "Free QR Menu Generator – Printable Menu & Table QR | CornerQR",
  description: "Type your café menu and prices, get a free phone menu, a printable A4 menu and table QR cards to save as PDF. No sign-up, nothing stored on our servers.",
  h1: "Free QR menu generator",
  eyebrow: "Free tool",
  lede: "Type or paste your menu, and get a QR code that opens it on any phone, a printable A4 menu and table QR cards you can save as a PDF. Free, no sign-up.",
  og: "free-qr-menu-generator",
  crumbs: [["Home", "/"], ["Free QR menu generator", "/free-qr-menu-generator"]],
  after: [
    { h2: "How it works" },
    { ol: [
      "Write one item per line with its price, like **Masala Chai 30**. A line without a price, like **Snacks:**, starts a new section.",
      "Check the preview, then print the A4 menu or the table QR cards. In the print window, choose **Save as PDF** to keep a file.",
      "Guests scan the QR code and the menu opens in their phone's browser.",
    ] },
    { h2: "Where your menu is kept" },
    { p: "Nowhere on our servers. The whole menu is packed into the QR code's link itself, after the # sign, and phones never send that part of a link to a server. That is why there is no sign-up, and also why a menu change needs a new QR code: print the cards again after editing. Very long menus make dense codes, so keep the list to your main items, or print the code larger." },
    { h2: "When to move to a full ordering system" },
    { p: "A view-only menu replaces printed cards, but guests still order through your staff. If you want guests to order and pay by UPI from the table, with orders arriving on a kitchen screen and prices you can change without reprinting, that is what [CornerQR](/qr-ordering-system) does. The first 14 days are free and we set up your menu for you." },
    { p: "New to QR menus? Read [how to make a QR code menu, step by step](/guides/how-to-make-a-qr-code-menu) and [how to set up table QR codes](/guides/table-qr-code-setup)." },
  ],
  faq: [
    ["Is the QR menu generator really free?", "Yes. No sign-up, no watermark on the printed menu, and no limit on how many menus you make."],
    ["Will my QR code stop working?", "No. The menu is inside the code's link, so it keeps working as long as cornerqr.in is online. It does not expire."],
    ["Can I change prices later?", "Edit the menu here and print new QR cards. To change prices without reprinting, use [CornerQR](/digital-menu), where the code links to a menu you edit online."],
    ["Can guests order from this menu?", "No, this free menu is view-only. Ordering and UPI payments are part of [CornerQR](/qr-ordering-system)."],
  ],
};

export const VIEWER = {
  path: "/m",
  title: "Menu · made with CornerQR",
  description: "A café menu made with CornerQR's free QR menu generator.",
  noindex: true,
};
