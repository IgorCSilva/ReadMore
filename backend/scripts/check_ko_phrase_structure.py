"""Finds mixed sentences that carry Korean/Japanese vocabulary in Portuguese
phrase structure -- the word-for-word-swap bug that 4_add_mixed_sentences.md's
ko/ja rules exist to prevent.

A mixed sentence is origin-language prose with taught target words substituted
in, so a literal swap leaves every word where Portuguese put it. The vocabulary
then looks right while the structure teaches the learner Portuguese grammar
wearing Korean clothes. Korean and Japanese differ from Portuguese in three ways
this script can see:

1. PREDICATE FINAL (SOV). The verb/adjective/copula ends its clause, so
   "**마지막으로** ele **가요** ao quintal regar as plantas" strands the verb's own
   complements after it. Fix by restructuring the frame -- usually fronting the
   adjunct -- so the predicate lands last:
   "**마지막으로**, para regar as plantas do quintal, ele **가요**".

   "Clause-final", not "sentence-final": a predicate immediately before a
   new-clause connective (그리고/그래서/하지만/...) already closes its clause, and a
   detached trailing clause set off by a comma ("**저****는** **잘** **지내요**,
   segundo ele") leaves the Korean clause itself intact. Neither is reported.

2. MODIFIER BEFORE HEAD. Korean puts the dependent first, which inverts two
   Portuguese patterns:
     - positional nouns -- 은행 앞 ("bank front"), not "em frente do **은행**";
       the reference noun precedes 앞/뒤/옆/위/아래/사이/옆쪽/오른쪽/왼쪽 and the
       adverbs 가까이/멀리.
     - possessors -- 커피 가격 / 아버지의 직업, not "o **가격** do **커피**".

3. ADJECTIVE BEFORE NOUN. "a **텔레비전** nova" must become "a nova **텔레비전**".
   The adjective stays Portuguese either way, so this one is free to fix -- both
   orders are grammatical Portuguese, only one matches Korean.

Deliberately NOT checked, having been measured and found not to be defects:

  - Particle allomorph choice (은/는, 이/가, 을/를, 와/과, 랑/이랑, 로/으로). Already
    correct throughout the pt-ko content. Note that a naive has_batchim test
    reports false positives on 로/으로, which takes 로 after ㄹ as well as after a
    vowel (길로, 지하철로, not 길으로) -- see backend/app/domain/korean_particles.py
    for the allomorph logic itself.
  - A bare target noun inside an origin-language prepositional phrase ("durante
    a **밤**", "de **아침**"). Korean would mark a time/place noun with 에, but here
    the Portuguese preposition is doing that work and the noun is a constituent
    of the Portuguese frame, not of a Korean clause. The pt-ja content treats it
    the same way ("durante a **よる**", alongside "chegou ブラジル**から**"), and in
    early chapters 에 is not taught yet, so "fixing" it would both read wrong and
    break the taught-set rule.

Only reliable for targets whose script never coincides with the prose around it,
same constraint and same reason as check_sentence_markers.py -- see
_SUPPORTED_LANGUAGES.

Usage: python backend/scripts/check_ko_phrase_structure.py pt-ko 2 1
       python backend/scripts/check_ko_phrase_structure.py pt-ko 2 1 --rule predicate
"""

import argparse
import json
import re
import sys
from pathlib import Path

CONTENT_DIR = Path("backend/content")
WORDS_DIR = Path("backend/words")

DEFAULT_FILENAME = "mixed_sentences.json"

# SOV targets whose structure differs from the origin language in the ways
# above. A Latin-script target is both SVO and indistinguishable from the
# surrounding prose, so it is not checkable here.
_SUPPORTED_LANGUAGES = {"ko", "ja"}

# Surface endings marking a polite-register predicate, per target.
_PREDICATE_ENDINGS = {"ko": ("요",), "ja": ("です", "ます")}

# Fixed standalone utterances: whole-sentence expressions rather than predicates
# governing a clause, so they correctly appear anywhere in the frame
# ("Ela disse **안녕하세요** para todos").
_EXEMPT_PREDICATES = {
    # ko
    "안녕하세요", "안녕히 가세요", "안녕히 계세요", "천만에요", "아니요", "네",
    "고마워요", "미안해요", "괜찮아요", "실례합니다", "여보세요",
    # ja
    "おはようございます", "こんにちは", "こんばんは", "さようなら", "おやすみなさい",
    "ありがとうございます", "どういたしまして", "すみません", "はい", "いいえ",
}

# Connectives that open a NEW clause: a predicate immediately before one of
# these has already closed its own.
_CLAUSE_OPENERS = {
    "그리고", "그래서", "왜냐하면", "그런데", "하지만", "그다음에", "그러면", "그러나",
    "そして", "でも", "だから", "しかし", "それから",
}

# Position words whose reference noun must precede them in Korean.
_POSITIONALS = {
    "앞", "뒤", "옆", "위", "아래", "밑", "사이", "안", "밖", "속",
    "오른쪽", "왼쪽", "옆쪽", "가까이", "멀리", "근처", "건너편",
    "まえ", "うしろ", "となり", "うえ", "した", "あいだ", "なか", "そと",
}

