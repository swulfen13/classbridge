const PATHS = {
  // A question mark: "I did not get this".
  unclear: ["M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z", "M9.5 9.6a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2.9-1.2 1.9", "M12 17h.01"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  ask: ["M4 5h16v11h-9l-4 4v-4H4z", "M8 9.5h8", "M8 12.5h5"],
  hand: ["M8 12V6a1.5 1.5 0 0 1 3 0v5", "M11 11V4.5a1.5 1.5 0 0 1 3 0V11", "M14 11V6a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7-3.5 0-4.8-1.7-6.3-4.5L3.3 13.5a1.5 1.5 0 0 1 2.6-1.5L8 15"],
  mic: ["M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4z", "M6 11.5a6 6 0 0 0 12 0", "M12 17.5V21"],
  stop: ["M7 7h10v10H7z"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  leave: ["M13 4H5v16h8", "M10 12h10", "M16.5 8.5L20 12l-3.5 3.5"],
  down: ["M12 5v14", "M6 13l6 6 6-6"],
  speaker: ["M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z", "M15.5 9a4 4 0 0 1 0 6", "M18 6.5a7.5 7.5 0 0 1 0 11"],
  globe: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M3.5 12h17", "M12 3.5c5 5 5 12 0 17c-5-5-5-12 0-17"],
} as const;

export type IconName = keyof typeof PATHS;

const SVG = "http://www.w3.org/2000/svg";

/** Line icons, always decorative: the button next to them carries the words. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `sv-icon sv-icon-${name}`);
  svg.setAttribute("aria-hidden", "true");
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
