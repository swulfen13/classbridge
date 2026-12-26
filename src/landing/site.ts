import "./site.css";
import { h } from "../shared/dom";
import { appUrl } from "../shared/url";

const NS = "http://www.w3.org/2000/svg";

/** One stroked drawing in the colour of the text around it. */
export function drawing(viewBox: string, className: string, ...paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  for (const [key, value] of Object.entries({ viewBox, class: className, "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" }))
    svg.setAttribute(key, value);
  for (const d of paths) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The bridge of the favicon and the name. */
export function logo(): HTMLElement {
  const mark = drawing("2 6 28 22", "", "M4 10h24M7 26v-5a9 9 0 0 1 18 0v5");
  mark.setAttribute("stroke-width", "4");
  return h("a", { class: "site-logo", href: appUrl() }, mark, "ClassBridge");
}
