import "./camera.css";
import { h } from "../shared/dom";
import { LANG_INFO, type Lang } from "../shared/langs";
import { startCapture, type Capture, type CaptureError } from "./capture";
import { warmUp } from "./classify";
import { EMPTY, loadDataset, type Dataset } from "./dataset";
import type { Frame } from "./features";
import { appendLetter, recognize } from "./recognize";
import { createSegmenter } from "./segment";
import { drawFrame } from "./skeleton";
import { fill, phrase, STRINGS } from "./strings";
import { GROUPS, LETTERS, SIGNS, SPELLED_GLOSS, letterByGloss, signByGloss, type SignEntry, type SignKind } from "./vocab";

/** Time to stop a wrong result before the teacher sees it. */
const COUNTDOWN_MS = 1500;
const HINT_MS = 3000;
/** A short dropout of the body detection should not make the hint flicker. */
const NO_BODY_MS = 1500;
const MAX_WORD = 40;

export interface SignCameraOptions {
  ui: Lang;
  onSign(sign: { gloss: string; de: string }): void;
  onClose(): void;
}

type Stage = "off" | "loading" | "running" | "error";

/** Camera with sign recognition plus a grid of the same sentences to tap. Returns the cleanup function. */
export function mountSignCamera(root: HTMLElement, opts: SignCameraOptions): () => void {
  const t = STRINGS[opts.ui];
  const { dir, bcp47 } = LANG_INFO[opts.ui];

  let gone = false;
  let mode: SignKind = "sign";
  let stage: Stage = "off";
  let error: CaptureError | null = null;
  let dataset: Dataset | null = null;
  let dataFailed = false;
  let capture: Capture | null = null;
  let segmenter = createSegmenter(mode);
  let pending: { sign: SignEntry; timer: number } | null = null;
  let word: string[] = [];
  let hintUntil = 0;
  let bodySeen = 0;

  const video = h("video", { class: "sc-video", playsinline: true, "aria-hidden": "true" });
  video.muted = true;
  const overlay = h("canvas", { class: "sc-overlay", "aria-hidden": "true" });
  const status = h("p", { class: "sc-status", role: "status" });
  const bar = h("div", { class: "sc-bar", hidden: true });
  const view = h("div", { class: "sc-view" }, video, overlay, status, bar);
  const notice = h("div", { class: "sc-notice" });
  const wordText = h("p", { class: "sc-word-text", lang: "de", dir: "ltr", role: "status" });
  const deleteButton = h("button", { type: "button", class: "sc-btn", onClick: () => setWord(word.slice(0, -1)) }, t.deleteLast);
  const sendButton = h("button", { type: "button", class: "sc-btn sc-btn-send", onClick: sendWord }, t.sendWord);
  const wordBox = h("section", { class: "sc-word" }, h("h3", { class: "sc-title" }, t.word), wordText, h("div", { class: "sc-word-actions" }, deleteButton, sendButton));
  const vocabulary = h("p");
  const grid = h("section", { class: "sc-grid" });

  const modeButton = (kind: SignKind, label: string) =>
    h("button", { type: "button", class: "sc-mode", "aria-pressed": String(kind === mode), onClick: () => setMode(kind) }, label);
  const modeButtons = { sign: modeButton("sign", t.signs), letter: modeButton("letter", t.letters) };

  const el = h(
    "div",
    { class: "sc-root on-ink", dir, lang: bcp47 },
    h(
      "div",
      { class: "sc-inner" },
      h("div", { class: "sc-modes", role: "group", "aria-label": t.modes }, modeButtons.sign, modeButtons.letter),
      notice,
      view,
      wordBox,
      h("div", { class: "sc-honest" }, h("p", {}, t.onDevice), vocabulary),
      grid,
      h("button", { type: "button", class: "sc-btn", onClick: () => opts.onClose() }, t.close),
    ),
  );
  el.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (pending) clearPending();
    else opts.onClose();
  });

  const recordedCount = (kind: SignKind) => new Set((dataset?.samples ?? []).filter((s) => s.kind === kind).map((s) => s.gloss)).size;

  function setStatus(text: string): void {
    // Only on change, or a screen reader would repeat it 30 times a second.
    if (status.textContent !== text) status.textContent = text;
  }

  function startCamera(): void {
    if (gone || capture) return;
    stage = "loading";
    error = null;
    capture = startCapture(video, {
      onReady() {
        stage = "running";
        bodySeen = performance.now();
        render();
      },
      onFrame,
      onError(code) {
        capture = null;
        stage = "error";
        error = code;
        clearPending();
        render();
      },
    });
    render();
  }

  function stopCamera(): void {
    capture?.close();
    capture = null;
    stage = "off";
  }

  function onFrame(frame: Frame): void {
    if (gone) return;
    drawFrame(overlay, frame, video.videoWidth / video.videoHeight);
    // While a result is waiting to be sent, further movement (like lowering the hands) means nothing.
    if (pending) return;

    if (frame.pose) bodySeen = frame.t;
    for (const segment of segmenter.push(frame)) {
      const match = recognize(segment, dataset ?? EMPTY)?.match;
      const sign = match && signByGloss.get(match.gloss);
      const letter = match && letterByGloss.get(match.gloss);
      if (mode === "sign" && sign) return propose(sign);
      if (mode === "letter" && letter) {
        setWord(appendLetter(word, letter.gloss));
        // The hold right after a moving letter is still the same letter.
        break;
      }
      if (segment.kind === "sign" && recordedCount("sign") > 0) hintUntil = frame.t + HINT_MS;
    }
    if (mode === "sign" && frame.t - bodySeen > NO_BODY_MS) setStatus(t.stepBack);
    else if (segmenter.active) setStatus(t.watching);
    else if (frame.t < hintUntil) setStatus(t.notRecognised);
    else setStatus(mode === "sign" ? t.ready : t.readyLetters);
  }

  /** Shows what was recognised and sends it only if nobody objects. */
  function propose(sign: SignEntry): void {
    hintUntil = 0;
    pending = {
      sign,
      timer: window.setTimeout(() => {
        clearPending();
        opts.onSign({ gloss: sign.gloss, de: sign.de });
      }, COUNTDOWN_MS),
    };
    const own = phrase(sign.gloss, opts.ui);
    bar.replaceChildren(
      h(
        "div",
        { class: "sc-bar-text", role: "alert" },
        h("p", { class: "sc-bar-own" }, own),
        own !== sign.de && h("p", { class: "sc-bar-de", lang: "de", dir: "ltr" }, sign.de),
        h("p", { class: "sc-bar-note" }, t.sending),
      ),
      h("div", { class: "sc-count", style: `animation-duration: ${COUNTDOWN_MS}ms`, "aria-hidden": "true" }),
      h("button", { type: "button", class: "sc-cancel", onClick: clearPending }, t.cancel),
    );
    bar.hidden = false;
    status.hidden = true;
  }

  function clearPending(): void {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
    bar.hidden = true;
    bar.replaceChildren();
    status.hidden = false;
    segmenter.reset();
  }
  function setMode(next: SignKind): void {
    if (mode === next) return;
    clearPending();
    mode = next;
    segmenter = createSegmenter(mode);
    hintUntil = 0;
    renderGrid();
    render();
    if (stage === "off" && recordedCount(mode) > 0) startCamera();
  }

  function setWord(next: string[]): void {
    word = next.slice(0, MAX_WORD);
    renderWord();
  }

  function sendWord(): void {
    if (!word.length) return;
    opts.onSign({ gloss: SPELLED_GLOSS, de: word.join("") });
    setWord([]);
  }

  function renderWord(): void {
    wordBox.hidden = mode !== "letter";
    wordText.textContent = word.join("") || "–";
    deleteButton.disabled = sendButton.disabled = word.length === 0;
  }

  /** The tapped button answers for a moment. Whether it arrived is for the page around it to say. */
  function flash(button: HTMLElement): void {
    button.classList.add("is-tapped");
    setTimeout(() => button.classList.remove("is-tapped"), 900);
  }

  function renderGrid(): void {
    if (mode === "letter") {
      grid.replaceChildren(
        h("h3", { class: "sc-title" }, t.tapLetters),
        h(
          "div",
          { class: "sc-keys", lang: "de", dir: "ltr" },
          ...LETTERS.map((l) => h("button", { type: "button", class: "sc-key", onClick: () => setWord([...word, l.gloss]) }, l.gloss)),
        ),
      );
      return;
    }
    grid.replaceChildren(
      h("h3", { class: "sc-title" }, t.tapSigns),
      ...GROUPS.map((group) =>
        h(
          "div",
          { class: "sc-group" },
          h("h4", { class: "sc-group-title" }, t.groups[group]),
          h(
            "div",
            { class: "sc-phrases" },
            ...SIGNS.filter((s) => s.group === group).map((s) => {
              const own = phrase(s.gloss, opts.ui);
              const button = h(
                "button",
                {
                  type: "button", class: "sc-phrase",
                  onClick: () => {
                    clearPending();
                    flash(button);
                    opts.onSign({ gloss: s.gloss, de: s.de });
                  },
                },
                h("span", {}, own),
                own !== s.de && h("span", { class: "sc-phrase-de", lang: "de", dir: "ltr" }, s.de),
              );
              return button;
            }),
          ),
        ),
      ),
    );
  }

  function render(): void {
    if (gone) return;
    for (const [kind, button] of Object.entries(modeButtons)) button.setAttribute("aria-pressed", String(kind === mode));
    view.hidden = stage === "off" || stage === "error";
    if (stage === "loading") setStatus(t.loading);

    const recorded = recordedCount(mode);
    vocabulary.textContent = fill(t.vocabulary, { n: recordedCount("sign"), all: SIGNS.length });
    vocabulary.hidden = !dataset || mode !== "sign";
    const missing = dataset !== null && recorded === 0;
    const messages = [error && t.errors[error], dataFailed ? t.dataError : missing && (mode === "sign" ? t.noSigns : t.noLetters)];
    const canStart = stage === "error" || (stage === "off" && dataset !== null);
    notice.replaceChildren(
      ...messages.flatMap((m) => (m ? [h("p", {}, m)] : [])),
      ...(canStart ? [h("button", { type: "button", class: "sc-btn", onClick: startCamera }, stage === "error" ? t.retry : t.tryCamera)] : []),
    );
    notice.hidden = notice.childElementCount === 0;
    renderWord();
  }

  root.append(el);
  renderGrid();
  render();

  loadDataset()
    .catch((err: unknown) => {
      console.error(err);
      dataFailed = true;
      return EMPTY;
    })
    .then((loaded) => {
      if (gone) return;
      dataset = loaded;
      warmUp(dataset, "sign");
      warmUp(dataset, "letter");
      // No recordings, nothing to recognise: then the camera stays off unless the student wants it.
      if (recordedCount(mode) > 0) startCamera();
      render();
    });

  return () => {
    if (gone) return;
    gone = true;
    clearPending();
    stopCamera();
    el.remove();
  };
}
