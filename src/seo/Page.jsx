// The layout every static CornerQR page shares (landing pages, city pages, guides, the free tool).
// Rendered to HTML at build time (src/seo/render.jsx) and shipped without the app script, so the page is
// fast and complete in the first byte. Plain <a> links: these pages are not inside the app's router.
import CqFooter from "../pages/CqFooter.jsx";
import { COMPANY } from "../pages/company.js";
import { IMAGES } from "./images.js";

const LOGO = (
  <svg width="30" height="30" viewBox="0 0 100 100" fill="none" aria-hidden="true"><rect width="100" height="100" rx="26" fill="#1c1210"/><path d="M24 30c-4 3.5 4 6 0 10M35 24c-4 3.5 4 6 0 10" stroke="#ffffff" strokeWidth="4.4" strokeLinecap="round" fill="none"/><g transform="translate(6,17) scale(.82)"><path d="M45 46A16 16 0 1 0 45 66" stroke="#f9f1e6" strokeWidth="9" strokeLinecap="round" fill="none"/><circle cx="68" cy="56" r="16" stroke="#e2562b" strokeWidth="9" fill="none"/><path d="M84 56V86" stroke="#e2562b" strokeWidth="9" strokeLinecap="round" fill="none"/><rect x="63" y="51" width="10" height="10" rx="3.2" fill="#f9f1e6"/></g></svg>
);

