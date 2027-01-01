"""Concrete CatalogRepository implementation, reading from JSON files under
backend/words/ and backend/content/.

As of the words-catalog redesign (see contents/language_reading_journey_phases/
readmore_adaptation/'s phase docs for the content-authoring side), catalog.json
holds only a shared, language-agnostic `words` list keyed by the stable global
word_id — one row per concept, carrying just `filename` (always an English
slug, used for image lookup, shared across every target language's spelling of
that concept). Which target languages a concept has a spelling in, and what
that spelling is, lives in backend/words/<target>_words.json instead — one row
per (target language, concept) pair: `{word_id: "<target>-wd-NNNN" (sequential
per language), root_word_id: "<catalog word_id>", word: "<spelling>"}`.
`root_word_id` is the join key back to catalog.json and is never renumbered or
reused, same stability guarantee as catalog.json's own word_id. Everything
pair-specific lives elsewhere: content/<pair>/chapter_N/info.json + topic_N/
{info,word_ids,mixed_sentences,exercises}.json (topics' word_ids use
the same per-target-language ids, resolved back to root_word_id by
get_chapters below — see _load_content), sentences.json and cues.json
(flat, keyed by "<lang-code>_<root_word_id>" — lang-code is either the pair's
origin or target code, letting the same root_word_id resolve either variant).
content/auxiliar_sentences/<pair>/chapter_N/topic_N/sentences.json holds a
contextual example sentence per per-target-language word_id, authored
topic-by-topic (see _load_auxiliar_sentences below).
content/<target>/chapter_N/topic_N/texts.json holds standalone,
pure-target-language reading/shadowing passages (no <native> mixing, unlike
mixed_sentences.json) — merged in by chapter/topic number the same way
content/<target>/chapter_N/topic_N/sentences.json already is for Phrases
(see _load_phrases/_load_texts), not read from the pair tree.
"""
import json
from pathlib import Path

from backend.app.application.ports.catalog_repository import CatalogRepository
from backend.app.domain.entities import Chapter, Phrase, PhraseStructure, Sentence, Text, Topic, Word
from backend.app.domain.exceptions import LanguageNotFoundError
from backend.app.domain.value_objects import LanguagePair


def _resolve_lang_code(pair: LanguagePair, choice: str) -> str:
    if choice == "target":
        return pair.target
    if choice == "origin":
        return pair.origin
    raise ValueError(f"invalid language choice: {choice!r} (expected 'origin' or 'target')")


