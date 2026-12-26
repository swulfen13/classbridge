/** Cloud first if it is configured, Chrome's own translator for whatever is still missing. */
import type { AnyLang } from "../shared/langs";
import type { Translator } from "../shared/types";
import { createCloud, type Cloud } from "./cloud";
import { createDevice, type DeviceTranslator, type Translations } from "./device";

export function createTranslator(cloud: Cloud = createCloud(), device: DeviceTranslator = createDevice()): Translator {
  return {
    async translate({ text, from, to, context }) {
      const wanted = [...new Set(to)];
      const t: Translations = {};
      // A question in easy German is already German.
      const same = (lang: AnyLang) => lang === from || (from === "de-simple" && lang === "de");
      for (const lang of wanted.filter(same)) t[lang] = text;

      const missing = () => wanted.filter((lang) => t[lang] === undefined);
      if (!text.trim() || !missing().length) return { ok: true, t };

      const inCloud = await cloud.translate({ text, from, to: missing(), context });
      if (inCloud.ok) Object.assign(t, inCloud.t);
      if (!missing().length) return { ok: true, t };

      const onDevice = await device.translate({ text, from, to: missing() });
      Object.assign(t, onDevice.t);
      if (Object.keys(t).length) return { ok: true, t };

      const error = inCloud.ok ? "failed" : inCloud.error;
      if (error !== "not_configured") return { ok: false, error };
      if (onDevice.failed) return { ok: false, error: "failed" };
      // Without the cloud there is no easy German. The student then reads the original, which is no fault.
      if (missing().every((lang) => lang === "de-simple")) return { ok: true, t };
      return { ok: false, error: "not_configured" };
    },

    support: async (lang) => ((await cloud.configured()) ? "ready" : device.support(lang)),

    // Straight to the device: an await in front of it would cost the click that Chrome asks for.
    download: (lang, onProgress) => device.download(lang, onProgress),
  };
}
