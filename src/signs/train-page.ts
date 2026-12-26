import "../landing/site.css";
import "./train.css";
import { logo } from "../landing/site";
import type { Page } from "../main";
import { h } from "../shared/dom";
import { startCapture, type Capture, type CaptureError } from "./capture";
import { evaluate, type Evaluation } from "./classify";
import { EMPTY, exportDataset, loadDataset, mergeDatasets, parseDataset, type Dataset, type Sample } from "./dataset";
import { extractFeatures, type Frame } from "./features";
import { recognize, type Recognition } from "./recognize";
import { createSegmenter, type Segment, type SegmentKind } from "./segment";
import { drawFrame, playFeatures } from "./skeleton";
import { clearLocal, loadLocal, removeLocal, saveLocal } from "./store";
import { put, TRAIN_STRINGS, type TrainLang } from "./train-strings";
import { letterByGloss, LETTERS, signByGloss, SIGNS, type SignKind } from "./vocab";

const SERIES = 10;
const GOAL = 30;
const COUNTDOWN_S = 3;
const SIGNERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const TABS = ["record", "test", "check", "data"] as const;
type Tab = (typeof TABS)[number];

/** /train: record signs, check the recordings, try them live, measure how good they are, export them. */
export const trainPage: Page = (root) => {
  let lang: TrainLang = navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
  let t = TRAIN_STRINGS[lang];
  let tab: Tab = "record";
  let kind: SignKind = "sign";
  const chosen: Record<SignKind, string> = { sign: SIGNS[0]!.gloss, letter: LETTERS[0]!.gloss };
  let signer = "A";

  let published: Dataset = EMPTY;
  /** Recorded or imported here; the only part that is stored on the device. */
  let local: Dataset = EMPTY;
  let all: Dataset = EMPTY;
  /** Something was recorded or imported since the last export. */
  let unsaved = false;
  const warnings = new Set<"storeError" | "publishedError">();

  let camera: { capture: Capture; stage: "loading" | "running" } | null = null;
  let cameraError: CaptureError | null = null;
  let segmenter = createSegmenter(kind);
  let series: { left: number; countdown: number; timer: number } | null = null;
  let message = "";
  let lastTest: Recognition | null = null;
  let evaluation: Evaluation | "running" | null = null;
  let importNote = "";
  let confirmClear = false;
  let stopPlaying: (() => void)[] = [];
  let gone = false;

  const video = h("video", { class: "tr-video", playsinline: true, "aria-hidden": "true" });
  video.muted = true;
  const overlay = h("canvas", { class: "tr-overlay", "aria-hidden": "true" });
  const status = h("p", { class: "tr-status", role: "status" });
  const count = h("p", { class: "tr-count", "aria-hidden": "true", hidden: true });
  const view = h("div", { class: "tr-view" }, video, overlay, count, status);
  const cameraButtons = h("div", { class: "tr-row" });
  const cameraBox = h("div", { class: "tr-camera on-ink" }, view, cameraButtons);
  const head = h("header", { class: "tr-head" });
  const intro = h("div", { class: "tr-intro" });
  const tabs = h("nav", { class: "tr-tabs" });
  /** Who and what, or the text of a tab without a camera. */
  const above = h("div", { class: "tr-above" });
  /** Left of the camera: the sign to record, or what the recognition saw. */
  const card = h("div", { class: "tr-card" });
  /** How to record it. After the camera, so that a phone shows sign and camera together. */
  const notes = h("div", { class: "tr-card tr-notes" });
  const cover = h("section", { class: "tr-cover" }, card, cameraBox, notes);
  const below = h("div", { class: "tr-below" });
  const side = h("aside", { class: "tr-side" });
  const page = h("div", { class: "tr site paper" }, head, h("main", {}, intro, tabs, above, cover, below, side));

  const entries = () => (kind === "sign" ? SIGNS : LETTERS);
  const isMoving = () => kind === "letter" && letterByGloss.get(chosen.letter)!.moves;
  const wantedSegment = (): SegmentKind => (kind === "sign" ? "sign" : isMoving() ? "move" : "hold");
  const recorded = (gloss: string) => all.samples.filter((s) => s.kind === kind && s.gloss === gloss);
  const button = (label: string, onClick: () => void, props: Record<string, unknown> = {}) =>
    h("button", { type: "button", class: "btn", onClick, ...props }, label);

  function setLocal(next: Dataset): void {
    local = next;
    all = mergeDatasets(published, local);
    evaluation = null;
  }

  /** The page keeps working without storage; it only has to say so. */
  function watchStore(work: Promise<void>): void {
    work.catch((err: unknown) => {
      console.error(err);
      warnings.add("storeError");
      if (!gone) renderIntro();
    });
  }

  // ---- camera ----

  function startCamera(): void {
    if (camera || gone) return;
    cameraError = null;
    message = "";
    const capture = startCapture(video, {
      onReady() {
        if (camera) camera.stage = "running";
        renderCamera();
      },
      onFrame,
      onError(code) {
        stopSeries();
        camera = null;
        cameraError = code;
        renderAll();
      },
    });
    camera = { capture, stage: "loading" };
    renderCamera();
  }

  function stopCamera(): void {
    stopSeries();
    camera?.capture.close();
    camera = null;
    renderCamera();
  }

  function onFrame(frame: Frame): void {
    drawFrame(overlay, frame, video.videoWidth / video.videoHeight);
    if (tab === "record" && series?.countdown === 0) {
      for (const segment of segmenter.push(frame)) record(segment);
    } else if (tab === "test") {
      for (const segment of segmenter.push(frame)) {
        const result = recognize(segment, all);
        if (!result) continue;
        lastTest = result;
        renderCard();
        // The hold after a matched movement belongs to the same letter.
        if (result.match) break;
      }
    }
    renderStatus();
  }

  // ---- recording ----

  function startSeries(): void {
    if (series || camera?.stage !== "running") return;
    message = "";
    segmenter = createSegmenter(kind);
    const timer = window.setInterval(() => {
      if (!series) return;
      series.countdown--;
      if (series.countdown === 0) clearInterval(timer);
      renderStatus();
    }, 1000);
    series = { left: SERIES, countdown: COUNTDOWN_S, timer };
    renderAll();
  }

  function stopSeries(): void {
    if (!series) return;
    clearInterval(series.timer);
    series = null;
  }

  function record(segment: Segment): void {
    if (!series || segment.kind !== wantedSegment()) return;
    const features = extractFeatures(segment.frames);
    if (!features) return;
    if (kind === "sign" && !features.nose) {
      message = t.noBody;
      return;
    }
    message = "";
    const sample: Sample = { id: crypto.randomUUID(), kind, gloss: chosen[kind], signer, features };
    setLocal(mergeDatasets(local, { version: 1, samples: [sample] }));
    unsaved = true;
    watchStore(saveLocal([sample]));
    series.left--;
    if (series.left === 0) {
      stopSeries();
      message = t.done;
      renderAll();
    } else {
      renderCard();
      renderBelow();
      renderSide();
    }
  }

  function removeTake(sample: Sample): void {
    setLocal({ version: 1, samples: local.samples.filter((s) => s.id !== sample.id) });
    watchStore(removeLocal(sample.id));
    renderCard();
    renderBelow();
    renderSide();
  }

  // ---- data ----

  function download(): void {
    const url = URL.createObjectURL(new Blob([exportDataset(all)], { type: "application/json" }));
    h("a", { href: url, download: "dataset.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    unsaved = false;
  }

  async function importFile(file: File): Promise<void> {
    const result = parseDataset(await file.text());
    if (gone) return;
    if (!result.ok) importNote = `${t.importFailed} ${result.error}`;
    else {
      const known = new Set(all.samples.map((s) => s.id));
      const fresh = result.dataset.samples.filter((s) => !known.has(s.id));
      if (fresh.length) {
        setLocal(mergeDatasets(local, { version: 1, samples: fresh }));
        unsaved = true;
        watchStore(saveLocal(fresh));
      }
      importNote = put(t.imported, { n: fresh.length });
    }
    renderAll();
  }

  function deleteLocal(): void {
    confirmClear = false;
    unsaved = false;
    importNote = "";
    setLocal(EMPTY);
    watchStore(clearLocal());
    renderAll();
  }

  function runEvaluation(): void {
    evaluation = "running";
    renderBelow();
    // Let the browser paint first: with a full dataset this takes some seconds.
    setTimeout(() => {
      if (gone || evaluation !== "running") return;
      evaluation = evaluate(all, kind);
      renderBelow();
    }, 50);
  }

  // ---- navigation ----

  function pick(gloss: string): void {
    if (series) return;
    chosen[kind] = gloss;
    message = "";
    renderAll();
  }
  function setKind(next: SignKind): void {
    if (series || kind === next) return;
    kind = next;
    segmenter = createSegmenter(kind);
    lastTest = null;
    evaluation = null;
    message = "";
    renderAll();
  }
  function setTab(next: Tab): void {
    stopSeries();
    tab = next;
    message = "";
    importNote = "";
    confirmClear = false;
    segmenter.reset();
    if (camera && tab !== "record" && tab !== "test") stopCamera();
    renderAll();
  }
  function setLang(next: TrainLang): void {
    lang = next;
    t = TRAIN_STRINGS[lang];
    message = "";
    importNote = "";
    renderAll();
  }

  // ---- rendering ----

  function renderHead(): void {
    document.title = `${t.title} – ClassBridge`;
    document.documentElement.lang = lang;
    head.replaceChildren(
      logo(),
      h(
        "div",
        { class: "tr-lang", role: "group", "aria-label": "Sprache / Language" },
        ...(["de", "en"] as const).map((code) =>
          h(
            "button",
            { type: "button", class: "tr-toggle", lang: code, "aria-pressed": String(lang === code), onClick: () => setLang(code) },
            code === "de" ? "Deutsch" : "English",
          ),
        ),
      ),
    );
  }

  function renderIntro(): void {
    intro.replaceChildren(h("h1", {}, t.title), h("p", {}, t.intro), ...[...warnings].map((w) => h("p", { class: "tr-warning", role: "alert" }, t[w])));
  }

  function renderTabs(): void {
    tabs.replaceChildren(
      ...TABS.map((name) =>
        h("button", { type: "button", class: "tr-tab", "aria-current": name === tab ? "page" : null, onClick: () => setTab(name) }, t.tabs[name]),
      ),
    );
  }

  const kindToggle = () =>
    h(
      "div",
      { class: "tr-kinds", role: "group" },
      ...(["sign", "letter"] as const).map((k) =>
        h("button", { type: "button", class: "tr-toggle", "aria-pressed": String(k === kind), disabled: series !== null, onClick: () => setKind(k) }, t.kinds[k]),
      ),
    );

  function select(label: string, values: readonly string[], value: string, onPick: (v: string) => void): HTMLElement {
    const box = h(
      "select",
      { class: "tr-select", disabled: series !== null, onChange: () => onPick(box.value) },
      ...values.map((v) => h("option", { value: v }, v)),
    );
    box.value = value;
    return h("label", { class: "tr-field" }, h("span", {}, label), box);
  }

  function renderAbove(): void {
    if (tab === "data") {
      above.replaceChildren(h("p", {}, t.storage));
      return;
    }
    if (tab !== "record") {
      const text = tab === "check" ? t.checkHint : all.samples.some((s) => s.kind === kind) ? t.testHint : t.noData;
      above.replaceChildren(kindToggle(), h("p", {}, text));
      return;
    }
    above.replaceChildren(
      kindToggle(),
      select(t.person, SIGNERS, signer, (v) => {
        signer = v;
        renderBelow();
      }),
      select(t.what[kind], entries().map((e) => e.gloss), chosen[kind], pick),
      h("p", { class: "tr-hint" }, t.personHint),
    );
  }

  /** Thirty squares in rows of ten: one series fills one row. */
  function goalSquares(gloss: string): HTMLElement {
    const samples = recorded(gloss);
    const people = new Set(samples.map((s) => s.signer)).size;
    return h(
      "div",
      { class: "tr-goal" },
      h("div", { class: "tr-squares", "aria-hidden": "true" }, ...Array.from({ length: GOAL }, (_, i) => h("i", { class: i < samples.length && "is-full" }))),
      h("p", {}, h("b", {}, `${samples.length}/${GOAL}`), samples.length > 0 && ` · ${persons(people)}`),
    );
  }
  const persons = (n: number) => put(n === 1 ? t.person1 : t.persons, { n });

  function renderCard(): void {
    cover.hidden = tab !== "record" && tab !== "test";
    notes.hidden = tab !== "record";
    if (tab === "test") return renderTest();
    if (tab !== "record") return;
    const entry = (kind === "sign" ? signByGloss : letterByGloss).get(chosen[kind])!;
    const list = entries();
    const next = list[(list.findIndex((e) => e.gloss === entry.gloss) + 1) % list.length]!;
    card.replaceChildren(
      h("h2", { class: "tr-word", lang: "de" }, entry.gloss),
      kind === "sign" ? h("p", { class: "tr-reads" }, `${t.teacherReads} `, h("strong", { lang: "de" }, entry.de)) : "",
      goalSquares(entry.gloss),
    );
    notes.replaceChildren(
      h("a", { class: "site-link tr-link", href: entry.lookup, target: "_blank", rel: "noreferrer" }, t.lookup[kind]),
      h("p", {}, t.learnFirst),
      h("p", {}, kind === "sign" ? t.howSign : isMoving() ? t.howMove : t.howHold),
      button(put(t.next, { gloss: next.gloss }), () => pick(next.gloss), { class: "site-btn tr-next", disabled: series !== null }),
    );
  }

  function statusText(): string {
    if (!camera) return cameraError ? t.errors[cameraError] : t.cameraOff;
    if (camera.stage === "loading") return t.loading;
    if (!series) return message || t.ready;
    if (series.countdown > 0) return t.countdown;
    const take = put(t.take, { n: SERIES - series.left + 1, all: SERIES });
    return message ? `${take}. ${message}` : take;
  }

  /** Runs for every camera picture, so it only touches the page when something changed. */
  function renderStatus(): void {
    const text = statusText();
    if (status.textContent !== text) status.textContent = text;
    const seconds = String(series?.countdown || "");
    if (count.textContent !== seconds) {
      count.textContent = seconds;
      count.hidden = !seconds;
    }
  }

  function renderCamera(): void {
    if (gone) return;
    view.classList.toggle("is-off", !camera);
    const buttons: HTMLElement[] = [];
    if (!camera) buttons.push(button(t.startCamera, startCamera, { class: "btn tr-go" }));
    else if (series) {
      buttons.push(
        button(t.stop, () => {
          stopSeries();
          renderAll();
        }, { class: "btn tr-go" }),
      );
    } else {
      if (tab === "record") buttons.push(button(t.start, startSeries, { class: "btn tr-go", disabled: camera.stage !== "running" }));
      buttons.push(button(t.stopCamera, stopCamera));
    }
    cameraButtons.replaceChildren(...buttons);
    renderStatus();
  }

  function renderTakes(): void {
    const own = new Set(local.samples.map((s) => s.id));
    const takes = all.samples.filter((s) => s.kind === kind && s.gloss === chosen[kind] && s.signer === signer);
    const cards = takes.map((sample, i) => {
      const canvas = h("canvas", { width: 150, height: 130, "aria-hidden": "true" });
      stopPlaying.push(playFeatures(canvas, sample.features));
      return h(
        "li",
        { class: "tr-take" },
        canvas,
        h("span", {}, `${i + 1} · ${(sample.features.ms / 1000).toFixed(1)} s`),
        own.has(sample.id)
          ? button(t.remove, () => removeTake(sample), { "aria-label": put(t.removeLabel, { n: i + 1 }) })
          : h("span", { class: "tr-hint" }, t.published),
      );
    });
    below.replaceChildren(
      h("h2", { class: "tr-h2" }, put(t.takes, { who: signer })),
      // Newest first: that is the one to check right now.
      cards.length ? h("ul", { class: "tr-takes" }, ...cards.reverse()) : h("p", { class: "tr-hint" }, t.noTakes),
      cards.length ? h("p", { class: "tr-hint" }, t.mirrorHint) : "",
    );
  }

  function renderTest(): void {
    if (!lastTest) {
      card.replaceChildren(h("p", { class: "tr-word tr-waiting" }, t.nothingYet));
      return;
    }
    const { match, ranked } = lastTest;
    const entry = match && (kind === "sign" ? signByGloss : letterByGloss).get(match.gloss);
    card.replaceChildren(
      entry
        ? h("div", { class: "tr-result", lang: "de" }, h("strong", {}, entry.de), kind === "sign" && h("span", {}, entry.gloss))
        : h("p", { class: "tr-rejected" }, t.rejected),
      h("h2", { class: "tr-h2" }, t.closest),
      h(
        "ol",
        { class: "tr-ranked" },
        ...ranked
          .slice(0, 3)
          .map((r) => h("li", {}, h("strong", { lang: "de" }, r.gloss), h("span", {}, put(t.distance, { d: r.distance.toFixed(2), l: r.limit.toFixed(2) })))),
      ),
    );
  }

  function renderEvaluation(): void {
    const running = evaluation === "running";
    const parts: HTMLElement[] = [button(running ? t.checking : t.check, runEvaluation, { class: "site-btn site-btn-main tr-start", disabled: running })];
    if (evaluation && evaluation !== "running") {
      const e = evaluation;
      if (e.accuracy !== null) {
        const counts = [put(t.correct, { n: e.correct, all: e.tested }), put(t.rejectedCount, { n: e.rejected }), put(t.wrong, { n: e.wrong })];
        parts.push(h("div", { role: "status" }, h("p", { class: "tr-big" }, `${Math.round(e.accuracy * 100)} %`), h("p", {}, counts.join(" · "))));
      }
      parts.push(h("p", { class: e.method === "leave-one-person-out" ? null : "tr-warning" }, t.methods[e.method]));
      if (e.accuracy !== null) parts.push(h("p", {}, put(t.glosses, { n: e.glosses })));
      if (e.skipped) parts.push(h("p", {}, put(t.skipped, { n: e.skipped })));
      if (e.confusions.length) {
        parts.push(
          h("h2", { class: "tr-h2" }, t.confusions),
          h("ul", { class: "tr-ranked" }, ...e.confusions.map((c) => h("li", {}, put(t.confusion, { truth: c.truth, predicted: c.predicted, n: c.count })))),
        );
      }
    }
    below.replaceChildren(...parts);
  }

  function renderData(): void {
    const n = local.samples.length;
    const file = h("input", {
      type: "file",
      accept: "application/json,.json",
      hidden: true,
      onChange: () => {
        const picked = file.files?.[0];
        if (picked) void importFile(picked);
      },
    });
    const askClear = () => {
      confirmClear = !confirmClear;
      renderBelow();
    };
    below.replaceChildren(
      h("p", {}, h("strong", {}, put(t.local, { n })), ` · ${put(t.publishedCount, { n: published.samples.length })}`),
      h(
        "div",
        { class: "tr-row" },
        button(t.export, download, { class: "site-btn site-btn-main tr-export", disabled: all.samples.length === 0 }),
        button(t.import, () => file.click()),
        file,
      ),
      h("p", { class: "tr-hint" }, t.importHint),
      h("p", { role: "status", class: "tr-note" }, importNote),
      confirmClear
        ? h("div", { class: "tr-warning", role: "alert" }, h("p", {}, put(t.clearSure, { n })), h("div", { class: "tr-row" }, button(t.clearYes, deleteLocal), button(t.clearNo, askClear)))
        : h("div", {}, button(t.clear, askClear, { disabled: n === 0 })),
    );
  }

  function renderBelow(): void {
    for (const stop of stopPlaying) stop();
    stopPlaying = [];
    if (tab === "record") renderTakes();
    else if (tab === "test") below.replaceChildren();
    else if (tab === "check") renderEvaluation();
    else renderData();
  }

  function renderSide(): void {
    const counts = new Map<string, { n: number; people: Set<string> }>();
    for (const s of all.samples) {
      if (s.kind !== kind) continue;
      const c = counts.get(s.gloss) ?? { n: 0, people: new Set<string>() };
      c.n++;
      c.people.add(s.signer);
      counts.set(s.gloss, c);
    }
    const item = ({ gloss }: { gloss: string }) => {
      const c = counts.get(gloss);
      const n = c?.n ?? 0;
      return h(
        "button",
        {
          type: "button",
          class: "tr-item",
          "aria-current": tab === "record" && gloss === chosen[kind] ? "true" : null,
          disabled: series !== null,
          onClick: () => {
            if (tab !== "record") setTab("record");
            pick(gloss);
          },
        },
        h("span", { class: "tr-gloss", lang: "de" }, gloss),
        h("span", { class: "tr-n" }, c ? `${n}/${GOAL} · ${persons(c.people.size)}` : `0/${GOAL}`),
        h("span", { class: "tr-bar", "aria-hidden": "true" }, h("i", { style: `inline-size: ${Math.min(100, (n / GOAL) * 100)}%` })),
      );
    };
    const scroll = side.querySelector(".tr-list")?.scrollTop ?? 0;
    side.replaceChildren(
      h("h2", { class: "tr-h2" }, t.progress),
      h("p", { class: "tr-hint" }, t.progressHint),
      h("ul", { class: "tr-list" }, ...entries().map((e) => h("li", {}, item(e)))),
    );
    side.querySelector(".tr-list")!.scrollTop = scroll;
  }

  function renderAll(): void {
    if (gone) return;
    const controls = (area: Element) => [...area.querySelectorAll<HTMLElement>("a, button, select")];
    const area = [head, tabs, above, card, cameraButtons, notes, below, side].find((x) => x.contains(document.activeElement));
    const index = area ? controls(area).indexOf(document.activeElement as HTMLElement) : -1;
    renderHead();
    renderIntro();
    renderTabs();
    renderAbove();
    renderCard();
    renderCamera();
    renderBelow();
    renderSide();
    // Keyboard users stay where they were, although the buttons are new.
    if (area && index >= 0) controls(area)[index]?.focus({ preventScroll: true });
  }

  const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
    if (unsaved) event.preventDefault();
  };
  addEventListener("beforeunload", warnBeforeLeaving);

  root.replaceChildren(page);
  renderAll();

  void Promise.allSettled([loadDataset(), loadLocal()]).then(([fromServer, fromDevice]) => {
    if (gone) return;
    if (fromServer.status === "fulfilled") published = fromServer.value;
    else {
      console.error(fromServer.reason);
      warnings.add("publishedError");
    }
    if (fromDevice.status === "rejected") {
      console.error(fromDevice.reason);
      warnings.add("storeError");
    }
    // Something may already have been recorded while this was loading.
    setLocal(fromDevice.status === "fulfilled" ? mergeDatasets(fromDevice.value, local) : local);
    renderAll();
  });

  return () => {
    gone = true;
    removeEventListener("beforeunload", warnBeforeLeaving);
    stopSeries();
    camera?.capture.close();
    for (const stop of stopPlaying) stop();
    page.remove();
  };
};
