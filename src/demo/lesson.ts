/**
 * The sample lesson: what the teacher says, what the students do, and when.
 * This is the only scripted part of the demo. Everything on the screens is the real app reacting to it.
 */
import type { Lang } from "../shared/langs";

export interface Sentence {
  de: string;
  t: Record<Lang, string>;
}

/** Terms follow data/glossary/glossary.json, so the caption and the chip under it use the same word. */
export const SENTENCES = {
  today: {
    de: "Heute addieren wir Brüche.",
    t: {
      ar: "اليوم نجمع الكسور.",
      uk: "Сьогодні ми додаємо дроби.",
      tr: "Bugün kesirleri topluyoruz.",
      ru: "Сегодня мы складываем дроби.",
      pl: "Dzisiaj dodajemy ułamki.",
      ro: "Astăzi adunăm fracții.",
      en: "Today we are adding fractions.",
      "de-simple": "Heute rechnen wir plus mit Brüchen.",
    },
  },
  parts: {
    de: "Der Zähler steht oben, der Nenner steht unten.",
    t: {
      ar: "البسط في الأعلى، والمقام في الأسفل.",
      uk: "Чисельник пишемо вгорі, а знаменник унизу.",
      tr: "Pay üstte, payda altta yazılır.",
      ru: "Числитель пишем сверху, а знаменатель снизу.",
      pl: "Licznik jest na górze, a mianownik na dole.",
      ro: "Numărătorul este sus, iar numitorul este jos.",
      en: "The numerator is at the top, the denominator is at the bottom.",
      "de-simple": "Der Zähler ist oben. Der Nenner ist unten.",
    },
  },
  task: {
    de: "Wir rechnen 1/2 + 1/4.",
    t: {
      ar: "نحسب 1/2 + 1/4.",
      uk: "Обчислюємо 1/2 + 1/4.",
      tr: "1/2 + 1/4 işlemini yapıyoruz.",
      ru: "Вычисляем 1/2 + 1/4.",
      pl: "Obliczamy 1/2 + 1/4.",
      ro: "Calculăm 1/2 + 1/4.",
      en: "We are working out 1/2 + 1/4.",
      "de-simple": "Unsere Aufgabe ist: 1/2 + 1/4.",
    },
  },
  common: {
    de: "Dafür braucht ihr zuerst einen gemeinsamen Nenner.",
    t: {
      ar: "لذلك تحتاجون أولاً إلى مقام مشترك.",
      uk: "Для цього вам спочатку потрібен спільний знаменник.",
      tr: "Bunun için önce ortak payda bulmanız gerekiyor.",
      ru: "Для этого вам сначала нужен общий знаменатель.",
      pl: "Do tego najpierw potrzebny jest wspólny mianownik.",
      ro: "Pentru asta aveți nevoie mai întâi de un numitor comun.",
      en: "For that you first need a common denominator.",
      "de-simple": "Zuerst braucht ihr einen gemeinsamen Nenner.",
    },
  },
  again: {
    de: "Ich erkläre es noch einmal einfacher.",
    t: {
      ar: "سأشرح ذلك مرة أخرى بشكل أبسط.",
      uk: "Поясню ще раз, простіше.",
      tr: "Daha basit bir şekilde tekrar anlatıyorum.",
      ru: "Объясню ещё раз, проще.",
      pl: "Wytłumaczę to jeszcze raz, prościej.",
      ro: "Vă explic încă o dată, mai simplu.",
      en: "I will explain it again, more simply.",
      "de-simple": "Ich erkläre es noch einmal. Jetzt mit einfachen Worten.",
    },
  },
  same: {
    de: "Bei beiden Brüchen muss unten die gleiche Zahl stehen.",
    t: {
      ar: "يجب أن يكون العدد في الأسفل هو نفسه في الكسرين.",
      uk: "В обох дробах унизу має бути однакове число.",
      tr: "İki kesirde de altta aynı sayı olmalı.",
      ru: "У обеих дробей внизу должно быть одинаковое число.",
      pl: "W obu ułamkach na dole musi być ta sama liczba.",
      ro: "La ambele fracții, jos trebuie să fie același număr.",
      en: "Both fractions need the same number at the bottom.",
      "de-simple": "Beide Brüche brauchen unten die gleiche Zahl.",
    },
  },
  expand: {
    de: "Aus 1/2 machen wir 2/4.",
    t: {
      ar: "نحوّل 1/2 إلى 2/4.",
      uk: "Перетворюємо 1/2 на 2/4.",
      tr: "1/2 kesrini 2/4 yapıyoruz.",
      ru: "Превращаем 1/2 в 2/4.",
      pl: "Zamieniamy 1/2 na 2/4.",
      ro: "Transformăm 1/2 în 2/4.",
      en: "We turn 1/2 into 2/4.",
      "de-simple": "1/2 ist gleich viel wie 2/4.",
    },
  },
  easy: {
    de: "Jetzt ist es leicht: 2/4 + 1/4 = 3/4.",
    t: {
      ar: "الآن أصبح الأمر سهلاً: 2/4 + 1/4 = 3/4.",
      uk: "Тепер легко: 2/4 + 1/4 = 3/4.",
      tr: "Şimdi kolay: 2/4 + 1/4 = 3/4.",
      ru: "Теперь легко: 2/4 + 1/4 = 3/4.",
      pl: "Teraz jest łatwo: 2/4 + 1/4 = 3/4.",
      ro: "Acum e ușor: 2/4 + 1/4 = 3/4.",
      en: "Now it is easy: 2/4 + 1/4 = 3/4.",
      "de-simple": "Jetzt ist es leicht: 2/4 + 1/4 = 3/4.",
    },
  },
  answer: {
    de: "Ja, 8 geht auch, aber mit 4 ist es einfacher.",
    t: {
      ar: "نعم، 8 ممكن أيضاً، لكن الحساب مع 4 أسهل.",
      uk: "Так, 8 теж підходить, але з 4 простіше.",
      tr: "Evet, 8 de olur ama 4 ile daha kolay.",
      ru: "Да, 8 тоже подходит, но с 4 проще.",
      pl: "Tak, może być też 8, ale z 4 jest łatwiej.",
      ro: "Da, merge și cu 8, dar cu 4 e mai ușor.",
      en: "Yes, 8 works too, but it is easier with 4.",
      "de-simple": "Ja, 8 geht auch. Aber mit 4 ist es leichter.",
    },
  },
  homework: {
    de: "Eure Hausaufgabe bis Freitag ist Aufgabe 3 auf dem Arbeitsblatt.",
    t: {
      ar: "واجبكم المنزلي حتى يوم الجمعة هو التمرين 3 في ورقة العمل.",
      uk: "Домашнє завдання на п’ятницю: вправа 3 на робочому аркуші.",
      tr: "Cuma gününe kadar ev ödeviniz, çalışma kâğıdındaki 3. alıştırma.",
      ru: "Домашнее задание на пятницу: упражнение 3 на рабочем листе.",
      pl: "Praca domowa na piątek to zadanie 3 z karty pracy.",
      ro: "Tema pentru acasă până vineri este exercițiul 3 de pe fișa de lucru.",
      en: "Your homework for Friday is exercise 3 on the worksheet.",
      "de-simple": "Die Hausaufgabe ist Aufgabe 3 auf dem Arbeitsblatt. Ihr habt Zeit bis Freitag.",
    },
  },
} satisfies Record<string, Sentence>;

