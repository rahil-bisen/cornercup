import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import "./home.css";
import CqFooter from "./CqFooter.jsx";
import { COMPANY } from "./company.js";
import { setPageMeta } from "../lib/seo.js";
import { slugFromLink } from "../lib/cafeLink.js";

const UPDATED = "10 December 2026";

const PAGES = {
  about: {
    title: "About us",
    description: "CornerQR is a small team in Nildoh, Maharashtra building QR code menus, ordering and payments for cafés and restaurants in India.",
    lede: `${COMPANY.name} makes ordering software for cafés and restaurants.`,
    sections: [
      ["Who we are", [
        `${COMPANY.name} is a small business based in Nildoh, Maharashtra, India. We build a QR-code digital menu and order management platform for cafés and restaurants.`,
      ]],
      ["What we do", [
        "Guests scan a QR code on a table or at the counter, browse the café's live menu on their phone, place an order and, if the café has switched it on, pay online. The order appears on the café's screen, where staff move it from new to preparing to ready, and the guest can follow its progress.",
        "Each café has its own menu, its own owner login and its own QR codes. We provide the software. We do not prepare, sell or deliver the food: the café does.",
      ]],
      ["How we are paid", [
        `Cafés pay ${COMPANY.name} a flat monthly subscription of ${COMPANY.price} per café, after a 14-day free trial. See the pricing section on the home page and our refund and cancellation policy for details.`,
      ]],
      ["Get in touch", [`Write to ${COMPANY.email} or call +91 ${COMPANY.phone}. Our full contact details are on the contact page.`]],
    ],
  },
  terms: {
    title: "Terms & conditions",
    description: "The terms for cafés and guests using CornerQR, the QR code ordering and payments platform for cafés in India.",
    lede: `Last updated ${UPDATED}. By using ${COMPANY.name} you agree to these terms.`,
    sections: [
      ["1. The service", [
        `${COMPANY.name} provides online software that lets cafés publish a QR menu, receive orders from guests and manage those orders. These terms apply to café owners and staff who open an account, and to guests who use a café's menu through our service.`,
      ]],
      ["2. Subscription and fees", [
        `The service costs ${COMPANY.price} per café per month, in Indian rupees, after a 14-day free trial. Taxes, if applicable, are shown when you are charged. We may change prices for future months with at least 30 days' notice by email.`,
        "A café may cancel at any time before its next renewal date, as set out in the refund and cancellation policy.",
      ]],
      ["3. Café responsibilities", [
        "The café is responsible for its menu, prices, descriptions, allergen and food information, food quality and safety, and for fulfilling the orders it receives. The café must hold the licences its business requires, such as a food licence.",
        "The café must keep its login details private and tell us promptly if it suspects someone else has used them.",
      ]],
      ["4. Payments for food and drink", [
        "Where a café offers online payment, it is by UPI only and is processed by our payment partner, Cashfree Payments. We do not see or store guests' UPI or bank details. Guests can also choose to pay at the counter where the café offers it.",
        "The sale of food and drink is between the guest and the café. Questions about an order, its quality or a refund for food go to the café first.",
      ]],
      ["5. Acceptable use", [
        "You must not use the service for anything unlawful, to send misleading or harmful content, to attempt to break into or overload the service, or to copy or resell it without our written permission.",
        "We may suspend an account that breaks these terms or puts the service or other users at risk.",
      ]],
      ["6. Availability", [
        "We work to keep the service running, but we do not promise it will be uninterrupted or free of errors. Planned and unplanned maintenance, internet problems or problems with providers we rely on (such as hosting and payment services) can cause interruptions. Cafés should keep a backup way of taking orders.",
      ]],
      ["7. Our liability", [
        "To the extent the law allows, our liability to a café for any claim connected with the service is limited to the fees that café paid us in the three months before the claim. We are not liable for lost sales or indirect losses.",
      ]],
      ["8. Ending the service", [
        "A café may stop using the service at any time. We may end a café's access if it breaks these terms or stops paying after notice. On request we will delete a café's account data, apart from records we must keep by law.",
      ]],
      ["9. Governing law", [
        "These terms are governed by the laws of India. Courts in Maharashtra have jurisdiction over any dispute.",
      ]],
      ["10. Contact", [`Questions about these terms: ${COMPANY.email}.`]],
    ],
  },
  privacy: {
    title: "Privacy policy",
    description: "What information CornerQR collects from cafés and their guests, how we use it, and how to ask us to delete it.",
    lede: `Last updated ${UPDATED}. This explains what information ${COMPANY.name} collects and how we use it.`,
    sections: [
      ["Information we collect", [
        "Café owners: your name, email address, phone number, café name and address, the menu you create, and the details of your account and sign-in.",
        "Guests: the items in an order, any note you add, the table or order number, the time of the order, and the status of your payment. We do not ask guests to create an account. We do not collect or store UPI or bank details. To pay online, a guest gives a mobile number, which goes to Cashfree Payments for that payment and is not kept on our servers. To speed up later payments, the number is stored only on the guest's own device (in the browser), and can be changed at any time from the payment screen or removed by clearing the browser's site data.",
        "Technical data: basic logs (such as address and browser type) and small files (cookies or similar storage) that keep a session signed in or remember a table during a visit.",
      ]],
      ["How we use it", [
        "To run the service: show menus, pass orders to the café, show order progress, confirm payments, keep accounts secure, give support, and meet legal and tax obligations. We do not sell personal information and we do not use guests' orders for advertising.",
      ]],
      ["Who we share it with", [
        "The café sees the orders placed with it. Our payment partner Cashfree Payments processes online UPI payments under its own privacy policy. We use cloud hosting and database providers to run the service. We share information with authorities only when the law requires it.",
      ]],
      ["Security and how long we keep data", [
        "Passwords are stored in hashed form and access to café accounts is protected by sign-in controls. No online service is perfectly secure, so we cannot promise absolute security.",
        "We keep order and account records for as long as needed to provide the service and meet legal obligations. A café may ask us to delete its account data, and a guest may ask us to delete their order data, subject to records we must keep.",
      ]],
      ["Your choices", [
        `You can ask to see, correct or delete your personal information by writing to ${COMPANY.email}. You can clear cookies in your browser settings, but parts of the service may then stop working.`,
      ]],
      ["Changes and contact", [
        `We may update this policy and will change the date above when we do. Contact: ${COMPANY.name}, ${COMPANY.address}. Email ${COMPANY.email}.`,
      ]],
    ],
  },
  "refund-policy": {
    title: "Refund & cancellation policy",
    description: "How to cancel your CornerQR subscription, the free 14-day trial, and when subscription fees are refunded.",
    lede: `Last updated ${UPDATED}. This covers the ${COMPANY.name} subscription that cafés pay us.`,
    sections: [
      ["Cancelling your subscription", [
        "You can cancel at any time before your next renewal date. If you cancel before the renewal date you will not be charged for the next month, and you can keep using the service until the end of the period you have already paid for.",
        `To cancel, email ${COMPANY.email} or message us on WhatsApp at +91 ${COMPANY.phone} from the contact details of your café account. We confirm the cancellation in writing.`,
      ]],
      ["Free 14-day trial", [
        "The first 14 days are free. You will not be charged during the trial, and you can cancel before it ends without paying anything.",
      ]],
      ["Refunds", [
        "Subscription fees already paid for a period that has started are not refunded.",
        "If you were charged by mistake, charged twice for the same period, or charged after a valid cancellation, tell us within 30 days and we will review it. An approved refund is returned to the original payment method within 5 to 7 business days of approval. Your bank may need extra time to show it.",
      ]],
      ["Guests' food orders", [
        "Food and drink are sold by the café, not by us. Refunds for an order, such as for a wrong or missing item, are handled by the café that took the order. Where an online UPI payment failed but money left your account, it is normally returned automatically by Cashfree Payments to the same UPI account within a few business days; write to us if it is not.",
      ]],
      ["Contact", [`${COMPANY.name}, ${COMPANY.address}. Email ${COMPANY.email}. Phone +91 ${COMPANY.phone}.`]],
    ],
  },
};

