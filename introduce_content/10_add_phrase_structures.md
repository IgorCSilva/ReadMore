## Add phrase structures

Check introduce_content/current_info.md file to know the native idiom, target idiom, chapter
and topic numbers. Everything below is written as <native>, <target>, <chapter>, <topic>.

Generate a short, ordered list of **phrase structures** for this topic: each one a sentence
pattern (which slots of information it carries), described in <native>, illustrated by 2-4
real phrases in <target>. The point is to show the learner how a sentence grows from "just a
subject" to a full sentence with time, place and manner, one piece of information at a time,
using nothing but the words already taught.

Run this step per topic, after the topic's vocabulary and sentences already exist (i.e. after
6_add_target_idiom_sentences.md). It reads no new source material — the taught vocabulary set
is the whole input.

### Output file

`backend/content/<native>-<target>/chapter_<chapter>/topic_<topic>/phrase_structures.json`

Pair tree, not the <target>-only tree, because each structure's `description` is written in
<native> — same reason mixed_sentences.json lives there while sentences.json/texts.json live
under `content/<target>/`.

```json
[
  {
    "structure_number": 1,
    "description": "<breve descrição em <native>>",
    "phrases": [
      { "sentence_number": 1, "content": "**<palavra>**" },
      { "sentence_number": 2, "content": "**<palavra>**" }
    ]
  }
]
```

`structure_number` is 1-based and dense within the topic; `sentence_number` is 1-based within
its own structure. No cross-file ids to register — structures are only ever addressed as
"chapter N, topic M, structure K", so nothing here needs the stable-id discipline catalog.json
and `<target>_words.json` have.

`content` uses the exact same `**bold**` marker convention as mixed_sentences.json: every
taught word/particle wrapped in its own pair of `**`. That marker is what makes each word
clickable in the UI (see "Consuming UI" below) — an unmarked word renders as dead plain text,
which is the single most likely way to get this file wrong.

### Only words already taught

"Taught" means: the word's id appears in a `word_ids.json` at or before chapter <chapter> /
topic <topic> in `backend/content/<native>-<target>/`, using the same cumulative rule
`get_learned_word_ids` in backend/scripts/check_sentence_markers.py and `get_learned_words` in
backend/scripts/text_fix.py already implement. Resolve ids to spellings through
`backend/words/<target>_words.json`.

Two rules follow from that, and both are easy to break while writing fluent-sounding phrases:

- **No slot whose vocabulary doesn't exist yet.** If no frequency word has been taught, there
  is no frequency structure in this topic — not a structure using a frequency word borrowed
  from a later chapter, and not a vaguer paraphrase standing in for one. Same for time, place,
  negation, questions. The structure list is as long as the taught vocabulary supports and no
  longer; for an early topic that may be only 3-4 structures, and that is the correct output.
- **Only taught surface forms.** The taught word is a specific spelling, not a lemma. If the
  course taught `입다` and the phrase needs `입어요`, that conjugated form must itself be a
  taught spelling — otherwise rewrite the phrase around a verb whose needed form *is* taught.
  Do not silently conjugate, decline, or pluralize your way out of the taught set.

Function words the target language cannot form a grammatical sentence without (copulas,
particles, articles) are subject to the same rule — if the needed one isn't taught yet, pick a
structure that doesn't need it.

### How the list progresses

Start at the smallest grammatical unit the topic supports and add exactly one piece of
information per step. Each structure either **extends the previous one by one slot** or
**opens a new branch** — and a new branch restarts small and grows the same way, it never
drops in at full complexity.

A typical slot order, to be cut down to whatever is taught:

1. Subject alone
2. Subject + action (verb)
3. Subject + action + object
4. + manner or quality (adverb/adjective)
5. + frequency
6. + moment of the day
7. + clock time
8. + place
9. Negation of any of the above

Branches worth opening when their vocabulary exists: naming/identifying with a copula
("<noun> + copula" → "+ adjective"), existence/possession, and questions.

**Questions are part of the progression, not an appendix.** Treat them as their own branch,
starting small: a yes/no question over an already-shown structure first, then one with an
interrogative word, then an interrogative question carrying the extra slots the statement
branch already reached. Only use interrogative words that have been taught.

Aim for 4-12 structures per topic depending on the taught set, and 2-4 phrases per structure
— enough for the pattern to read as a pattern, few enough that the page stays scannable.
Vary the subject, verb and object across the phrases within one structure rather than
repeating a single sentence with one word swapped.

### Description

One short line in <native>, naming the slots the structure carries, in order — the Portuguese/
Spanish style of "Sujeito, ação e característica", not a grammar lecture. It is a label the
learner reads above the phrases, so keep it under ~60 characters and don't restate the phrases
in it. Never write the description in <target>.

### Per-language notes

Phrases here are pure <target>, so the same register and script decisions the sentence steps
are locked to apply unchanged — re-read 6_add_target_idiom_sentences.md rather than re-deciding
any of them:

- **Korean (ko)** — 해요체 throughout. Word order is SOV, so the "subject + action + object"
  progression lands as subject → object → verb; describe the slots by their *information*
  role in <native>, not by their surface position. Mark the host and its particle as two
  separate bold segments (`**사람들****은**`, never `**사람들은**` and never `**사람들**은`):
  they are two taught items glued together with no space, and the UI makes each one separately
  clickable and colors the particle by `particle_type`. Pick the allomorph (은/는, 이/가, 을/를,
  와/과, 랑/이랑) by batchim, same as backend/app/domain/korean_particles.py does.
- **Japanese (ja)** — です/ます, kana only, no kanji. Same SOV slot caveat as Korean and the
  same separate-bold rule for particles (は/が/を/に/で/と/も), which are invariant here — one
  written form per role, no allomorph to choose.
- **Chinese (zh)** — casual 你, only aspect particles and measure words already taught. A
  counted noun takes its measure word from the recorded value in the pair's relations file.
- **French (fr)** — tu, never vous. Apply elision (l'/d'/qu'/j'/n'/s'/m'/t'/c') and
  gender/number agreement; bold each half of an elided contraction separately
  (`**m'****appelle**`) so both stay clickable, same reasoning as the Korean particle rule.
  Only use a contraction (au/du/aux/des) if it's taught vocabulary.
- **Spanish / English (es, en)** — SVO, so the slot order above maps directly onto surface
  order. Note that the marker check below can't validate these targets (their alphabet
  overlaps the <native> prose it would have to distinguish them from), so the bold markers
  here have to be got right by reading, not by script.

### Affected files

- `backend/content/<native>-<target>/chapter_<chapter>/topic_<topic>/phrase_structures.json`
  (new, this topic only — never edit another topic's file from this step)

Nothing else. This step introduces no vocabulary, so catalog.json, `<target>_words.json`, the
relations file and the glossary are all untouched — if a phrase seems to need an entry in any
of them, that phrase is using an untaught word and must be rewritten.

### Verify

Run these inside the container (`docker compose exec readmore ...`), never on the host:

1. **Every bolded token is a taught word.** Extract each `**...**` segment from every
   `phrases[].content`, resolve it against `backend/words/<target>_words.json`, and confirm
   the matching `word_id` is in the cumulative taught set for chapter <chapter> / topic
   <topic>. Any segment that resolves to nothing, or to a word first taught later, is a bug in
   the phrase — fix the phrase, don't widen the taught set.

2. **No taught word leaked outside a marker.** The inverse check, which is what
   `backend/scripts/check_sentence_markers.py` already does for mixed_sentences.json —
   including the Korean glued-particle case this file is most likely to trip on. Point it at
   this file (add a `--file phrase_structures.json` flag on the first run, flattening the
   nested `phrases[].content` before the existing per-sentence loop; keep mixed_sentences.json
   the default so existing invocations don't change):
   `python backend/scripts/check_sentence_markers.py <native>-<target> <chapter> <topic> --file phrase_structures.json`
   Remember it reports Latin-script targets as unsupported rather than guessing — a clean run
   for es/en means "not checked", not "correct".

3. **The progression actually progresses.** Read the list top to bottom and confirm each
   structure adds exactly one slot to the previous one or starts a new branch at its smallest
   form. A list that jumps from "subject + verb" straight to a fully-specified sentence
   defeats the whole point of the file, and no script catches it.

Report the structures produced (number + description), the taught words used, and any slot you
deliberately left out because its vocabulary isn't taught yet — that last list is the useful
one for whoever authors the next topic.

### Consuming UI

Already wired — nothing to build per topic, but this is what the file feeds, and what a
change to its shape would have to change with it:

- Backend: `JsonCatalogRepository._load_content` loads the file alongside
  mixed_sentences.json into a `PhraseStructure` entity (domain/entities.py, next to
  `Sentence`/`Phrase`) on `Topic.phrase_structures`, serialized by `PhraseStructureDTO` on the
  existing `/chapters` response. Optional per topic, defaulting to `[]`, same as every other
  per-topic file there.
- Frontend: the `/phrases-structures` page (pages/ReviewWordsPage.vue — named for the
  /review-words word list it replaced) groups topics under their chapter, both levels
  collapsible, each topic listing its structures in `structure_number` order with the
  `description` above its phrases. `content`'s `**bold**` spans get the same clickable
  treatment features/sentences/Sentences.vue gives the /read page — the shared lookup
  (surface-spelling match, French elision fallback, Korean `particle_type` coloring) lives in
  shared/targetWordStyles.ts — anchoring components/TargetWordBalloon.vue so each word opens
  the audio and information buttons.

Note that `/chapters` is filtered to the topics enabled for the requesting user, so a newly
authored topic only appears on the page once it's enabled for them.
