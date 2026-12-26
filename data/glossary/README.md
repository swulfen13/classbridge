# ClassBridge school glossary

An open list of German school terms with translations into the languages of newly arrived students. General translators often choose the everyday meaning (*Bruch* as "break" instead of "fraction", *Schulaufgabe* as "homework" instead of "written exam"). ClassBridge uses the list to guide the translation and to show the term under each caption.

- **Size:** 88 terms (maths 28, biology 13, German 15, physics and chemistry 14, school organisation 18)
- **Languages:** Arabic, Ukrainian, Turkish, Russian, Polish, Romanian, English, plus one sentence of easy German per term
- **Licence:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credit "ClassBridge school glossary".

## Honest status

**Every entry was drafted by an AI (Claude) and no native speaker or teacher has checked it yet.** That is why each one carries `"review": "ai-draft"`. Grammar terms (cases, tenses) are the weakest part, because other languages divide them differently. Please do not treat the list as a verified dictionary. Corrections are welcome as an issue or pull request.

## Files

`glossary.json` holds `name`, `version`, `license` and `entries`. Each entry:

| Field | Meaning |
|---|---|
| `id` | Stable ASCII id, for example `bruch` |
| `subject` | `math`, `biology`, `german`, `physics-chemistry` or `organisation` |
| `de` | Dictionary form with article |
| `forms` | Every spelling that counts as the term. Matched as whole words, case-sensitive |
| `simple` | One or two short sentences in easy German |
| `example` | A sentence as a teacher would say it |
| `t` | Translations: `ar`, `uk`, `tr`, `ru`, `pl`, `ro`, `en` |
| `alt` | Optional. Other terms that schools use, accepted by the evaluation |
| `review` | `ai-draft` until a person who speaks the language has checked the entry |

Some terms are left out on purpose, because the word alone is ambiguous: *Satz* (sentence, theorem), *Lösung* (solution to a problem, chemical solution), *Kreis* (shape, sitting in a circle), *Wurzel* (square root, plant root), *Spannung* (voltage, suspense). Where possible the list has the unambiguous form instead, such as *elektrische Spannung* or *Quadratwurzel*. A few entries can still misfire, for example *Umfang* when it means "amount" or *Note* in a music lesson.

`eval-sentences.json` has 30 classroom sentences with the ids of the terms they contain. `node scripts/eval-glossary.ts` translates them with and without the glossary and prints the share of correct terms per language. It needs a `GEMINI_API_KEY` or an `ANTHROPIC_API_KEY`. No result is published here yet.

## Next steps

1. Native speakers check entries, language by language. The `review` value then says so.
2. Extend the list with [Adaption](https://adaptionlabs.ai): more subjects, more languages, and a quality rating for every translation. This has not started.
3. Run the evaluation again and publish the numbers together with the date and the model names.