// "[text](/path)" becomes a link and "**text**" bold; everything else is plain text (React escapes it).
export function Rich({ text }) {
  const out = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    if (match[1]) {
      const external = /^https?:/.test(match[2]);
      out.push(
        <a key={match.index} href={match[2]} {...(external ? { rel: "noopener noreferrer", target: "_blank" } : {})}>
          {match[1]}
        </a>
      );
    } else out.push(<strong key={match.index}>{match[3]}</strong>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Shot({ name, first }) {
  const img = IMAGES[name];
  if (!img) throw new Error(`No image "${name}" in src/seo/images.js`);
  return (
    <figure className={`seo-shot seo-shot-${img.kind}`}>
      <img src={img.src} alt={img.alt} width={img.width} height={img.height} loading={first ? "eager" : "lazy"} decoding="async" {...(first ? { fetchpriority: "high" } : {})} />
      {img.caption && <figcaption>{img.caption}</figcaption>}
    </figure>
  );
}

export function Faq({ items, title, lang }) {
  return (
    <section className="seo-faq" aria-labelledby="faq-title">
      <h2 id="faq-title" className="cq-h">{title || (lang === "hi" ? "अक्सर पूछे जाने वाले सवाल" : "Questions cafés ask")}</h2>
      {/* <details>: open and close with no script, and every answer is in the HTML for search engines. */}
      {items.map(([q, a]) => (
        <details key={q} className="seo-qa">
          <summary>{q}</summary>
          <p><Rich text={a} /></p>
        </details>
      ))}
    </section>
  );
}

// A page body is a list of blocks: { h2 }, { h3 }, { p }, { ul }, { ol }, { img }, { table }, { note }, { cta }.
export function Blocks({ blocks, lang }) {
  let shots = 0;
  return blocks.map((b, i) => {
    if (b.h2) return <h2 key={i} className="cq-h seo-h2" id={b.id}>{b.h2}</h2>;
    if (b.h3) return <h3 key={i} className="cq-h seo-h3">{b.h3}</h3>;
    if (b.p) return <p key={i}><Rich text={b.p} /></p>;
    if (b.ul) return <ul key={i}>{b.ul.map((t) => <li key={t}><Rich text={t} /></li>)}</ul>;
    if (b.ol) return <ol key={i}>{b.ol.map((t) => <li key={t}><Rich text={t} /></li>)}</ol>;
    if (b.img) return <Shot key={i} name={b.img} first={shots++ === 0 && b.eager} />;
    if (b.note) return <p key={i} className="seo-note"><Rich text={b.note} /></p>;
    if (b.table)
      return (
        <div key={i} className="seo-tablewrap">
          <table className="seo-table">
            <thead><tr>{b.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>
              {b.table.rows.map((row) => (
                <tr key={row[0]}>{row.map((c, j) => (j === 0 ? <th key={j} scope="row"><Rich text={c} /></th> : <td key={j}><Rich text={c} /></td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    if (b.cta) return <Cta key={i} lang={lang} {...b.cta} />;
    throw new Error(`Unknown block ${JSON.stringify(b)}`);
  });
}

export function Cta({ title, text, lang }) {
  const hi = lang === "hi";
  return (
    <aside className="seo-cta">
      <p className="seo-cta-title cq-h">{title || (hi ? "अपने कैफ़े में मुफ़्त पायलट शुरू करें" : "Try CornerQR free for 14 days")}</p>
      <p>{text || (hi ? "हम आपका मेन्यू सेट कर देंगे और एक दिन में स्कैन करने लायक डेमो तैयार कर देंगे।" : "We set up your menu and send you a demo to scan within a day. No card needed for the pilot.")}</p>
      <div className="seo-cta-row">
        <a className="cq-btn cq-btn-accent" href={`https://wa.me/${COMPANY.whatsapp}`} rel="noopener noreferrer" target="_blank">{hi ? "WhatsApp पर संदेश भेजें" : "Start your free trial on WhatsApp"}</a>
        <a className="cq-btn cq-btn-light seo-btn-line" href="/#try">{hi ? "डेमो मेन्यू आज़माएँ" : "Try the demo menu"}</a>
      </div>
    </aside>
  );
}

function Header({ lang }) {
  const hi = lang === "hi";
  return (
    <header className="seo-head">
      <nav className="cq-wrap seo-nav" aria-label="CornerQR">
        <a href="/" className="seo-logo" aria-label="CornerQR home">{LOGO}<span className="cq-h">CornerQR</span></a>
        <div className="seo-links">
          <a href="/qr-code-menu">{hi ? "QR मेन्यू" : "QR menu"}</a>
          <a href="/pricing">{hi ? "कीमत" : "Pricing"}</a>
          <a href="/guides">{hi ? "गाइड" : "Guides"}</a>
          <a href="/contact" className="cq-btn cq-btn-accent cq-btn-sm">{hi ? "संपर्क करें" : "Contact us"}</a>
        </div>
      </nav>
    </header>
  );
}

function Crumbs({ crumbs }) {
  return (
    <nav className="seo-crumbs" aria-label="Breadcrumb">
      <ol>
        {crumbs.map(([name, path], i) => (
          <li key={path}>{i === crumbs.length - 1 ? <span aria-current="page">{name}</span> : <a href={path}>{name}</a>}</li>
        ))}
      </ol>
    </nav>
  );
}

export function Related({ links, lang }) {
  if (!links || !links.length) return null;
  return (
    <nav className="seo-related" aria-label={lang === "hi" ? "और पढ़ें" : "Related pages"}>
      <p className="cq-eyebrow cq-accent">{lang === "hi" ? "और पढ़ें" : "Keep reading"}</p>
      <ul>{links.map(([title, path]) => <li key={path}><a href={path}>{title}</a></li>)}</ul>
    </nav>
  );
}

export default function Page({ page, children }) {
  return (
    <div className="cqhome seo" lang={page.lang === "hi" ? "hi" : undefined}>
      <a className="seo-skip" href="#main">{page.lang === "hi" ? "मुख्य सामग्री पर जाएँ" : "Skip to content"}</a>
      <Header lang={page.lang} />
      <main id="main" className="cq-wrap seo-main">
        <Crumbs crumbs={page.crumbs} />
        <article className="seo-article">
          {page.eyebrow && <p className="cq-eyebrow cq-accent">{page.eyebrow}</p>}
          <h1 className="cq-h seo-h1">{page.h1}</h1>
          {page.byline && <p className="seo-byline">{page.byline}</p>}
          {page.lede && <p className="seo-lede"><Rich text={page.lede} /></p>}
          {children}
        </article>
      </main>
      <CqFooter />
    </div>
  );
}
