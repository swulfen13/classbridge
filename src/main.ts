import "./styles/base.css";
import { appUrl } from "./shared/url";

/** A page renders into root and may return a cleanup function. */
export type Page = (root: HTMLElement, param?: string) => void | (() => void);

const routes: [RegExp, () => Promise<Page>][] = [
  [/^\/$/, async () => (await import("./landing/page")).landingPage],
  [/^\/teacher$/, async () => (await import("./teacher/page")).teacherPage],
  [/^\/join(?:\/(\d{4}))?$/, async () => (await import("./student/page")).studentPage],
  [/^\/train$/, async () => (await import("./signs/train-page")).trainPage],
  [/^\/demo$/, async () => (await import("./demo/page")).demoPage],
  [/^\/privacy$/, async () => (await import("./privacy/page")).privacyPage],
];

const root = document.querySelector<HTMLElement>("#app")!;
const path = `/${location.pathname.slice(appUrl().length).replace(/\/+$/, "")}`;
const route = routes.find(([re]) => re.test(path));

if (route) {
  const page = await route[1]();
  page(root, route[0].exec(path)?.[1]);
} else {
  location.replace(appUrl());
}