const CONTACT_DESCRIPTION =
  "Contact CornerQR by email, phone or WhatsApp to set up QR code ordering at your café. We reply within one working day.";

// Each page's title and description as the prerendered HTML carries them (scripts/prerender.mjs), the
// same ones Shell sets when the page is opened inside the app.
export const INFO_META = [
  ...Object.entries(PAGES).map(([page, p]) => ({ page, title: `${p.title} · ${COMPANY.name}`, description: p.description })),
  { page: "contact", title: `Contact us · ${COMPANY.name}`, description: CONTACT_DESCRIPTION },
];

function Shell({ title, description, path, lede, children }) {
  useEffect(() => {
    setPageMeta({ title: `${title} · ${COMPANY.name}`, description, path });
    window.scrollTo(0, 0);
  }, [title, description, path]);
  return (
    <div className="cqhome cq-pagebg">
      <header className="cq-wrap cq-pagehead">
        <Link to="/" className="cq-pagelogo cq-h">{COMPANY.name}</Link>
        <Link to="/" className="cq-pageback">← Back to home</Link>
      </header>
      <main className="cq-wrap cq-article cq-copy">
        <h1 className="cq-h cq-articleh">{title}</h1>
        {lede && <p className="cq-articlelede">{lede}</p>}
        {children}
      </main>
      <CqFooter />
    </div>
  );
}

