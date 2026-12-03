import { Link, Navigate, useParams } from "react-router-dom";
import SiteFooter from "../components/SiteFooter.jsx";
import { cafePath } from "../lib/api.js";
import { isCafeNotFound, useCafeTitle, useSiteConfigState } from "../lib/config.js";
import CafeNotFound from "../components/CafeNotFound.jsx";
import { gatewayEnabled } from "../lib/payments.js";

// Contact details come from the staff panel (Café setup). A detail the owner hasn't given is left out
// of the page, never shown as "[Address]" or "[Phone]" to a guest. The owner is told instead: Café
// setup lists what is missing, because the payment gateway's website review looks for real details on exactly
// these pages.
function businessDetails(config) {
  const cafe = (config && config.cafe) || {};
  return {
    // Only the name ever has a stand-in, and it reads as words, not as a template slot.
    name: String(cafe.name || "").trim() || "This café",
    address: String(cafe.address || "").trim(),
    phone: String(cafe.phone || "").trim(),
    email: String(cafe.email || "").trim(),
  };
}

// "Call 98765 43210 or write to hello@…", built only from the details the café has actually given.
// With neither, a guest is pointed to the staff in person instead of to a blank.
function reachUs({ phone, email }, { lead = "Call", writeLead = "write to" } = {}) {
  if (phone && email) return `${lead} ${phone} or ${writeLead} ${email}`;
  if (phone) return `${lead} ${phone}`;
  if (email) return `${writeLead.charAt(0).toUpperCase()}${writeLead.slice(1)} ${email}`;
  return "Ask our staff in the café";
}

// Name, address, phone and email joined with " · ", leaving out whatever is missing.
function contactParts(details) {
  return [details.name, details.address, details.phone, details.email].filter(Boolean).join(" · ");
}

