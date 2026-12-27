# ClassBridge

**A classroom where every kid can follow, whatever language they speak and whether or not they can hear.**

The teacher speaks German. Every student reads live captions in their own language on their own phone. Students can answer back: with a tap ("I did not understand"), with a question in their own language, or with a classroom sign in front of the camera, which the teacher reads and hears as German.

Built for SyntaxHacks 2026.

> **Live:** https://swulfen13.github.io/classbridge/ · **90-second demo, no login, key or microphone:** https://swulfen13.github.io/classbridge/demo/

## Who it is for

- welcome classes and German-learner classes
- inclusive classes with deaf or hard-of-hearing students
- teachers who have no interpreter

## Try it

| Page | What happens |
|---|---|
| `/demo` | A sample maths lesson plays through the real app. The input is scripted, the app is not. |
| `/teacher` | Opens a room. Use Chrome on a computer. On the live site click "Open a student window" (see below). |
| `/join` | Student phone: enter the code, pick a language. No login, no name. |
| `/train` | Record signs and test the recognition. |

**The live site is static (GitHub Pages) and has no server.** The demo lesson uses translations written in advance. In a room you open yourself, Chrome translates on your computer, and teacher and students are windows of the same browser. Connecting real phones and translating with Gemini or Claude are built and tested, but need the setup below.

## What it does

- **Live captions** in Arabic, Ukrainian, Turkish, Russian, Polish, Romanian, English and easy German. The German sentence arrives at once and is replaced by the translation a moment later.
- **School terms done right.** Terms such as *der Hauptnenner* appear below the caption with an entry from our open glossary, whatever the machine translation made of them.
- **Understanding radar.** The teacher sees which sentence lost the class. Only counts, never who. With fewer than three students there are no numbers at all.
- **Questions** in the student's language arrive in German, and only at the teacher's screen.
- **Signs and finger alphabet** through the phone camera, recognised on the phone.

## What it does not do

**ClassBridge does not translate German Sign Language (DGS).** DGS is a full language with its own grammar, facial expression and use of space. We recognise a fixed list of 30 classroom signs plus the finger alphabet, one at a time. In the other direction deaf students get captions in easy German, not an avatar.

Current state of the recognition: the pipeline works, but `public/signs/dataset.json` is **empty** until we have recorded real signers. Until then students tap the same phrases from a list. We will publish an accuracy figure only once it is measured on people whose recordings were not used as examples.

Machine translations can be wrong. The glossary and the interface texts were drafted with AI and have not been checked by native speakers yet.

## How it works

```
Teacher's laptop (Chrome)                               Students' phones
 speech → German sentence                               caption in own language
        → translation (Gemini, Claude or on device) →   + checked school terms
        → realtime channel "down"
 radar, questions, signs   ←  realtime channel "up"  ←  tap / question / sign
                                                        camera → landmarks → nearest neighbour
```

- **Signs:** MediaPipe finds 21 points per hand plus shoulders and face. We normalise them by body size, cut out one movement, and compare it with recorded examples (k nearest neighbours). A movement that is too far from every example is rejected. Nothing is sent until a short countdown has passed, so the student can cancel.
- **Realtime:** two Supabase Broadcast channels per room. There is no database table.
- **No framework:** TypeScript, Vite and about 20 lines of DOM helper.

## Privacy

- Captions, questions and signs are never written to a database, a file or a log. They live in the open browser tabs. With phones connected they pass through Supabase's realtime servers; on the live site they never leave the browser.
- The camera image never leaves the phone. Only the recognised phrase is sent. The recording tool `/train` keeps hand positions (no images) in the browser of the device until you export or delete them.
- Translation: if the operator sets an API key, each sentence or question goes to that company, with up to three sentences before it. That is Google Gemini, or Anthropic Claude if only that key is set. Without a key, or if the service fails, the teacher's Chrome translates on the computer, as far as its language packs are installed. The teacher page names the company. Do not use names of students in any case.
- We send Gemini requests with `store: false`. Google still logs prompts for a limited time to detect abuse. For users in the EEA, Switzerland and the UK, and on paid plans, Google's terms say prompts are not used to improve its products. On the free plan elsewhere they are ([terms](https://ai.google.dev/gemini-api/terms), effective 23 March 2026).
- Speech recognition uses Chrome's on-device model when it is installed. Otherwise Chrome sends the audio to Google. The teacher page shows which one is active.
- MediaPipe reports usage metrics to Google by default. We block that request.

## Setup

Node 24 or newer.

```bash
npm install
npm run dev        # downloads the MediaPipe models (about 14 MB) once
npm test
npm run build
```

Without any configuration the app syncs tabs of one browser, which is enough to develop. For real phones:

| Variable | Needed for |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` | Connecting phones. Free Supabase project with public Realtime channels, publishable key. |
| `GEMINI_API_KEY` | Optional. Better translations and easy German with Google Gemini. Server side only. Set a spending limit. |
| `ANTHROPIC_API_KEY` | Optional. The same with Anthropic Claude. Used if there is no Gemini key. |
| `TRANSLATE_PROVIDER` | Optional. `gemini` or `claude` uses only that one, even if both keys are set. |
| `GEMINI_MODEL`, `ANTHROPIC_MODEL` | Optional model overrides. Defaults: `gemini-3.5-flash-lite`, `claude-haiku-5-5`. |

Copy `.env.example` to `.env.local`. The function in `api/` also runs on Vercel with the same variables.

The live site is built by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main`.

## Open data

- [`data/glossary`](data/glossary): 88 German school terms in 7 languages plus an easy German explanation, CC BY 4.0. Status: AI draft, not yet reviewed by native speakers.
- `public/signs/dataset.json`: hand and body landmarks only, never images. Empty so far.

## Tools and libraries

AI tools: the code was written with Claude Code (Anthropic) under our direction; glossary and interface translations were drafted with Claude.

| Library or asset | Licence |
|---|---|
| MediaPipe Tasks Vision, hand and pose models (Google) | Apache 2.0 |
| supabase-js, qrcode, zod, Vite, Vitest, happy-dom | MIT |
| TypeScript, playwright-core | Apache 2.0 |
| Gabarito, Atkinson Hyperlegible Next, Noto Sans, Noto Sans Arabic | OFL 1.1 |
| Kokoro-82M (voice in the demo video, run locally) | Apache 2.0 |

Sign lookup links go to [SignDict](https://signdict.org).

## Licence

Code: MIT. Glossary: CC BY 4.0.
