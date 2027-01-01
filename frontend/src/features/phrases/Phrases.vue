<template>
  <div id="topic-phrases-panel" style="display:none">
    <div class="error-banner" id="phrases-error-banner"></div>

    <div class="loading" id="phrases-loading">
      <div class="spinner"></div>
      <div>Loading your words…</div>
    </div>

    <div class="empty-state" id="phrases-empty-state">No phrases for this topic yet.</div>

    <div class="phrases-stage" id="phrases-stage">
      <div class="phrases-counter" id="phrases-counter"></div>

      <div class="phrase-audio-area">
        <button type="button" class="phrase-audio-btn" id="phrase-audio-btn" title="Play sentence" aria-label="Play sentence">🔊</button>
        <div class="phrase-images-row" id="phrase-images-row" style="display:none"></div>
        <div class="phrase-sentence-display" id="phrase-sentence-display" style="display:none"></div>
        <button type="button" class="phrase-mode-btn" id="phrase-mode-btn" title="Switch mode" aria-label="Switch mode">🖼️</button>
        <button type="button" class="phrase-toggle-btn" id="phrase-toggle-btn" title="Switch view" aria-label="Switch view">👁</button>
      </div>

      <div class="phrase-options" id="phrase-options"></div>

      <button type="button" class="phrase-proceed-btn" id="phrase-proceed-btn" style="display:none">Proceed →</button>
    </div>
  </div>
</template>

<script setup>
import { onMounted } from 'vue'
import { getWords, ttsUrl } from '../../shared/api'
import { cacheKey, writeCache } from '../../shared/cache'
import { readStale } from '../../shared/dataSync'
import { getGender } from '../../shared/genders'
import { speechLocaleFor } from '../../shared/languages'
import { escapeHtml } from '../../shared/text'
import { loadFreshUserWords, loadUserWords } from '../../shared/userWords'

// New tab, last of the reinforcement quartet (reading/dictation/quiz/
// phrases — see backend/app/application/services/reinforcement_words.py):
// listen to a natural target-language sentence (backend/content/<target>/
// chapter_N/topic_N/sentences.json, exposed as topic.phrases) and tap the
// known words, in the order they appear, from an 8-option word bank.
//
// A "round" is one phrase. Its correct answer is phrase.word_ids in order,
// unfiltered by confident/not — unlike Reading/Dictation/Quiz, "known word"
// here means "a word you've been taught", not "a word you haven't yet
// marked confident". Rounds come from two sources: the current topic's own
// phrases (primary pool), and — for every reinforcement word_id assigned to
// this tab — one phrase pulled from THAT word's own topic (found by
// scanning allChapters), since a reinforcement word's natural sentence
// necessarily lives in the topic it was originally taught in, not this one.
//
// Wrong tap: the round locks immediately (further taps ignored), the tapped
// option turns red, the sentence view force-switches to "filled in +
// colored" (revealing the full correct order), and a Proceed button
// appears — no auto-advance. Correct full sequence: selected options get
// the target-language accent color, wait 1s, then auto-advance. Either path
// out reshuffles the next round's options and immediately plays its audio.

const OPTION_COUNT = 8;
const EXT_FALLBACKS = ["png", "jpg", "jpeg", "webp", "gif", "jfif"];
// Images mode (see VIEW_CYCLES below): candidate image URLs for a
// correctWords entry, same filename-splitting + gendered-variant fallback
// as Quiz.vue's toEntry/imageCandidates — a word like "they_feminine" with
// no dedicated picture reuses its base word's image ("they").
//
// Absolute path — unlike Quiz.vue's own relative "images/..." (safe there
// since it only ever renders at shallow routes like "/" or "/library"), this
// component also mounts at "/listen/:topicId": a relative path would
// resolve against that deeper URL (e.g. "/listen/t1/images/...") and 404
// every candidate — see PartFlowPage.vue's own imageUrl for the same fix.
function wordImageCandidates(word) {
  if (!word.filename) return [];
  const dot = word.filename.lastIndexOf(".");
  const base = dot >= 0 ? word.filename.slice(0, dot) : word.filename;
  const ext = dot >= 0 ? word.filename.slice(dot + 1) : "png";
  const fallbackBase = base.replace(/_(?:feminine|masculine)$/, "");
  const bases = fallbackBase !== base ? [base, fallbackBase] : [base];
  const exts = [...new Set([ext, ...EXT_FALLBACKS])];
  return bases.flatMap((b) => exts.map((e) => `/images/${b}.${e}`));
}
// \p{L}\p{M} (Unicode letters + combining marks) covers every script's
// letters, including Hangul — a bare Latin \w range would treat accented
// letters (e.g. "día") as boundaries and multi-word vocabulary entries
// (e.g. "un día", see backend/words/es_words.json) as separator-split.
const LETTER_RE = /[\p{L}\p{M}]/u;