// `online` is true only when this café has a live payment gateway. Without one, money is taken in
// person, so these pages must not describe a gateway the guest will never see.
// `loyalty` is the café's stamp card / WhatsApp offers switch from the config: when either is on, the
// guest's mobile number is kept by the café, and the privacy policy says so.
function pagesFor(details, online, loyalty = null) {
  const { name, address, phone, email } = details;
  const members = Boolean(loyalty && (loyalty.enabled || loyalty.offers));
  return {
    about: {
      title: "About us",
      body: (
        <>
          <p>
            {address ? `${name} is a café at ${address}.` : `${name} is a café.`}{" "}
            {online
              ? "Order straight from your phone and pay without waiting for someone to take your order."
              : "Order straight from your phone without waiting for someone to take your order, then pay at the counter."}
          </p>
          <p>
            Food is prepared to order in our kitchen. We keep a small menu, change it with the season,
            and mark anything that has sold out the moment it runs out.
          </p>
          <p>
            Questions before you visit? {reachUs(details)}.
          </p>
        </>
      ),
    },
    contact: {
      title: "Contact us",
      body: (
        <>
          <p>We answer messages during opening hours and aim to reply the same day.</p>
          <ul className="legal-list">
            <li>
              <strong>Business:</strong> {name}
            </li>
            {address && (
              <li>
                <strong>Address:</strong> {address}
              </li>
            )}
            {phone && (
              <li>
                <strong>Phone:</strong> {phone}
              </li>
            )}
            {email && (
              <li>
                <strong>Email:</strong> {email}
              </li>
            )}
          </ul>
          {!address && !phone && !email && <p>Please speak to our staff in the café.</p>}
          <p className="muted small">
            For anything about a specific order, quote the order number shown on your receipt — it
            makes it much faster to find.
          </p>
        </>
      ),
    },
    pricing: {
      title: "Pricing details",
      body: (
        <>
          <p>
            The price of every dish and drink is listed on the live menu, inclusive of taxes unless
            stated otherwise. There is no service charge, cover charge or platform fee added at
            checkout.
          </p>
          <p>
            <Link className="btn ghost small-btn" to={cafePath("/menu")}>
              See the live menu and prices
            </Link>
          </p>
          <p className="muted small">
            Menu prices can change without notice; the amount shown when you confirm your order is the
            amount you pay.
          </p>
        </>
      ),
    },
    terms: {
      title: "Terms and conditions",
      body: (
        <>
          <p>
            These terms apply to orders placed at {name} through this website. By placing an order you
            agree to them.
          </p>
          <h2>Orders</h2>
          <p>
            An order is an offer to buy the items listed at the prices shown. It is accepted when the
            kitchen starts preparing it. We may decline or cancel an order if an item is unavailable,
            if the table or pickup number cannot be verified, or if a payment cannot be confirmed.
          </p>
          <h2>Payment</h2>
          {online ? (
            <p>
              Online payments are by UPI only and are processed by Cashfree Payments. We never see or store
              your UPI PIN or bank credentials. An order is only treated as paid once Cashfree Payments
              confirms the payment to us. You can also choose to pay at the counter; that order is treated as paid once our staff
              confirm they have received the payment.
            </p>
          ) : (
            <p>
              Payment is taken in person at the counter. An order is only treated as paid once our staff
              confirm they have received the payment.
            </p>
          )}
          <h2>Dine-in and pickup</h2>
          <p>
            Menu prices can change without notice; the amount shown when you confirm your order is the
            amount you pay. Orders are for collection at the counter or service at the table they were
            placed for, and are not available for delivery unless staff agree.
          </p>
          <h2>Liability</h2>
          <p>
            Please tell staff about any allergy before ordering. Our kitchen handles nuts, dairy,
            gluten and other allergens, so we cannot guarantee an allergen-free preparation area.
          </p>
          <h2>Contact</h2>
          <p>
            {contactParts(details)}
          </p>
        </>
      ),
    },
    privacy: {
      title: "Privacy policy",
      body: (
        <>
          <p>
            {name} collects the minimum needed to serve you: the table or pickup number, the items you
            order{online ? ", the amount, and — when you pay online — the payment reference returned by our payment gateway." : " and the amount."}
          </p>
          <h2>What we do not collect</h2>
          <p>
            We do not ask for your name, email, {members ? "" : "phone number "}or address to place an order, and we never
            receive your UPI PIN.
            {online && !members
              ? " Your UPI PIN stays with your UPI app and your bank. To pay online, you give a mobile number, which we pass to Cashfree Payments for that payment (under its own privacy policy) and do not keep on our servers. To speed up later payments, it is stored only on your device, and you can change it at any time on the payment screen."
              : ""}
            {online && members
              ? " Your UPI PIN stays with your UPI app and your bank. To pay online, you give a mobile number, which we pass to Cashfree Payments for that payment (under its own privacy policy). It is also saved on your device to speed up later payments, and kept by us for the stamp card described below."
              : ""}
          </p>
          {members && (
            <>
              <h2>Stamp card{loyalty.offers ? " and WhatsApp offers" : ""}</h2>
              <p>
                <strong>What we store:</strong> your 10-digit mobile number (given when you pay online, or added in the cart),
                which of your orders it was used for, the stamps and rewards on your card
                {loyalty.offers ? ", and whether and when you agreed to or declined WhatsApp offers" : ""}.
              </p>
              <p>
                <strong>Why:</strong> only to run {name}&apos;s stamp card
                {loyalty.offers ? " and, if you ticked “Send me offers”, to send you the occasional offer on WhatsApp" : ""}.
                Your number is used by {name} alone: it is never shared with other cafés, sold, or shown in full on any
                screen. {loyalty.offers ? "Every offer says “Reply STOP to opt out”, and we stop as soon as you do." : ""}
              </p>
              <p>
                <strong>How long:</strong> stamps expire after the time shown on your card. Your number and card history are
                kept until you ask us to delete them, or until {name} stops using CornerQR.
              </p>
              <p>
                <strong>Deletion:</strong> {reachUs(details, { lead: "Call", writeLead: "write to" })}, and we will delete your number,
                your stamps and your offer history.
              </p>
            </>
          )}
          <h2>Payments</h2>
          {online ? (
            <p>
              Online payments are processed by our payment gateway under its own privacy policy. We
              receive only a confirmation, an amount and a payment identifier so we can match the payment
              to your order.
            </p>
          ) : (
            <p>
              Payments are taken in person at the counter. We record only that your order was paid, so
              we can match the payment to your order.
            </p>
          )}
          <h2>Retention</h2>
          <p>
            Order records are kept for accounting and dispute resolution, then deleted. We do not sell
            or rent data to anyone.
          </p>
          <h2>Your choices</h2>
          <p>
            {reachUs(details, { lead: "Call", writeLead: "write to" })} to ask what we hold about an order, or
            to have it deleted where we are not required to keep it.
          </p>
        </>
      ),
    },
    refund: {
      title: "Cancellation and refund policy",
      body: (
        <>
          <p>
            Because food is prepared to order, cancellation is only possible before the kitchen starts
            preparing it. Ask staff as soon as possible.
          </p>
          <h2>When we refund in full</h2>
          <ul className="legal-list">
            <li>You were charged but the order was never prepared.</li>
            <li>An item you paid for was unavailable and you do not want a replacement.</li>
            <li>You were charged twice for the same order.</li>
            <li>The amount charged does not match the amount shown when you ordered.</li>
          </ul>
          <h2>How refunds are paid</h2>
          {online ? (
            <p>
              Online UPI payments are refunded to the original UPI account through Cashfree Payments. We
              initiate them within 2 working days; your bank typically credits the amount in 5–7 working
              days. Payments made at the counter are refunded at the counter.
            </p>
          ) : (
            <p>
              Refunds are made at the counter, in the same way you paid. If you have already left, contact
              us and we will arrange it.
            </p>
          )}
          <h2>What we cannot refund</h2>
          <p>
            Food already prepared and served, and orders cancelled after preparation has started, are
            not refundable. If something was wrong with your food, tell us while you are still there
            and we will make it right.
          </p>
          <h2>Requesting a refund</h2>
          <p>
            {reachUs(details, { lead: "Call", writeLead: "email" })} with your order number
            {online ? " and the payment reference" : ""}. {address ? `${name}, ${address}.` : `${name}.`}
          </p>
        </>
      ),
    },
  };
}

