<template>
  <div class="review-words-page">
    <div class="review-words-header">
      <h1 class="review-words-title">Phrase Structures</h1>
    </div>

    <div class="review-words-loading" v-if="isLoading">
      <div class="review-words-spinner"></div>
    </div>

    <p class="review-words-error" v-else-if="error">Couldn't load phrase structures ({{ error }}).</p>

    <p class="review-words-empty" v-else-if="!groups.length">No phrase structures yet.</p>

    <template v-else>
      <section class="review-words-chapter" v-for="chapter in groups" :key="chapter.chapter_id">
        <button
          type="button"
          class="review-words-chapter-header"
          :aria-expanded="isChapterOpen(chapter.chapter_id)"
          @click="toggleChapter(chapter.chapter_id)"
        >
          <span class="review-words-chapter-heading">{{ chapter.number }}. {{ chapter.title }}</span>
          <span class="review-words-meta">{{ chapter.topics.length }} {{ chapter.topics.length === 1 ? 'topic' : 'topics' }}</span>
          <span class="review-words-chevron" aria-hidden="true">{{ isChapterOpen(chapter.chapter_id) ? '▾' : '▸' }}</span>
        </button>

        <div class="review-words-chapter-body" v-if="isChapterOpen(chapter.chapter_id)">
          <div class="review-words-topic" v-for="topic in chapter.topics" :key="topic.topic_id">
            <button
              type="button"
              class="review-words-topic-header"
              :aria-expanded="isTopicOpen(topic.topic_id)"
              @click="toggleTopic(topic.topic_id)"
            >
              <span class="review-words-topic-heading">{{ topic.title }}</span>
              <span class="review-words-meta">{{ topic.structures.length }} {{ topic.structures.length === 1 ? 'structure' : 'structures' }}</span>
              <span class="review-words-chevron" aria-hidden="true">{{ isTopicOpen(topic.topic_id) ? '▾' : '▸' }}</span>
            </button>

            <div class="review-words-topic-body" v-if="isTopicOpen(topic.topic_id)">
              <div
                class="review-words-structure"
                v-for="structure in topic.structures"
                :key="structure.structure_number"
              >
                <div class="review-words-structure-description">{{ structure.description }}</div>

                <p
                  class="review-words-phrase"
                  v-for="phrase in structure.phrases"
                  :key="phrase.sentence_number"
                ><template v-for="(part, index) in phrase.parts" :key="index"><button
                    v-if="part.bold"
                    type="button"
                    class="review-words-target-word"
                    @click="onWordClick($event, part.text)"
                  ><strong :style="part.color ? { color: part.color } : undefined">{{ part.display }}</strong></button><span v-else>{{ part.text }}</span></template></p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <TargetWordBalloon ref="balloonRef" />
  </div>
</template>

<script setup lang="ts">
// The /phrases-structures page. Replaces the date-chunked word list this
// page used to be, back when it was /review-words — which is where the file
// name and the review-words-* class prefix come from. Shows each topic's
// phrase structures (content/<pair>/chapter_N/topic_N/
// phrase_structures.json, authored by introduce_content/
// 10_add_phrase_structures.md) grouped under their chapter, collapsible at
// both levels — a sentence pattern per structure, its origin-language
// description above a few target-language phrases.
//
// Every **bolded** word gets the same clickable treatment the /read page
// gives its sentences (audio + information balloon, Korean particles
// colored by particle_type) — the shared lookup lives in
// shared/targetWordStyles.ts, which features/sentences/Sentences.vue uses
// too. Unlike that component, rendering here is declarative rather than
// innerHTML, so the bold spans are resolved up front in `groups` instead of
// at render time.
import { computed, onMounted, ref } from 'vue'
import TargetWordBalloon from '../components/TargetWordBalloon.vue'
import { getChapters, getWords } from '../shared/api'
import { ensureUserEmail } from '../shared/currentUser'
import { formatWordByParticle, getParticle } from '../shared/koreanParticles'
import { getLangPair } from '../shared/languagePreference'
import {
  buildWordStyleMap,
  lookupWordStyle,
  splitBoldParts,
  type TargetWordStyle,
} from '../shared/targetWordStyles'
import type { Chapter } from '../shared/types'

// Read once per mount, same as every other page that needs the pair.
const LANG = getLangPair()

const isLoading = ref(true)
const error = ref('')
const chapters = ref<Chapter[]>([])
const wordStyles = ref(new Map<string, TargetWordStyle>())
const balloonRef = ref<InstanceType<typeof TargetWordBalloon> | null>(null)

// Sets, not a single "expandedId" like ShadowingPage's text accordion:
// chapters and topics here are a reference index to scan and compare
// against, so opening one must not collapse another. Everything starts
// closed so the page opens as a browsable outline rather than the whole
// curriculum's phrases at once.
const openChapters = ref(new Set<string>())
const openTopics = ref(new Set<string>())

function isChapterOpen(chapterId: string): boolean {
  return openChapters.value.has(chapterId)
}

function isTopicOpen(topicId: string): boolean {
  return openTopics.value.has(topicId)
}

// The balloon is positioned against a word that collapsing removes from the
// page, so leaving it open would strand it over unrelated content.
function toggle(set: Set<string>, id: string): void {
  balloonRef.value?.hide()
  if (set.has(id)) set.delete(id)
  else set.add(id)
}

function toggleChapter(chapterId: string): void {
  toggle(openChapters.value, chapterId)
}

function toggleTopic(topicId: string): void {
  toggle(openTopics.value, topicId)
}

interface RenderedPart {
  text: string
  bold: boolean
  // Pre-resolved so the template stays free of lookups: `display` is the
  // particle-formatted spelling, `color` its per-particle-type color (null
  // for every non-particle word, in every language).
  display: string
  color: string | null
}