export type SentenceId = keyof typeof SENTENCES;

/** In every language, because the juror may have switched the phone that asks. */
export const QUESTION: Sentence = {
  de: "Kann man auch 8 als gemeinsamen Nenner nehmen?",
  t: {
    ar: "هل يمكن أن نأخذ 8 مقاماً مشتركاً؟",
    uk: "А можна взяти 8 як спільний знаменник?",
    tr: "Ortak payda olarak 8’i de alabilir miyiz?",
    ru: "А можно взять 8 как общий знаменатель?",
    pl: "Czy można też wziąć 8 jako wspólny mianownik?",
    ro: "Putem lua și 8 ca numitor comun?",
    en: "Can we also use 8 as the common denominator?",
    "de-simple": "Kann man auch 8 als gemeinsamen Nenner nehmen?",
  },
};

/** Gloss and sentence as in src/signs/vocab.ts. */
export const SIGN = { gloss: "WIEDERHOLEN", de: "Bitte wiederholen.", en: "Please repeat." };

export const PHONES = [
  { lang: "ar", deaf: false },
  { lang: "uk", deaf: false },
  { lang: "tr", deaf: false },
  { lang: "de-simple", deaf: true },
] as const satisfies readonly { lang: Lang; deaf: boolean }[];

const AR = 0;
const UK = 1;
const TR = 2;
const DEAF = 3;

/** What the page shows about the lesson, in English. */
export interface Note {
  title: string;
  text: string;
}

/** Which screen matters right now, for small displays that show one at a time. A number is a phone. */
export type Focus = "teacher" | number;

export type Event = { at: number } & (
  | { do: "note"; note: Note }
  | { do: "focus"; on: Focus }
  /** A sentence begins. Only for the optional sound. */
  | { do: "voice"; text: string }
  | { do: "interim"; text: string }
  | { do: "say"; sentence: SentenceId }
  | { do: "unclear"; phone: number; sentence: SentenceId }
  | { do: "openSign"; phone: number }
  | { do: "sign"; phone: number }
  | { do: "openAsk"; phone: number }
  /** The first `share` (0..1) of the question is typed. */
  | { do: "type"; phone: number; share: number }
  | { do: "ask"; phone: number }
  | { do: "closePanel"; phone: number }
  /** The teacher ticks the sign off. */
  | { do: "answered" }
);

