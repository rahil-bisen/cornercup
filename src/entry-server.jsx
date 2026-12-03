// Server-side rendering at build time only (scripts/prerender.mjs): the CornerQR homepage and company
// pages, which the client then hydrates (src/main.jsx), and the static marketing pages (src/seo).
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import Home, { FAQS, HOME_DESCRIPTION, HOME_TITLE } from "./pages/Home.jsx";
import { ContactPage, InfoPage, INFO_META } from "./pages/Info.jsx";
import { MotionRoot } from "./lib/motionRoot.jsx";

export { seoPages, ORGANIZATION, WEBSITE, SOFTWARE } from "./seo/render.jsx";
export const HOME = { title: HOME_TITLE, description: HOME_DESCRIPTION, faqs: FAQS };

function inRouter(path, element) {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <MotionRoot>{element}</MotionRoot>
    </MemoryRouter>
  );
}

export function render() {
  return inRouter("/", <Home />);
}

// The company pages: markup plus their own title and description for the head.
export function renderInfoPages() {
  return INFO_META.map(({ page, title, description }) => ({
    path: `/${page}`,
    title,
    description,
    markup: inRouter(`/${page}`, page === "contact" ? <ContactPage /> : <InfoPage page={page} />),
  }));
}