// Short French pronouns/articles that elide (drop their final vowel, glue
// an apostrophe onto what follows) before a vowel or mute h — e.g.
// "je" + "aime" -> "j'aime". The literal spelling "je" never appears in
// that sentence, so without this, findWordMatch below would never find a
// taught word_id for "je" there. Mirrors
// backend/app/domain/text_boundaries.py's _FRENCH_ELISIONS (duplicated
// here, same as Sentences.vue's own FRENCH_ELISION_TO_BASE, since nothing
// is shared between the backend and frontend).
const FRENCH_ELISIONS = {
  je: "j'", me: "m'", te: "t'", se: "s'",
  le: "l'", la: "l'", ne: "n'", de: "d'",
  que: "qu'", ce: "c'",
};

// Korean and Japanese words glue directly onto a neighboring word with no
// space at all, on EITHER side — a taught noun can have a particle glued
// after it (아침 + 에 -> 아침에), and just as often a taught particle/copula
// ending is glued onto an untaught stem before it (마리나 + 예요 -> 마리나예요,
// where only "예요" is tagged as the phrase's taught word — "마리나" is an
// untaught proper noun, same idea as an untagged gap word in any other
// language). A letter-boundary check on either side only ever covers one
// of those two shapes and rejects the other, so both target languages
// skip boundary checks entirely here and rely on round.correctWords/
// word_ids being authored in the sentence's actual left-to-right order
// (walkSentenceWords's cursor) to land each match on the right occurrence
// instead of an unrelated earlier one.
const UNBOUNDED_LANGS = new Set(["ko", "ja"]);

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Finds the next case-insensitive occurrence of `needle` in `haystack`
// that isn't glued to surrounding letters on either side — a Unicode-aware
// stand-in for \b, which only recognizes ASCII word characters and would
// misplace a boundary inside an accented word like "día". `needle` can
// itself contain spaces (multi-word vocabulary entries like "un día"),
// which a per-token match couldn't represent at all.
//
// When `needle` has a French elision form, the elided surface (e.g. "j'")
// is also accepted. It only needs a clean boundary on its left — the
// right side is, by definition, glued straight onto the next word. No
// boundary check at all applies whenever `targetLang` is in
// UNBOUNDED_LANGS — see its comment for why neither side is reliable
// there — so the leftmost regex match (in sentence order) is accepted
// outright.
function findWordMatch(haystack, needle, targetLang) {
  const elision = FRENCH_ELISIONS[needle.toLowerCase()];
  const pattern = elision
    ? new RegExp(`${escapeRegExp(needle)}|${escapeRegExp(elision)}`, "giu")
    : new RegExp(escapeRegExp(needle), "giu");
  if (UNBOUNDED_LANGS.has(targetLang)) {
    return pattern.exec(haystack);
  }
  let match;
  while ((match = pattern.exec(haystack))) {
    const isElided = elision && match[0].toLowerCase() === elision.toLowerCase();
    const before = haystack[match.index - 1];
    const after = haystack[match.index + match[0].length];
    const beforeOk = !(before && LETTER_RE.test(before));
    const afterOk = isElided || !(after && LETTER_RE.test(after));
    if (beforeOk && afterOk) {
      return match;
    }
    pattern.lastIndex = match.index + 1;
  }
  return null;
}