class JsonCatalogRepository(CatalogRepository):
    def __init__(
        self,
        catalog_path: Path,
        content_dir: Path,
        sentences_path: Path,
        cues_path: Path,
    ) -> None:
        self._catalog_path = catalog_path
        self._content_dir = content_dir
        self._sentences_path = sentences_path
        self._cues_path = cues_path

    def _load_json(self, path: Path) -> dict:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def _load_words(self) -> list[dict]:
        return self._load_json(self._catalog_path)["words"]

    def _load_optional_json(self, path: Path) -> list:
        return self._load_json(path) if path.exists() else []

    def _load_content(self, lang: LanguagePair) -> dict:
        """{"chapters": [...]}, assembled from content/<pair>/chapter_N/
        info.json (chapter_id, number, title, description, status) and, per
        topic, content/<pair>/chapter_N/topic_N/info.json (topic_id, number,
        title, description, status) plus word_ids.json, mixed_sentences.json
        (the origin-language sentences with **bolded** target words — not to
        be confused with content/<target>/.../sentences.json's standalone
        target-language phrases, loaded separately by _load_phrases),
        phrase_structures.json (the per-topic sentence patterns shown on
        /phrases-structures, origin-language description + target-language
        phrases), and exercises.json — all of them optional per topic
        (default to []), same as _load_lang_words/_load_phrases treat a
        missing file elsewhere in this class. texts.json is loaded
        separately, from the target-only tree — see _load_texts."""
        dir_path = self._content_dir / str(lang)
        if not dir_path.is_dir():
            raise LanguageNotFoundError(str(lang))

        chapters = []
        for chapter_dir in sorted(dir_path.glob("chapter_*"), key=lambda p: int(p.name.split("_")[1])):
            chapter = self._load_json(chapter_dir / "info.json")
            topics = []
            for topic_dir in sorted(chapter_dir.glob("topic_*"), key=lambda p: int(p.name.split("_")[1])):
                topic = self._load_json(topic_dir / "info.json")
                topic["word_ids"] = self._load_optional_json(topic_dir / "word_ids.json")
                topic["sentences"] = self._load_optional_json(topic_dir / "mixed_sentences.json")
                topic["phrase_structures"] = self._load_optional_json(topic_dir / "phrase_structures.json")
                topic["exercises"] = self._load_optional_json(topic_dir / "exercises.json")
                topics.append(topic)
            chapter["topics"] = topics
            chapters.append(chapter)
        return {"chapters": chapters}

    def _load_lang_words(self, target_code: str) -> list[dict]:
        """Rows from backend/words/<target>_words.json: {word_id, root_word_id,
        word}, one per concept this target language has a spelling for.
        Missing file (no words authored for this target language yet) is not
        an error — resolves to no words, same as an empty list would."""
        path = self._catalog_path.parent / f"{target_code}_words.json"
        if not path.exists():
            return []
        return self._load_json(path)

    def _load_phrases(self, target_code: str) -> dict:
        """chapter_N -> topic_N -> [{id, sentence, word_ids}], from
        content/<target>/chapter_N/topic_N/sentences.json (mirrors
        auxiliar_sentences below) — standalone natural target-language
        sentences for the reinforcement "listen and pick the known words"
        tab. Missing dir (no phrases authored for this target yet) is not an
        error, same as _load_lang_words above."""
        dir_path = self._content_dir / target_code
        if not dir_path.is_dir():
            return {}
        merged: dict[str, dict] = {}
        for path in sorted(dir_path.glob("chapter_*/topic_*/sentences.json")):
            chapter_key, topic_key = path.parent.parent.name, path.parent.name
            merged.setdefault(chapter_key, {})[topic_key] = self._load_json(path)
        return merged

    def _load_texts(self, target_code: str) -> dict:
        """chapter_N -> topic_N -> [{text_id, number, title, body}], from
        content/<target>/chapter_N/topic_N/texts.json — standalone,
        pure-target-language reading/shadowing passages (no <native> mixing,
        unlike mixed_sentences.json). Same tree and merge shape as
        _load_phrases, just a different filename; missing dir (no texts
        authored for this target yet) is not an error, same reasoning."""
        dir_path = self._content_dir / target_code
        if not dir_path.is_dir():
            return {}
        merged: dict[str, dict] = {}
        for path in sorted(dir_path.glob("chapter_*/topic_*/texts.json")):
            chapter_key, topic_key = path.parent.parent.name, path.parent.name
            merged.setdefault(chapter_key, {})[topic_key] = self._load_json(path)
        return merged

    def _load_auxiliar_sentences(self, pair_key: str) -> dict[str, str]:
        """Per-target-language friendly word_id (e.g. "en-wd-0005") -> a
        contextual example sentence with that word **bolded**, from
        content/auxiliar_sentences/<pair>/chapter_N/topic_N/sentences.json —
        authored per topic as content is written, so merged across whichever
        chapter/topic directories exist for this pair (a word_id is only ever
        introduced in one topic, so no key collisions across files)."""
        base = self._content_dir / "auxiliar_sentences" / pair_key
        if not base.exists():
            return {}
        merged: dict[str, str] = {}
        for path in sorted(base.glob("chapter_*/topic_*/sentences.json")):
            merged.update(self._load_json(path))
        return merged

    def _load_word_map(self, target_code: str) -> dict[str, str]:
        """Per-target-language friendly id -> catalog root_word_id (e.g.
        "es-wd-0001" -> "wd-0001"). Lets content/<pair>/chapter_N/topic_N/
        word_ids.json read as a clean sequence per language while every other consumer
        (frontend, exercises, Sheets-backed progress) keeps resolving on
        catalog.json's stable global word_id, unchanged."""
        return {row["word_id"]: row["root_word_id"] for row in self._load_lang_words(target_code)}

    def list_languages(self) -> list[LanguagePair]:
        # content_dir also holds per-language word list directories (e.g.
        # es/chapter_N/topic_N/words.json, used by the words-adaptation phase
        # to author a target's vocabulary before it's adapted into a pair)
        # and non-content directories (relations/, auxiliar_sentences/)
        # alongside actual "<origin>-<target>/" pair directories — skip
        # anything whose name doesn't parse as a pair (no hyphen) rather than
        # assuming every directory here is one.
        pairs = []
        for path in sorted(self._content_dir.iterdir()):
            if not path.is_dir():
                continue
            try:
                pairs.append(LanguagePair.parse(path.name))
            except ValueError:
                continue
        return pairs

    def get_words(
        self, lang: LanguagePair, sentence_lang: str = "target", cue_lang: str = "origin"
    ) -> list[Word]:
        pair_key = str(lang)
        # backend/words/<target>_words.json is the source of which concepts
        # this target language has a spelling for, and what it is — origin is
        # dropped since, for this app so far, one target language never
        # appears under two different origins.
        lang_words = self._load_lang_words(lang.target)
        if not lang_words and not (self._content_dir / pair_key).is_dir():
            raise LanguageNotFoundError(pair_key)

        catalog_by_id = {w["word_id"]: w for w in self._load_words()}
        sentences = self._load_json(self._sentences_path)
        cues = self._load_json(self._cues_path)
        auxiliar_sentences = self._load_auxiliar_sentences(pair_key)
        sentence_code = _resolve_lang_code(lang, sentence_lang)
        cue_code = _resolve_lang_code(lang, cue_lang)

        return [
            Word(
                word_id=row["root_word_id"],
                original=row["word"],
                filename=catalog_by_id[row["root_word_id"]]["filename"],
                sentence=sentences.get(f"{sentence_code}_{row['root_word_id']}", ""),
                cue=cues.get(f"{cue_code}_{row['root_word_id']}", ""),
                auxiliar_sentence=auxiliar_sentences.get(row["word_id"], ""),
                pinyin=row.get("pinyin", ""),
                gender_id=row.get("gender_id", "not_apply"),
                particle_type=row.get("particle_type", "not_apply"),
            )
            for row in lang_words
        ]

    def get_chapters(self, lang: LanguagePair) -> list[Chapter]:
        content = self._load_content(lang)
        word_map = self._load_word_map(lang.target)
        phrases_by_chapter = self._load_phrases(lang.target)
        texts_by_chapter = self._load_texts(lang.target)
        return [
            self._to_chapter(c, word_map, phrases_by_chapter, texts_by_chapter)
            for c in content.get("chapters", [])
        ]

    @staticmethod
    def _to_chapter(
        data: dict, word_map: dict[str, str], phrases_by_chapter: dict, texts_by_chapter: dict
    ) -> Chapter:
        chapter_phrases = phrases_by_chapter.get(f"chapter_{data['number']}", {})
        chapter_texts = texts_by_chapter.get(f"chapter_{data['number']}", {})
        return Chapter(
            chapter_id=data["chapter_id"],
            number=data["number"],
            title=data["title"],
            description=data["description"],
            topics=[
                JsonCatalogRepository._to_topic(t, word_map, chapter_phrases, chapter_texts)
                for t in data.get("topics", [])
            ],
            status=data.get("status", "ready"),
        )

    @staticmethod
    def _to_topic(data: dict, word_map: dict[str, str], chapter_phrases: dict, chapter_texts: dict) -> Topic:
        return Topic(
            topic_id=data["topic_id"],
            number=data["number"],
            title=data["title"],
            description=data["description"],
            word_ids=[word_map.get(w, w) for w in data.get("word_ids", [])],
            texts=[
                JsonCatalogRepository._to_text(t)
                for t in chapter_texts.get(f"topic_{data['number']}", [])
            ],
            sentences=[JsonCatalogRepository._to_sentence(s) for s in data.get("sentences", [])],
            phrases=[
                JsonCatalogRepository._to_phrase(p, word_map)
                for p in chapter_phrases.get(f"topic_{data['number']}", [])
            ],
            phrase_structures=[
                JsonCatalogRepository._to_phrase_structure(s)
                for s in data.get("phrase_structures", [])
            ],
            status=data.get("status", "ready"),
            exercises=data.get("exercises", []),
        )

    @staticmethod
    def _to_text(data: dict) -> Text:
        return Text(
            text_id=data["text_id"],
            number=data["number"],
            title=data["title"],
            body=data["body"],
        )

    @staticmethod
    def _to_sentence(data: dict) -> Sentence:
        return Sentence(
            sentence_number=data["sentence_number"],
            content=data["content"],
        )

    @staticmethod
    def _to_phrase_structure(data: dict) -> PhraseStructure:
        # Nested phrases are Sentences, not Phrases: they carry
        # {sentence_number, content} with **bolded** markers, like
        # mixed_sentences.json's rows, not {id, sentence, word_ids}.
        return PhraseStructure(
            structure_number=data["structure_number"],
            description=data["description"],
            phrases=[
                JsonCatalogRepository._to_sentence(p) for p in data.get("phrases", [])
            ],
        )

    @staticmethod
    def _to_phrase(data: dict, word_map: dict[str, str]) -> Phrase:
        return Phrase(
            id=data["id"],
            sentence=data["sentence"],
            word_ids=[word_map.get(w, w) for w in data.get("word_ids", [])],
        )