interface RenderedPhrase {
  sentence_number: number
  parts: RenderedPart[]
}

interface RenderedStructure {
  structure_number: number
  description: string
  phrases: RenderedPhrase[]
}

interface RenderedTopic {
  topic_id: string
  title: string
  structures: RenderedStructure[]
}

interface RenderedChapter {
  chapter_id: string
  number: number
  title: string
  topics: RenderedTopic[]
}

// Bare target code ("ko" out of "pt-ko") — what TargetWordBalloon wants for
// the TTS lang and its speechSynthesis fallback.
const targetLangCode = computed(() => {
  return typeof LANG === 'string' ? LANG.split('-')[1] : undefined
})

function renderParts(content: string): RenderedPart[] {
  return splitBoldParts(content).map((part) => {
    if (!part.bold) return { ...part, display: part.text, color: null }
    const particleTypeId = lookupWordStyle(wordStyles.value, part.text)?.particleTypeId
    return {
      ...part,
      display: formatWordByParticle(part.text, particleTypeId),
      color: particleTypeId ? getParticle(particleTypeId).color : null,
    }
  })
}

// Chapters and topics with nothing authored yet are dropped rather than
// rendered as empty headings — most topics have no phrase_structures.json,
// so without this the page would be mostly titles.
const groups = computed<RenderedChapter[]>(() => {
  const result: RenderedChapter[] = []

  for (const chapter of chapters.value) {
    const topics: RenderedTopic[] = []

    for (const topic of chapter.topics || []) {
      const structures = (topic.phrase_structures || []).map((structure) => ({
        structure_number: structure.structure_number,
        description: structure.description,
        phrases: (structure.phrases || []).map((phrase) => ({
          sentence_number: phrase.sentence_number,
          parts: renderParts(phrase.content),
        })),
      }))
      if (structures.length) {
        topics.push({ topic_id: topic.topic_id, title: topic.title, structures })
      }
    }

    if (topics.length) {
      result.push({
        chapter_id: chapter.chapter_id,
        number: chapter.number,
        title: chapter.title,
        topics,
      })
    }
  }

  return result
})

function onWordClick(event: MouseEvent, word: string): void {
  // Without this, the click bubbles to document and TargetWordBalloon's own
  // outside-click listener (added the moment it mounts) sees this same
  // opening click and immediately hides what showFor() just opened — same
  // reasoning as Sentences.vue's handleListClick.
  event.stopPropagation()
  const info = lookupWordStyle(wordStyles.value, word)
  balloonRef.value?.showFor(event.currentTarget, {
    word,
    lang: targetLangCode.value || 'en',
    cue: info?.cue || '',
    auxiliarSentence: info?.auxiliarSentence || '',
  })
}

onMounted(async () => {
  try {
    // /chapters is already filtered to the topics enabled for this user
    // (see GetChapters), so this page shows structures for exactly the
    // topics Home does. The catalog words are only decoration (particle
    // colors, cue/auxiliar sentence in the balloon), so a failure there
    // must not blank the page — hence the separate catch, same reasoning as
    // Sentences.vue's ensureWordStyleMap.
    const email = ensureUserEmail()
    const [chaptersData, wordsData] = await Promise.all([
      getChapters(email, LANG),
      getWords(LANG).catch(() => ({ lang: LANG, words: [] })),
    ])
    chapters.value = chaptersData.chapters || []
    wordStyles.value = buildWordStyleMap(wordsData.words || [])
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'unknown error'
  } finally {
    isLoading.value = false
  }
})
</script>

<style scoped>
.review-words-page {
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.review-words-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-words-title {
  margin: 0;
  font-size: 20px;
}

.review-words-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 0;
}

.review-words-spinner {
  width: 30px;
  height: 30px;
  border: 3px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: review-words-spin 0.8s linear infinite;
}

@keyframes review-words-spin {
  to { transform: rotate(360deg); }
}

.review-words-error,
.review-words-empty {
  color: var(--muted);
  text-align: center;
}

.review-words-chapter {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Both headers are plain full-width buttons rather than cards — the visual
   grouping comes from the heading weight and the divider rule below, same
   as the flat list this page replaced. */
.review-words-chapter-header,
.review-words-topic-header {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 0;
  border: none;
  background: none;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.review-words-chapter-heading {
  font-size: 14px;
  font-weight: 700;
  color: var(--muted);
}

/* Fills the gap between the heading and the topic count, so the chevrons of
   every chapter line up down the right edge. */
.review-words-chapter-header::after {
  content: '';
  order: 1;
  flex: 1;
  height: 1px;
  background: var(--border);
}

.review-words-chapter-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 12px between structure cards, matching the spacing they had in the flat
   (always-expanded) version of this list. */
.review-words-topic-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.review-words-topic {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.review-words-topic-heading {
  flex: 1;
  font-size: 16px;
  font-weight: 600;
}

.review-words-meta,
.review-words-chevron {
  order: 2;
  font-size: 12px;
  color: var(--muted);
}

.review-words-chapter-header:hover .review-words-chapter-heading,
.review-words-topic-header:hover .review-words-topic-heading {
  color: var(--accent);
}

.review-words-structure {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-words-structure-description {
  font-size: 13px;
  color: var(--muted);
}

.review-words-phrase {
  margin: 0;
  font-size: 17px;
  line-height: 1.6;
}

/* Inline so a phrase reads as one line of text, not a row of chips — the
   button exists for the click target and keeps no visual box of its own. */
.review-words-target-word {
  display: inline;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.review-words-target-word strong {
  color: var(--accent);
}

.review-words-target-word:hover strong {
  text-decoration: underline;
}
</style>
