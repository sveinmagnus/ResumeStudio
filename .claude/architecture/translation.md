# Translation assist

The detail behind the translation rules in CLAUDE.md §8. Read it before changing
`server/ai/translate.ts`, `server/ai/translateDocker.ts`, `lib/ai/translateClient.ts`,
`lib/ai/translateLanguages.ts` or the translation prompts. Why the prompt is built
the way it is: `.claude/decision-log.md` → Translation.

## The proxy

- The client never calls a translation backend directly: `POST /api/translate`
  proxies to the configured provider (`TRANSLATE_PROVIDER` ∈
  `off|libretranslate|deepl|google|azure|llm`; unset + `LIBRETRANSLATE_URL` →
  libretranslate, for back-compat).
- Keys and URLs stay server-side; errors never echo upstream detail.
- The client memoizes `GET /api/translate/status` once. Drafts are always
  review-required; editing the secondary column clears the draft annotation.
- The server takes its locale off the request body, so its locale maps are read with
  `Object.hasOwn` (CLAUDE.md §2, the lookup rule).

## Per-provider locale maps

- They must track the 15 offered locales. A wrong code does not throw: it returns the
  wrong language or a 400, so this is the surface that silently breaks when a locale
  is added. `tests/localeCoverage.test.ts` guards it.
- DeepL wants UPPERCASE (its fallback upper-cases; the others lower-case).
- `translateClient.LOCALE_TO_SERVICE` duplicating the server map is deliberate: the
  two build trees stay uncoupled.

## The `llm` provider

- It carries no config of its own: it borrows the Summarize model via `chatComplete()`.
- A locale it cannot NAME (`languageNameOf`) is rejected up front rather than sent as
  a bare code for the model to guess at.
- **Pinning the target language is the whole game on a small model:**
  - the target is restated in the USER turn, above the delimited source and below it,
    because a chat template renders the system message far from the generation point
    and some Ollama modelfiles dilute it;
  - the closing line is `languageDirective()`, the instruction WRITTEN IN the target
    language, the one anchor that separates bokmål from svenska;
  - temperature is 0;
  - **never write the wrong language's name into the prompt** ("not Swedish"): that
    puts it in the context, the opposite of the goal.
- `looksWrongLanguage()`: two distinct function-word/letter markers of a neighbouring
  mainland-Scandinavian language trigger exactly ONE retry with the miss named. Two
  markers, not one, so a Swedish customer name in correct Norwegian does not cost a
  re-run.

## Docker LibreTranslate

- Installs only the picked languages: `translate_languages` → `ltLoadOnly()` →
  `LT_LOAD_ONLY`, read by `docker-compose.yml`. Each language is a few-hundred-MB
  Argos package.
- `en` is always installed (Argos pivots through it) and the current primary/secondary
  are force-selected (`lib/ai/translateLanguages.ts`).
- Not part of `npm run dev` (first boot pulls a multi-GB image): `npm run
  dev:translate` (`translate:down` to stop), then set `LIBRETRANSLATE_URL` and restart.
  Unset, Draft hides and Copy still works.
