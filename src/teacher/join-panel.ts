import QRCode from "qrcode";
import { h } from "../shared/dom";
import { LANG_INFO, LANGS, type Lang } from "../shared/langs";
import type { Strings } from "./strings";

/** The students reading this do not know German yet, so the instruction comes in every language. */
const SCAN: Record<Lang, string> = {
  ar: "امسح الرمز",
  uk: "Відскануй код",
  tr: "Kodu tara",
  ru: "Отсканируй код",
  pl: "Zeskanuj kod",
  ro: "Scanează codul",
  en: "Scan the code",
  "de-simple": "Scann den Code",
};

/** Dark modules as one SVG path, so the QR code stays sharp on a projector. */
export function qrSvg(url: string): SVGSVGElement {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
  const quiet = 3;
  let d = "";
  for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  const size = modules.size + 2 * quiet;
  svg.setAttribute("viewBox", `${-quiet} ${-quiet} ${size} ${size}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

/** Languages in the room, each in its own name: this is read by students on the projector. */
export function createLangList() {
  const el = h("ul", { class: "tv-langs" });
  const items = new Map<Lang, HTMLElement>();
  return {
    el,
    update(langs: Partial<Record<Lang, number>>) {
      for (const lang of LANGS) {
        const n = langs[lang] ?? 0;
        let item = items.get(lang);
        if (!item && n) {
          item = h("li", {}, h("bdi", { lang: LANG_INFO[lang].bcp47 }, LANG_INFO[lang].self), " ", h("b"));
          items.set(lang, item);
          el.append(item);
        }
        if (!item) continue;
        item.hidden = n === 0;
        item.querySelector("b")!.textContent = String(n);
      }
    },
  };
}

/** Code, address and QR, used on the join screen and again as an overlay during the lesson. */
export function createJoinPanel(code: string, joinUrl: string) {
  const label = h("p", { class: "tv-join-label" });
  const how = h("p", { class: "tv-join-how" });
  const qr = qrSvg(joinUrl);
  const address = joinUrl.replace(/^https?:\/\//, "").replace(/\/\d{4}$/, "");
  const el = h(
    "div",
    { class: "tv-join" },
    h(
      "div",
      { class: "tv-join-text" },
      label,
      h("p", { class: "tv-join-code", "aria-label": code.split("").join(" ") }, code),
      how,
      h("p", { class: "tv-join-url", dir: "ltr" }, address),
      h("ul", { class: "tv-scan" }, ...LANGS.map((l) => h("li", { lang: LANG_INFO[l].bcp47, dir: LANG_INFO[l].dir }, SCAN[l]))),
    ),
    h("div", { class: "tv-qr" }),
  );
  el.querySelector(".tv-qr")!.append(qr);
  return {
    el,
    paint(t: Strings) {
      label.textContent = t.roomCode;
      how.textContent = t.joinHow;
      qr.setAttribute("aria-label", t.qrAlt);
    },
  };
}
