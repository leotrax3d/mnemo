import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initLocale } from "./i18n";
import { LocaleBoundary } from "./i18n/locale-boundary";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

initLocale();

/** Dev-only renderer gallery (not part of production builds). */
const Gallery = import.meta.env.DEV ? lazy(() => import("./dev/gallery")) : null;
const isGallery = Gallery !== null && location.pathname.replace(/\/+$/, "") === "/dev/gallery";

createRoot(root).render(
  <StrictMode>
    <LocaleBoundary>
      {isGallery && Gallery ? (
        <Suspense>
          <Gallery />
        </Suspense>
      ) : (
        <App />
      )}
    </LocaleBoundary>
  </StrictMode>,
);
