import QRCode from "qrcode";
import { h } from "../shared/dom";
import { LANG_INFO, LANGS, type Lang } from "../shared/langs";
import { icon } from "./icons";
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

/** Without a server only windows of this browser can join. They open phone-sized and side by side, so the teacher's window stays visible. */
function createStudentButton(joinUrl: string) {
  const text = h("span");
  let opened = 0;
  const el = h(
    "button",
    {
      class: "site-btn site-btn-main tv-student",
      type: "button",
      onclick: () => {
        const left = Math.max(0, screen.availWidth - 410 * ((opened++ % 3) + 1));
        window.open(joinUrl, "_blank", `popup,width=400,height=800,top=40,left=${left}`);
      },
    },
    icon("phone"),
    text,
  );
  return { el, text };
}

/** Code plus the way in (QR code and address, or student windows). Used on the start screen and again during the lesson. */
export function createJoinPanel(code: string, joinUrl: string, phonesCanJoin: boolean) {
  const label = h("h1", { class: "tv-join-label" });
  // One digit per square, the way pupils write numbers in a maths exercise book.
  const digits = h("p", { class: "tv-join-code", role: "img", "aria-label": code.split("").join(" ") }, ...code.split("").map((digit) => h("span", {}, digit)));
  const how = h("p", { class: "tv-join-how" });
  if (!phonesCanJoin) {
    const student = createStudentButton(joinUrl);
    const el = h("div", { class: "tv-join is-local" }, h("div", { class: "tv-join-text" }, label, digits, how, student.el));
    return {
      el,
      paint(t: Strings, students = 0) {
        label.textContent = t.roomCode;
        how.textContent = t.thisBrowserOnly;
        student.text.textContent = students ? t.openAnother : t.openStudent;
        // Once somebody is in, starting the lesson is the next step.
        student.el.classList.toggle("site-btn-main", students === 0);
      },
    };
  }
  const qr = qrSvg(joinUrl);
  const address = joinUrl.replace(/^https?:\/\//, "").replace(/\/?(\?code=)?\d{4}$/, "");
  const el = h(
    "div",
    { class: "tv-join" },
    h(
      "div",
      { class: "tv-join-text" },
      label,
      digits,
      how,
      h("p", { class: "tv-join-url", dir: "ltr" }, address),
      h("ul", { class: "tv-scan" }, ...LANGS.map((l) => h("li", { lang: LANG_INFO[l].bcp47, dir: LANG_INFO[l].dir }, SCAN[l]))),
    ),
    h("div", { class: "tv-qr" }),
  );
  el.querySelector(".tv-qr")!.append(qr);
  return {
    el,
    paint(t: Strings, _students = 0) {
      label.textContent = t.roomCode;
      how.textContent = t.joinHow;
      qr.setAttribute("aria-label", t.qrAlt);
    },
  };
}