export interface Step {
  id: string;
  /** Short name on the progress bar. */
  label: string;
  at: number;
}

const s = (seconds: number) => Math.round(seconds * 1000);

/** The words appear one after the other, the way speech recognition delivers them. */
function speak(start: number, end: number, sentence: SentenceId): Event[] {
  const words = SENTENCES[sentence].de.split(" ");
  const pace = (end - start) / words.length;
  return [
    { at: s(start), do: "voice", text: SENTENCES[sentence].de },
    ...words.slice(0, -1).map((_, i): Event => ({ at: s(start + pace * (i + 1)), do: "interim", text: words.slice(0, i + 1).join(" ") })),
    { at: s(end), do: "say", sentence },
  ];
}

const typing = (start: number, end: number, phone: number, strokes = 26): Event[] =>
  Array.from({ length: strokes }, (_, i): Event => ({
    at: s(start + ((end - start) * i) / (strokes - 1)),
    do: "type",
    phone,
    share: (i + 1) / strokes,
  }));

const note = (at: number, title: string, text: string): Event => ({ at: s(at), do: "note", note: { title, text } });
const focus = (at: number, on: Focus): Event => ({ at: s(at), do: "focus", on });

export const STEPS: readonly Step[] = [
  { id: "captions", label: "Captions", at: 0 },
  { id: "unclear", label: "Not understood", at: s(19) },
  { id: "sign", label: "Sign", at: s(33) },
  { id: "rephrase", label: "Said again", at: s(43) },
  { id: "question", label: "Question", at: s(63) },
  { id: "homework", label: "Homework", at: s(80) },
];

export const DURATION = s(90);

/** Sorted by time; events at the same moment keep this order. */
export const TIMELINE: readonly Event[] = (
  [
    note(0, "One voice, four languages", "The teacher speaks German. Every student reads the same sentence on their own phone, in their own language."),
    focus(0, "teacher"),
    ...speak(1, 3.2, "today"),
    focus(3.2, AR),
    ...speak(7, 10, "parts"),
    note(10, "School terms are explained", "Terms such as “der Nenner” come from an open glossary. Tap one for an explanation in easy German."),
    focus(10, DEAF),
    ...speak(14.5, 17, "task"),
    focus(14.5, UK),

    note(19, "One sentence is too hard", "The teacher asks for a common denominator. That is a new word for most of the class."),
    focus(19, "teacher"),
    ...speak(19.5, 22.5, "common"),
    focus(22.5, AR),
    note(25.2, "Three students tap “I did not understand”", "The teacher sees at which sentence the class got stuck, and how many students. Never who."),
    { at: s(25.6), do: "unclear", phone: AR, sentence: "common" },
    { at: s(26.7), do: "unclear", phone: TR, sentence: "common" },
    { at: s(27.6), do: "unclear", phone: UK, sentence: "common" },
    focus(27.8, "teacher"),

    note(33, "The deaf student signs", "On a real phone the camera compares the sign with recorded ones. Here the sign is scripted and no camera runs."),
    focus(33, DEAF),
    { at: s(33.4), do: "openSign", phone: DEAF },
    { at: s(36.2), do: "sign", phone: DEAF },
    note(36.2, "A sign becomes a sentence", "The teacher reads “Bitte wiederholen.” The screen flashes, because a sign makes no sound."),
    focus(38, "teacher"),
    { at: s(41.5), do: "closePanel", phone: DEAF },

    note(43, "The teacher says it again, more simply", "The marked sentence stays on the teacher’s screen while the explanation goes on."),
    focus(43, "teacher"),
    ...speak(43.5, 45.9, "again"),
    ...speak(48.5, 51.8, "same"),
    focus(51.8, TR),
    ...speak(54.6, 56.8, "expand"),
    ...speak(58.4, 61, "easy"),
    { at: s(62.2), do: "answered" },

    note(63, "A question in Ukrainian", "Students ask in the language they think in. They can type or speak."),
    focus(63, UK),
    { at: s(63.5), do: "openAsk", phone: UK },
    ...typing(64.2, 67.4, UK),
    { at: s(68), do: "ask", phone: UK },
    note(68.4, "The teacher reads it in German", "Only the teacher gets the question. The other students do not see it."),
    focus(69.4, "teacher"),
    { at: s(72), do: "closePanel", phone: UK },
    ...speak(73.4, 76.6, "answer"),

    note(80, "The homework arrives in every language", "Exercise 3 on the worksheet, due on Friday."),
    focus(80, "teacher"),
    ...speak(80.5, 84.3, "homework"),
    focus(84.3, AR),
  ] satisfies Event[]
).sort((a, b) => a.at - b.at);