export default function Legal({ page: fixedPage }) {
  // Served from /c/:slug/<page>; an unknown page falls back to the landing page rather than a
  // policy page that does not exist.
  const params = useParams();
  const page = fixedPage || params.legal;
  const { config, error } = useSiteConfigState();
  const details = businessDetails(config);
  const pages = pagesFor(details, gatewayEnabled(config), config && config.loyalty);
  useCafeTitle(config, pages[page] ? pages[page].title : "", isCafeNotFound(error));
  if (!pages[page]) return <Navigate to={cafePath("")} replace />;
  const content = pages[page];

  // A policy page for a café that does not exist would only be placeholders for nobody.
  if (isCafeNotFound(error)) return <CafeNotFound />;

  // While the café's details are on their way, the page would flash "This café" before the real name,
  // and the payment wording could flip. If the config fails to load, the page still renders (without
  // contact details), so a policy page is never stuck on a spinner.
  if (!config && !error) {
    return (
      <main className="legal-page" aria-busy="true">
        <h1>{content.title}</h1>
        <p className="muted">Loading…</p>
      </main>
    );
  }

  return (
    <main className="legal-page">
      <Link className="back-link" to={cafePath("")}>
        ← Back to the menu
      </Link>
      <h1>{content.title}</h1>
      <p className="muted small">{[details.name, details.address].filter(Boolean).join(" · ")}</p>
      <div className="legal-body">{content.body}</div>
      <SiteFooter />
    </main>
  );
}