# Degree/quantity words, which differ from nouns twice over:
#   - they take an origin-language "de" complement without being possessed by it
#     ("**조금** de **우유**" is "a little milk", not a possessive), so they must
#     not be read as a head with a trailing possessor; and
#   - they PRECEDE what they grade in Korean exactly as in Portuguese
#     ("**덜** doce" -> 덜 달아요), so a following adjective is already correct and
#     must not be reported by the adjective rule.
_QUANTIFIERS = {
    "조금", "많이", "아주", "너무", "정말", "좀", "더", "덜", "다", "모두",
    "하나", "둘", "셋", "넷", "다섯", "반",
    "すこし", "たくさん", "とても", "もっと", "ぜんぶ",
}

# Dictionary/citation-form verb endings. A course that teaches 자다/먹다/좋아하다 as
# bare infinitives uses them nominally inside origin-language frames ("antes de
# **자다**"), so they are neither a clause-closing predicate nor a possessable
# head noun.
_CITATION_ENDINGS = {"ko": ("다",), "ja": ("る", "う", "く", "す", "つ", "ぬ", "ぶ", "む")}

_POSSESSIVE_LINKERS = {"do", "da", "dos", "das", "de"}

# Origin-language adjectives that follow their noun in Portuguese but must
# precede it in Korean. Inflected forms are listed explicitly rather than
# stemmed, to keep the match exact and auditable.
_POSTNOMINAL_ADJECTIVES = (
    r"novo|nova|novos|novas|velho|velha|velhos|velhas|grande|grandes|"
    r"pequeno|pequena|pequenos|pequenas|bonito|bonita|bonitos|bonitas|"
    r"limpo|limpa|limpos|limpas|sujo|suja|sujos|sujas|cheio|cheia|"
    r"vazio|vazia|vazios|vazias|quente|quentes|frio|fria|frios|frias|"
    r"antigo|antiga|antigos|antigas|moderno|moderna|barato|barata|"
    r"caro|cara|caros|caras|fresco|fresca|frescos|frescas|doce|doces|"
    r"salgado|salgada|escuro|escura|claro|clara"
)

# What may follow a clause-final predicate: punctuation, closers, whitespace.
_FILLER = re.compile(r"^[\s.,!?;:)\]}\"'’”？！。、…-]*$")

# A clause-separating mark directly after the predicate means what follows is a
# detached frame clause, not a stranded complement. Sentence-terminating
# punctuation ends the clause outright -- whatever follows is a new sentence
# ("**냉장고****예요**? Parece pequena demais."), not the predicate's own complement.
_DETACHED = re.compile(r"^\s*(?:[,;:—–-]|[.!?…。？！]+\s)")

_ADJECTIVE_AFTER = re.compile(r"^\s*(?:" + _POSTNOMINAL_ADJECTIVES + r")\b")

BOLD = re.compile(r"\*\*(.+?)\*\*")

RULES = ("predicate", "modifier", "adjective")


class UnsupportedLanguage(Exception):
    pass


def get_learned_words(pair: str, chapter: int, topic: int) -> set[str]:
    """Cumulative taught spellings at or before chapter/topic -- same rule as
    check_sentence_markers.py's get_learned_words."""
    target_lang = pair.split("-")[1]
    rows = json.loads((WORDS_DIR / f"{target_lang}_words.json").read_text())
    by_id = {row["word_id"]: row["word"] for row in rows}

    learned: set[str] = set()
    for chapter_dir in sorted((CONTENT_DIR / pair).glob("chapter_*")):
        chapter_number = int(chapter_dir.name.split("_")[1])
        if chapter_number > chapter:
            continue
        for topic_dir in sorted(chapter_dir.glob("topic_*")):
            topic_number = int(topic_dir.name.split("_")[1])
            if chapter_number == chapter and topic_number > topic:
                continue
            word_ids = topic_dir / "word_ids.json"
            if word_ids.exists():
                for word_id in json.loads(word_ids.read_text()):
                    if word_id in by_id:
                        learned.add(by_id[word_id])
    return learned


def _spans(content: str) -> list[tuple[bool, str]]:
    """[(is_bold, text)] over the whole string, in order."""
    out: list[tuple[bool, str]] = []
    position = 0
    for match in BOLD.finditer(content):
        if match.start() > position:
            out.append((False, content[position:match.start()]))
        out.append((True, match.group(1)))
        position = match.end()
    if position < len(content):
        out.append((False, content[position:]))
    return out


def _check_predicate(spans, preds) -> list[dict]:
    problems = []
    for index, (is_bold, text) in enumerate(spans):
        if not is_bold or text not in preds:
            continue
        for is_bold_after, after in spans[index + 1:]:
            if is_bold_after:
                if after in _CLAUSE_OPENERS or after in preds:
                    break
                continue
            if _FILLER.match(after) or _DETACHED.match(after):
                break
            problems.append({
                "rule": "predicate",
                "detail": f"'{text}' is not clause-final -- followed by {after.strip()[:40]!r}",
            })
            break
    return problems