export function InfoPage({ page }) {
  const p = PAGES[page];
  return (
    <Shell title={p.title} description={p.description} path={`/${page}`} lede={p.lede}>
      {p.sections.map(([h, paras]) => (
        <section key={h} className="cq-artsec">
          <h2 className="cq-h">{h}</h2>
          {paras.map((t) => <p key={t.slice(0, 40)}>{t}</p>)}
        </section>
      ))}
    </Shell>
  );
}

export function ContactPage() {
  return (
    <Shell
      title="Contact us"
      description={CONTACT_DESCRIPTION}
      path="/contact"
      lede="We reply to every message, usually within one working day.">
      <div className="cq-contactgrid">
        <div className="cq-contactcard"><h2 className="cq-h">Email</h2><p><a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a></p></div>
        <div className="cq-contactcard"><h2 className="cq-h">Phone</h2><p><a href={`tel:+91${COMPANY.phone}`}>+91 {COMPANY.phone}</a></p></div>
        <div className="cq-contactcard"><h2 className="cq-h">WhatsApp</h2><p><a href={`https://wa.me/${COMPANY.whatsapp}`} target="_blank" rel="noopener noreferrer">Message us on WhatsApp</a></p></div>
        <div className="cq-contactcard"><h2 className="cq-h">Address</h2><p>{COMPANY.name}<br />{COMPANY.address}</p></div>
      </div>
      <p className="cq-articlelede">Want CornerQR at your café? Message us and we will have a demo menu ready to scan within a day.</p>
    </Shell>
  );
}

// One place for every owner to start: their sign-in page is /c/<slug>/owner, so this asks for the café
// link and goes there. Nothing is looked up or stored; a wrong but valid name shows "Café not found".
export function OwnerLoginPage() {
  const navigate = useNavigate();
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const submit = (event) => {
    event.preventDefault();
    const slug = slugFromLink(link);
    if (!slug) {
      setError("That doesn't look like a café link. Type the name after /c/, for example chai-kona.");
      return;
    }
    navigate(`/c/${slug}/owner`);
  };
  return (
    <Shell title="Owner login" description="Sign in to your CornerQR owner dashboard." path="/owner">
      <form className="cq-form" onSubmit={submit} noValidate>
        <div className="cq-field">
          <label htmlFor="owner-link">Your café link</label>
          <input
            id="owner-link"
            className="cq-input"
            value={link}
            onChange={(event) => { setLink(event.target.value); setError(""); }}
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "owner-link-hint owner-link-error" : "owner-link-hint"}
          />
          <p className="cq-fieldhint" id="owner-link-hint">It's the name in your link: cornerqr.in/c/your-cafe</p>
          {error && <p className="cq-fielderr" id="owner-link-error" role="alert">{error}</p>}
        </div>
        <button type="submit" className="cq-btn cq-btn-dark">Continue</button>
        <p className="cq-fieldhint">
          Forgot your link? <a href={`https://wa.me/${COMPANY.whatsapp}?text=${encodeURIComponent("Hi CornerQR, I forgot my café link.")}`} target="_blank" rel="noopener noreferrer">Ask us on WhatsApp</a>
        </p>
      </form>
    </Shell>
  );
}
