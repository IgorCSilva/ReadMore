"""HTTP-boundary DTOs for the /chapters endpoint."""
from pydantic import BaseModel

from backend.app.domain.entities import Chapter, Phrase, PhraseStructure, Sentence, Text, Topic


class TextDTO(BaseModel):
    text_id: str
    number: int
    title: str
    body: str

    @classmethod
    def from_entity(cls, text: Text) -> "TextDTO":
        return cls(text_id=text.text_id, number=text.number, title=text.title, body=text.body)


class SentenceDTO(BaseModel):
    sentence_number: int
    content: str

    @classmethod
    def from_entity(cls, sentence: Sentence) -> "SentenceDTO":
        return cls(sentence_number=sentence.sentence_number, content=sentence.content)


class PhraseDTO(BaseModel):
    id: str
    sentence: str
    word_ids: list[str]

    @classmethod
    def from_entity(cls, phrase: Phrase) -> "PhraseDTO":
        return cls(id=phrase.id, sentence=phrase.sentence, word_ids=phrase.word_ids)


class PhraseStructureDTO(BaseModel):
    """phrases reuses SentenceDTO — a structure's phrases are
    {sentence_number, content} rows with **bolded** markers, same shape as
    mixed_sentences.json's, so they serialize identically."""

    structure_number: int
    description: str
    phrases: list[SentenceDTO]

    @classmethod
    def from_entity(cls, structure: PhraseStructure) -> "PhraseStructureDTO":
        return cls(
            structure_number=structure.structure_number,
            description=structure.description,
            phrases=[SentenceDTO.from_entity(p) for p in structure.phrases],
        )


class TopicDTO(BaseModel):
    """exercises always serializes as a list (defaulting to []), unlike
    backend/server.py's raw passthrough which omits the key entirely for
    catalog topics predating the Exercises feature. Confirmed harmless:
    frontend/viewer.html already reads it as `topic.exercises || []`."""

    topic_id: str
    number: int
    title: str
    description: str
    word_ids: list[str]
    texts: list[TextDTO]
    sentences: list[SentenceDTO]
    phrases: list[PhraseDTO]
    phrase_structures: list[PhraseStructureDTO]
    status: str
    exercises: list[dict]

    @classmethod
    def from_entity(cls, topic: Topic) -> "TopicDTO":
        return cls(
            topic_id=topic.topic_id,
            number=topic.number,
            title=topic.title,
            description=topic.description,
            word_ids=topic.word_ids,
            texts=[TextDTO.from_entity(t) for t in topic.texts],
            sentences=[SentenceDTO.from_entity(s) for s in topic.sentences],
            phrases=[PhraseDTO.from_entity(p) for p in topic.phrases],
            phrase_structures=[
                PhraseStructureDTO.from_entity(s) for s in topic.phrase_structures
            ],
            status=topic.status,
            exercises=topic.exercises,
        )


class ChapterDTO(BaseModel):
    chapter_id: str
    number: int
    title: str
    description: str
    topics: list[TopicDTO]
    status: str

    @classmethod
    def from_entity(cls, chapter: Chapter) -> "ChapterDTO":
        return cls(
            chapter_id=chapter.chapter_id,
            number=chapter.number,
            title=chapter.title,
            description=chapter.description,
            topics=[TopicDTO.from_entity(t) for t in chapter.topics],
            status=chapter.status,
        )


class ChaptersResponse(BaseModel):
    lang: str
    chapters: list[ChapterDTO]