def _check_modifier(spans, learned, preds, citations) -> list[dict]:
    problems = []
    for index, (is_bold, text) in enumerate(spans):
        if not is_bold or text not in learned:
            continue
        if index + 2 >= len(spans):
            continue
        linker_bold, linker = spans[index + 1]
        head_bold, head = spans[index + 2]
        if linker_bold or not head_bold or head not in learned:
            continue
        if linker.strip().lower() not in _POSSESSIVE_LINKERS:
            continue
        if text in _POSITIONALS:
            problems.append({
                "rule": "modifier",
                "detail": f"positional '{text}' precedes its reference '{head}' "
                          f"-- Korean order is '{head} {text}'",
            })
        elif text not in _QUANTIFIERS and text not in preds and text not in citations:
            problems.append({
                "rule": "modifier",
                "detail": f"possessor '{head}' follows its head '{text}' "
                          f"-- Korean puts the possessor first",
            })
    return problems


def _check_adjective(spans, learned, preds) -> list[dict]:
    problems = []
    for index, (is_bold, text) in enumerate(spans):
        if not is_bold or text not in learned or text in preds:
            continue
        # A degree word grades the adjective after it in Korean too.
        if text in _QUANTIFIERS:
            continue
        if index + 1 >= len(spans) or spans[index + 1][0]:
            continue
        match = _ADJECTIVE_AFTER.match(spans[index + 1][1])
        if match:
            adjective = match.group(0).strip()
            problems.append({
                "rule": "adjective",
                "detail": f"'{adjective}' follows '{text}' -- Korean puts the "
                          f"adjective first ('{adjective} **{text}**')",
            })
    return problems


def check(pair: str, chapter: int, topic: int, filename: str,
          rules: tuple[str, ...] = RULES) -> list[dict]:
    target_lang = pair.split("-")[1]
    if target_lang not in _SUPPORTED_LANGUAGES:
        raise UnsupportedLanguage(
            f"{pair}: phrase-structure checking needs an SOV target with a "
            f"distinct script; only {sorted(_SUPPORTED_LANGUAGES)} are "
            f"supported for now."
        )

    path = CONTENT_DIR / pair / f"chapter_{chapter}" / f"topic_{topic}" / filename
    sentences = json.loads(path.read_text())

    learned = get_learned_words(pair, chapter, topic)
    endings = _PREDICATE_ENDINGS[target_lang]
    preds = {w for w in learned if w.endswith(endings) and w not in _EXEMPT_PREDICATES}
    citations = {w for w in learned if w.endswith(_CITATION_ENDINGS[target_lang])}

    problems = []
    for sentence in sentences:
        # phrase_structures.json nests its sentences one level deeper.
        for row in sentence.get("phrases", [sentence]):
            content = row.get("content", "")
            spans = _spans(content)
            found = []
            if "predicate" in rules:
                found += _check_predicate(spans, preds)
            if "modifier" in rules:
                found += _check_modifier(spans, learned, preds, citations)
            if "adjective" in rules:
                found += _check_adjective(spans, learned, preds)
            if found:
                problems.append({
                    "structure_number": sentence.get("structure_number"),
                    "sentence_number": row.get("sentence_number"),
                    "content": content,
                    "found": found,
                })
    return problems


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("pair", help="content pair, e.g. pt-ko")
    parser.add_argument("chapter", type=int)
    parser.add_argument("topic", type=int)
    parser.add_argument(
        "--file",
        default=DEFAULT_FILENAME,
        help=f"topic file to check (default: {DEFAULT_FILENAME}); e.g. phrase_structures.json",
    )
    parser.add_argument(
        "--rule",
        action="append",
        choices=RULES,
        help="only check this rule (repeatable); default: all three",
    )
    args = parser.parse_args()

    try:
        problems = check(
            args.pair, args.chapter, args.topic, args.file,
            tuple(args.rule) if args.rule else RULES,
        )
    except UnsupportedLanguage as error:
        print(error)
        sys.exit(0)

    if not problems:
        print(
            f"No phrase-structure problems in {args.pair} ch {args.chapter} "
            f"topic {args.topic} ({args.file})."
        )
        sys.exit(0)

    by_rule: dict[str, int] = {}
    for problem in problems:
        if problem["structure_number"] is not None:
            where = f"structure {problem['structure_number']} phrase {problem['sentence_number']}"
        else:
            where = f"sentence {problem['sentence_number']}"
        for item in problem["found"]:
            by_rule[item["rule"]] = by_rule.get(item["rule"], 0) + 1
            print(f"{where} [{item['rule']}]: {item['detail']}")
        print(f"    {problem['content']}")

    summary = ", ".join(f"{count} {rule}" for rule, count in sorted(by_rule.items()))
    print(f"\n{len(problems)} sentence(s) with a phrase-structure problem ({summary}).")
    sys.exit(1)
