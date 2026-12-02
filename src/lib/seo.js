// Per-page title, description and canonical address. index.html carries the homepage's; each page that
// search engines index sets its own when it mounts, so moving between pages never leaves the wrong one.
export function setPageMeta({ title, description, path }) {
  document.title = title;
  const set = (selector, attr, value) => {
    const el = document.head.querySelector(selector);
    if (el) el.setAttribute(attr, value);
  };
  set('meta[name="description"]', "content", description);
  set('link[rel="canonical"]', "href", `https://cornerqr.in${path}`);
}