function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

let USER_EMAIL = null;
let LANG = "pt-en";
let SENTENCE_LANG = "target";
let CUE_LANG = "origin";
let currentTopic = null;
let ALL_CHAPTERS = [];
let REINFORCEMENT_WORD_IDS = [];
let ROUNDS = [];
let POOL = [];
let index = 0;

let show;
let pause;

onMounted(() => {
  const errorBanner = document.getElementById("phrases-error-banner");
  const loadingEl = document.getElementById("phrases-loading");
  const emptyStateEl = document.getElementById("phrases-empty-state");
  const stageEl = document.getElementById("phrases-stage");
  const counterEl = document.getElementById("phrases-counter");
  const audioBtn = document.getElementById("phrase-audio-btn");
  const imagesRowEl = document.getElementById("phrase-images-row");
  const sentenceDisplayEl = document.getElementById("phrase-sentence-display");
  const modeBtn = document.getElementById("phrase-mode-btn");
  const toggleBtn = document.getElementById("phrase-toggle-btn");
  const optionsEl = document.getElementById("phrase-options");
  const proceedBtn = document.getElementById("phrase-proceed-btn");

  let currentAudio = null;
  let advanceTimer = null;
  // displayMode picks which state the per-round view cycle (the eye/
  // toggleBtn below) starts from: "listen" opens on the audio button (old
  // behavior), "images" opens on the per-word image squares instead. Either
  // way, a wrong tap or a manual eye-tap still cycles on into "blanks"/
  // "filled" exactly as before.
  let displayMode = "listen"; // "listen" | "images"
  const VIEW_CYCLES = { listen: ["audio", "blanks", "filled"], images: ["images", "blanks", "filled"] };
  let viewState = VIEW_CYCLES[displayMode][0]; // "audio" | "images" | "blanks" | "filled"
  let roundState = null; // { correctWords, nextExpectedIndex, failed, completed, options }
  // Optional hook so a caller (e.g. ListenIdentifyPage's own progress bar,
  // which has no other way to see the round index) can observe playback
  // advancing — called with (currentRound1Based, totalRounds), and (0, 0)
  // for the empty-state case. Unused by the plain Phrases tab in
  // LibraryPage.vue, which reads #phrases-counter's text instead.
  let onProgress = null;

  function showError(err) {
    console.error(err);
    errorBanner.style.display = "block";
    errorBanner.innerHTML = `Couldn't load your word list (${err.message}).`;
  }

  function setLoading(isLoading) {
    loadingEl.style.display = isLoading ? "flex" : "none";
    if (isLoading) {
      errorBanner.style.display = "none";
      stageEl.style.display = "none";
      emptyStateEl.style.display = "none";
    }
  }

  function targetLangCode() {
    const [, target] = LANG.split("-");
    return target || LANG;
  }

  function speakSentenceLocal(text, langCode) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLocaleFor(langCode);
    window.speechSynthesis.speak(utterance);
  }

  function playAudio(text) {
    if (!text) return;
    const langCode = targetLangCode();
    const audio = new Audio(ttsUrl(text, langCode));
    currentAudio = audio;
    audio.addEventListener("error", () => { speakSentenceLocal(text, langCode); });
    Promise.resolve(audio.play()).catch(() => { speakSentenceLocal(text, langCode); });
  }

  function stopAudio() {
    window.speechSynthesis?.cancel();
    currentAudio?.pause();
  }

  function findOwningTopic(wordId) {
    for (const chapter of ALL_CHAPTERS) {
      for (const topic of chapter.topics) {
        if (topic.word_ids.includes(wordId)) return topic;
      }
    }
    return null;
  }

  // A phrase tags word_ids from WHEREVER each word was first taught, not
  // just the topic being played — a Korean particle like 은/가 is introduced
  // in chapter 1 topic 1/3 but keeps showing up in every later topic's
  // sentences. rawWords only covers topics currently enabled for this user
  // (see GetUserWords), so resolving a tagged id against it alone silently
  // dropped any word from a topic that isn't enabled, and a dropped id is
  // invisible twice over: it never gets blanked, and — because Korean glues
  // a particle onto its host with no space — walkSentenceWords can't find a
  // split point either, so "사람들" + "은" collapses into one image square
  // reading "사람들은". The catalog is the complete, enablement-independent
  // spelling source, so it backs the lookup up. Lazily fetched per lang and
  // memoized, with the same "decorative, degrade quietly" catch as
  // Sentences.vue's ensureWordStyleMap — a failed fetch just restores the
  // old rawWords-only behavior for this session.
  let catalogById = new Map();
  let catalogLang = null;

  async function ensureCatalog(lang) {
    if (catalogLang === lang) return;
    // Same cache "kind" HomePage.vue's own loadWords() writes to — the
    // catalog is per-lang, not per-user, so landing on Home (which every
    // route into this drill passes through) normally leaves this a plain
    // memory read rather than a second round trip before the first round
    // can render. No background refresh on top: re-resolving mid-drill
    // would rebuild ROUNDS under the round the user is already playing,
    // and a stale catalog still spells every shipped word correctly.
    const key = cacheKey('words', lang);
    try {
      // Only a real fetch writes back — re-writing a cache hit would reset
      // its timestamp and hide the staleness HomePage.vue refreshes on.
      const cached = readStale(key);
      const data = cached?.data || (await getWords(lang));
      if (!cached) writeCache(key, data);
      catalogById = new Map(data.words.map((w) => [w.word_id, w]));
      catalogLang = lang;
    } catch {
      catalogById = new Map();
    }
  }

  function buildRounds(rawWords) {
    const byId = new Map(rawWords.map((w) => [w.word_id, w]));
    const reinforcementSet = new Set(REINFORCEMENT_WORD_IDS);
    const seenPhraseIds = new Set();
    const rounds = [];

    function addRound(phrase) {
      if (!phrase || seenPhraseIds.has(phrase.id)) return;
      const correctWords = phrase.word_ids
        .map((id) => byId.get(id) || catalogById.get(id))
        .filter((w) => w)
        .map((w) => ({
          wordId: w.word_id,
          word: w.original,
          genderId: w.gender_id || "not_apply",
          filename: w.filename || "",
          isReinforcement: reinforcementSet.has(w.word_id),
        }));
      if (correctWords.length === 0) return;
      seenPhraseIds.add(phrase.id);
      rounds.push({ phraseId: phrase.id, sentence: phrase.sentence, correctWords });
    }

    for (const phrase of currentTopic?.phrases || []) addRound(phrase);

    for (const wordId of reinforcementSet) {
      const owningTopic = findOwningTopic(wordId);
      const phrase = (owningTopic?.phrases || []).find((p) => p.word_ids.includes(wordId));
      addRound(phrase);
    }

    return shuffle(rounds);
  }

  function buildPool(rawWords) {
    const byId = new Map(rawWords.map((w) => [w.word_id, w]));
    const reinforcementSet = new Set(REINFORCEMENT_WORD_IDS);
    const ids = new Set([...(currentTopic?.word_ids || []), ...reinforcementSet]);
    // Reinforcement words bypass the show!==false filter — see Reading.vue's
    // transformAndFilter for the same reasoning.
    return [...ids]
      .map((id) => byId.get(id))
      .filter((w) => w && (w.show !== false || reinforcementSet.has(w.word_id)))
      .map((w) => ({
        wordId: w.word_id,
        word: w.original,
        genderId: w.gender_id || "not_apply",
        isReinforcement: reinforcementSet.has(w.word_id),
      }));
  }

  function buildOptionsList(round) {
    const correctIds = new Set(round.correctWords.map((w) => w.wordId));
    const distractorPool = shuffle(POOL.filter((e) => !correctIds.has(e.wordId)));
    const need = Math.max(0, OPTION_COUNT - round.correctWords.length);
    const distractors = distractorPool.slice(0, need);
    return shuffle([...round.correctWords, ...distractors]);
  }

  // Walks round.correctWords in order, finding each one's occurrence in the
  // sentence starting after the previous match — same approach used to
  // author/verify content/es/chapter_N/topic_N/sentences.json's own
  // word_ids. Matches on the raw sentence rather than pre-split tokens so a
  // multi-word vocabulary entry (e.g. "un día") is found as one unit instead
  // of needing to equal a single token. Calls onGap(text) for every span of
  // the sentence that ISN'T one of round.correctWords's own matches (plain
  // connecting words/punctuation the phrase never tagged as taught
  // vocabulary), and onTaught(expected, wordPart) for each taught word's own
  // match — shared by renderSentenceHtml (blanks/filled text) and
  // renderImagesRow (image squares) so both only format what this hands them.
  function walkSentenceWords(round, onGap, onTaught) {
    const sentence = round.sentence;
    let cursor = 0;
    for (const expected of round.correctWords) {
      const match = findWordMatch(sentence.slice(cursor), expected.word, targetLangCode());
      if (!match) continue;
      const start = cursor + match.index;
      const end = start + match[0].length;
      const matchedText = sentence.slice(start, end);
      const elision = FRENCH_ELISIONS[expected.word.toLowerCase()];
      const isElided = elision && matchedText.toLowerCase() === elision.toLowerCase();
      // The apostrophe in an elided match (e.g. "l'" for "le") marks where
      // the word was cut, not the word itself -- keep it as plain
      // connecting punctuation instead of swallowing it into the
      // blank/revealed span ("l'hôpital" -> "__'hôpital", not "__hôpital").
      const wordPart = isElided ? matchedText.slice(0, -1) : matchedText;
      const trailingPunct = isElided ? matchedText.slice(-1) : "";
      onGap(sentence.slice(cursor, start));
      onTaught(expected, wordPart);
      if (trailingPunct) onGap(trailingPunct);
      cursor = end;
    }
    onGap(sentence.slice(cursor));
  }

  // \p{L}\p{M}+ runs (optionally glued by an internal apostrophe, e.g.
  // "l'hôpital") pulled out of a gap span — same Unicode-letter reasoning as
  // LETTER_RE above — dropping whitespace and standalone punctuation, which
  // aren't words at all and shouldn't get their own square.
  const GAP_WORD_RE = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
  function tokenizeGapWords(text) {
    return text.match(GAP_WORD_RE) || [];
  }

  function renderSentenceHtml(round, mode) {
    let html = "";
    walkSentenceWords(
      round,
      (gapText) => { html += escapeHtml(gapText); },
      (_expected, wordPart) => {
        html += mode === "blanks"
          ? `<span class="phrase-blank">____</span>`
          : `<strong class="phrase-revealed-word" style="color:var(--accent-strong)">${escapeHtml(wordPart)}</strong>`;
      },
    );
    return html;
  }

  // A word with no filename, or whose every candidate extension/
  // fallback-base 404s (common for function words like "is"/"est"/"es" —
  // see catalog.json's wd-0010 — that have no illustrated picture at all),
  // falls back to showing its own text instead of an image.
  function showTextFallback(square, word) {
    square.innerHTML = "";
    square.classList.add("phrase-image-square-fallback");
    const label = document.createElement("span");
    label.className = "phrase-image-fallback-label";
    label.textContent = word.word;
    square.appendChild(label);
  }

  function addTaughtSquare(word) {
    const square = document.createElement("div");
    square.className = "phrase-image-square";
    const genderColor = getGender(word.genderId).color;
    if (genderColor) square.style.borderColor = genderColor;
    imagesRowEl.appendChild(square);

    const candidates = wordImageCandidates(word);
    if (candidates.length === 0) {
      showTextFallback(square, word);
      return;
    }

    const img = document.createElement("img");
    img.alt = word.word;
    square.appendChild(img);
    let i = 0;
    function tryNext() {
      if (i >= candidates.length) {
        showTextFallback(square, word);
        return;
      }
      img.src = candidates[i];
      i++;
    }
    img.onerror = tryNext;
    tryNext();
  }

  // A word the phrase never tagged as taught vocabulary at all (an article,
  // pronoun, or other connecting word with no word_id in this sentence) has
  // no gender/filename data to draw on — it always gets a plain text square,
  // marked with a beige border to read as a distinct "not a learned word"
  // state from the taught squares around it.
  function addUntaughtSquare(wordText) {
    const square = document.createElement("div");
    square.className = "phrase-image-square";
    square.style.borderColor = "beige";
    imagesRowEl.appendChild(square);
    showTextFallback(square, { word: wordText });
  }

  // One square per word of the sentence, taught or not, left-to-right —
  // never skipped, so the row always lines up one-to-one with every word of
  // the sentence instead of only its taught vocabulary.
  function renderImagesRow(round) {
    imagesRowEl.innerHTML = "";
    walkSentenceWords(
      round,
      (gapText) => { for (const w of tokenizeGapWords(gapText)) addUntaughtSquare(w); },
      (expected) => addTaughtSquare(expected),
    );
  }

  function renderAudioArea() {
    const round = ROUNDS[index];
    audioBtn.style.display = viewState === "audio" ? "flex" : "none";
    imagesRowEl.style.display = viewState === "images" ? "flex" : "none";
    sentenceDisplayEl.style.display = viewState === "blanks" || viewState === "filled" ? "block" : "none";
    if (viewState === "images") renderImagesRow(round);
    else if (viewState === "blanks" || viewState === "filled") sentenceDisplayEl.innerHTML = renderSentenceHtml(round, viewState);

    // Shows the mode a click switches TO, not the current one — same
    // "icon previews the destination" idiom as a play/pause button.
    modeBtn.textContent = displayMode === "listen" ? "🖼️" : "🔊";
    modeBtn.title = displayMode === "listen" ? "Switch to images mode" : "Switch to listen mode";
    modeBtn.setAttribute("aria-label", modeBtn.title);
  }

  function cycleView() {
    const seq = VIEW_CYCLES[displayMode];
    viewState = seq[(seq.indexOf(viewState) + 1) % seq.length];
    renderAudioArea();
  }

  // Separate from cycleView's eye button: this picks which state the cycle
  // ABOVE starts a round from (audio-icon vs image squares), per round.
  // Switching mode mid-round jumps straight back to that first state,
  // discarding wherever the eye-cycle currently was.
  function cycleMode() {
    displayMode = displayMode === "listen" ? "images" : "listen";
    viewState = VIEW_CYCLES[displayMode][0];
    renderAudioArea();
  }

  function markOptionComplete() {
    for (const o of roundState.options) {
      if (roundState.correctWords.some((w) => w.wordId === o.wordId)) {
        o.btn.classList.add("phrase-option-correct");
      }
    }
  }

  function handleTap(option, btn, orderBadge) {
    if (roundState.failed || roundState.completed) return;
    const expected = roundState.correctWords[roundState.nextExpectedIndex];

    if (expected && option.wordId === expected.wordId) {
      btn.classList.remove("dimmed");
      roundState.nextExpectedIndex++;
      orderBadge.textContent = String(roundState.nextExpectedIndex);
      orderBadge.style.display = "flex";
      if (roundState.nextExpectedIndex === roundState.correctWords.length) {
        roundState.completed = true;
        markOptionComplete();
        advanceTimer = window.setTimeout(advance, 1000);
      }
      return;
    }

    roundState.failed = true;
    btn.classList.remove("dimmed");
    btn.classList.add("phrase-option-wrong");
    viewState = "filled";
    renderAudioArea();
    proceedBtn.style.display = "flex";
  }

  function renderOptions(round) {
    optionsEl.innerHTML = "";
    const options = buildOptionsList(round);
    roundState.options = options.map((option) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "phrase-option dimmed";

      const label = document.createElement("span");
      label.className = "phrase-option-label";
      label.textContent = option.word;
      btn.appendChild(label);

      if (option.isReinforcement) {
        const reinforcementBadge = document.createElement("span");
        reinforcementBadge.className = "reinforcement-badge";
        reinforcementBadge.textContent = "\u{1F4AA}";
        reinforcementBadge.title = "Reinforcement word";
        btn.appendChild(reinforcementBadge);
      }

      const orderBadge = document.createElement("span");
      orderBadge.className = "phrase-option-order-badge";
      orderBadge.style.display = "none";
      btn.appendChild(orderBadge);

      btn.addEventListener("click", () => handleTap(option, btn, orderBadge));
      optionsEl.appendChild(btn);
      return { btn, wordId: option.wordId };
    });
  }

  function loadRound() {
    window.clearTimeout(advanceTimer);
    const round = ROUNDS[index];
    counterEl.textContent = `${index + 1} / ${ROUNDS.length}`;
    onProgress?.(index + 1, ROUNDS.length);
    viewState = VIEW_CYCLES[displayMode][0];
    roundState = { correctWords: round.correctWords, nextExpectedIndex: 0, failed: false, completed: false, options: [] };
    renderAudioArea();
    renderOptions(round);
    proceedBtn.style.display = "none";
    // Images mode is silent by design — only listen mode auto-plays a new
    // round's audio. The manual #phrase-audio-btn is listen-mode-only too
    // (hidden whenever viewState !== "audio"), so there's no other path
    // that would unexpectedly play sound while images mode is active.
    if (displayMode === "listen") playAudio(round.sentence);
  }

  function advance() {
    window.clearTimeout(advanceTimer);
    index = (index + 1) % ROUNDS.length;
    loadRound();
  }

  audioBtn.addEventListener("click", () => playAudio(ROUNDS[index]?.sentence));
  toggleBtn.addEventListener("click", cycleView);
  modeBtn.addEventListener("click", cycleMode);
  proceedBtn.addEventListener("click", advance);

  function renderStage() {
    window.clearTimeout(advanceTimer);
    if (ROUNDS.length === 0) {
      stageEl.style.display = "none";
      emptyStateEl.style.display = "block";
      onProgress?.(0, 0);
      return;
    }
    emptyStateEl.style.display = "none";
    stageEl.style.display = "flex";
    loadRound();
  }

  function applyWords(rawWords) {
    ROUNDS = buildRounds(rawWords);
    POOL = buildPool(rawWords);
    if (index >= ROUNDS.length) index = 0;
  }

  async function loadAndStart(freshMount) {
    setLoading(true);
    try {
      const [rawWords] = await Promise.all([
        freshMount
          ? loadFreshUserWords(USER_EMAIL, LANG, SENTENCE_LANG, CUE_LANG)
          : loadUserWords(USER_EMAIL, LANG, SENTENCE_LANG, CUE_LANG),
        ensureCatalog(LANG),
      ]);
      applyWords(rawWords);
      renderStage();
    } finally {
      setLoading(false);
    }
  }

  // freshMount: true from ListenIdentifyPage.vue, which fully remounts this
  // component on every navigation — see loadFreshUserWords' own comment for
  // why that's the right place to auto-apply a pending word-list update.
  // Omitted (falsy) from LibraryPage.vue's tab-switch usage, which keeps the
  // existing instant-cache + opt-in-banner behavior.
  show = (userEmail, lang, topic, sentenceLang, cueLang, allChapters, reinforcementWordIds, onProgressCallback, startIndex, freshMount) => {
    USER_EMAIL = userEmail;
    LANG = lang;
    SENTENCE_LANG = sentenceLang || "target";
    CUE_LANG = cueLang || "origin";
    currentTopic = topic;
    ALL_CHAPTERS = allChapters || [];
    REINFORCEMENT_WORD_IDS = reinforcementWordIds || [];
    onProgress = onProgressCallback || null;
    index = startIndex || 0;
    return loadAndStart(freshMount).catch(showError);
  };

  // Called by the shell when the user switches to a different tab, same
  // reason as Dictation/Quiz: don't keep audio playing or a round
  // auto-advancing while off-screen.
  pause = () => {
    window.clearTimeout(advanceTimer);
    stopAudio();
  };
});

defineExpose({
  show: (...args) => show(...args),
  pause: () => pause(),
});
</script>
