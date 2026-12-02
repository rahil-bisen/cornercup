// Server-side render of the CornerQR homepage, used only at build time (scripts/prerender.mjs) to put
// the real homepage HTML into dist/home.html. The client hydrates it (see src/main.jsx).
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import Home from "./pages/Home.jsx";
import { MotionRoot } from "./lib/motionRoot.jsx";

export function render() {
  return renderToString(
    <MemoryRouter initialEntries={["/"]}>
      <MotionRoot>
        <Home />
      </MotionRoot>
    </MemoryRouter>
  );
}
