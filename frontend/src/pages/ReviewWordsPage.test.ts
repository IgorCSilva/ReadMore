import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRouter, createWebHistory } from 'vue-router'
import * as api from '../shared/api'
import type { Chapter } from '../shared/types'
import ReviewWordsPage from './ReviewWordsPage.vue'

vi.mock('../shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared/api')>()
  return {
    ...actual,
    getChapters: vi.fn(),
    getWords: vi.fn(),
  }
})

const STRUCTURES = [
  {
    structure_number: 1,
    description: 'Apenas o sujeito.',
    phrases: [{ sentence_number: 1, content: '**저**' }],
  },
  {
    structure_number: 2,
    description: 'Sujeito, tópico e predicado.',
    phrases: [
      { sentence_number: 1, content: '**저****는** **좋아요**.' },
      { sentence_number: 2, content: '**당신****은** **좋아요**.' },
    ],
  },
]

function topic(topic_id: string, title: string, phrase_structures: Chapter['topics'][number]['phrase_structures']) {
  return {
    topic_id, number: 1, title, description: '',
    word_ids: [], texts: [], sentences: [], phrases: [],
    phrase_structures, status: 'active', exercises: [],
  }
}

// c1/t1 has structures, c1/t2 has none (the common case — most topics have
// no phrase_structures.json yet), and every topic of c2 has none.
const CHAPTERS: Chapter[] = [
  {
    chapter_id: 'c1', number: 1, title: 'Basics', description: '', status: 'active',
    topics: [topic('t1', 'Greetings', STRUCTURES), topic('t2', 'Numbers', [])],
  },
  {
    chapter_id: 'c2', number: 2, title: 'More', description: '', status: 'active',
    topics: [topic('t3', 'Colors', [])],
  },
]

const WORDS = [
  { word_id: 'w1', original: '저', filename: '', sentence: '', cue: 'eu', gender_id: 'not_apply', particle_type: 'not_apply' },
  { word_id: 'w2', original: '는', filename: '', sentence: '', cue: 'topic marker', gender_id: 'not_apply', particle_type: 'topic' },
  { word_id: 'w3', original: '은', filename: '', sentence: '', cue: 'topic marker', gender_id: 'not_apply', particle_type: 'topic' },
  { word_id: 'w4', original: '좋아요', filename: '', sentence: '', cue: 'bom', gender_id: 'not_apply', particle_type: 'not_apply' },
  { word_id: 'w5', original: '당신', filename: '', sentence: '', cue: 'você', gender_id: 'not_apply', particle_type: 'not_apply' },
]

async function mountPage() {
  const router = createRouter({
    history: createWebHistory(),
    routes: [{ path: '/phrases-structures', name: 'phrases-structures', component: ReviewWordsPage }],
  })
  router.push('/phrases-structures')
  await router.isReady()

  const wrapper = mount(ReviewWordsPage, { attachTo: document.body, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

// Everything is collapsed on load, so any test that looks at structures has
// to open its way down to them first.
async function mountExpanded() {
  const { wrapper, router } = await mountPage()
  await wrapper.get('.review-words-chapter-header').trigger('click')
  await wrapper.get('.review-words-topic-header').trigger('click')
  return { wrapper, router }
}

describe('ReviewWordsPage', () => {
  beforeEach(() => {
    vi.mocked(api.getChapters).mockReset().mockResolvedValue({ lang: 'pt-ko', chapters: CHAPTERS })
    vi.mocked(api.getWords).mockReset().mockResolvedValue({ lang: 'pt-ko', words: WORDS })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("groups each topic's structures under its chapter, skipping topics and chapters with none", async () => {
    const { wrapper } = await mountExpanded()
    try {
      // Only c1 survives — c2's single topic has no structures, and inside
      // c1 only t1 does, so neither empty heading renders.
      const chapters = wrapper.findAll('.review-words-chapter')
      expect(chapters).toHaveLength(1)
      expect(chapters[0].get('.review-words-chapter-heading').text()).toBe('1. Basics')

      const topics = chapters[0].findAll('.review-words-topic')
      expect(topics).toHaveLength(1)
      expect(topics[0].get('.review-words-topic-heading').text()).toBe('Greetings')
      expect(topics[0].findAll('.review-words-structure')).toHaveLength(2)
    } finally {
      wrapper.unmount()
    }
  })

  it("shows each structure's description above its phrases, in structure order", async () => {
    const { wrapper } = await mountExpanded()
    try {
      const structures = wrapper.findAll('.review-words-structure')
      expect(structures.map((s) => s.get('.review-words-structure-description').text()))
        .toEqual(['Apenas o sujeito.', 'Sujeito, tópico e predicado.'])

      expect(structures[0].findAll('.review-words-phrase')).toHaveLength(1)
      expect(structures[1].findAll('.review-words-phrase').map((p) => p.text()))
        .toEqual(['저는 좋아요.', '당신은 좋아요.'])
    } finally {
      wrapper.unmount()
    }
  })

  it('renders every bolded word as its own button and leaves unmarked text plain', async () => {
    const { wrapper } = await mountExpanded()
    try {
      const phrase = wrapper.findAll('.review-words-structure')[1].findAll('.review-words-phrase')[0]
      // Host and particle are marked separately in the content, so each is
      // a separately clickable button rather than one "저는" span.
      expect(phrase.findAll('.review-words-target-word').map((b) => b.text()))
        .toEqual(['저', '는', '좋아요'])
      // The trailing period sits outside the markers and stays plain text.
      expect(phrase.text()).toBe('저는 좋아요.')
    } finally {
      wrapper.unmount()
    }
  })

  it('colors Korean particles by particle_type, leaving non-particle words plain', async () => {
    const { wrapper } = await mountExpanded()
    try {
      const buttons = wrapper.findAll('.review-words-structure')[1]
        .findAll('.review-words-phrase')[0]
        .findAll('.review-words-target-word strong')

      expect(buttons[0].attributes('style')).toBeUndefined() // 저
      expect(buttons[1].attributes('style')).toContain('color') // 는, topic
      expect(buttons[2].attributes('style')).toBeUndefined() // 좋아요
    } finally {
      wrapper.unmount()
    }
  })

  it('clicking a word reveals audio and cue actions for it', async () => {
    const { wrapper } = await mountExpanded()
    try {
      await wrapper.get('.review-words-target-word').trigger('click')
      await flushPromises()

      const balloon = document.querySelector('.target-word-balloon')
      expect(balloon).not.toBeNull()
      expect(balloon?.querySelector('[aria-label="Play audio"]')).not.toBeNull()

      const cueButton = balloon?.querySelector('[aria-label="Show cue"]')
      expect(cueButton).not.toBeNull()
      ;(cueButton as HTMLElement).click()
      await flushPromises()

      expect(document.body.textContent).toContain('eu')
    } finally {
      wrapper.unmount()
    }
  })

  it('still renders the structures when the words catalog fetch fails', async () => {
    // Catalog data is decoration only (particle colors, the balloon's
    // cue/auxiliar sentence) — losing it must not blank the page.
    vi.mocked(api.getWords).mockRejectedValue(new Error('network down'))

    const { wrapper } = await mountExpanded()
    try {
      expect(wrapper.find('.review-words-error').exists()).toBe(false)
      expect(wrapper.findAll('.review-words-structure')).toHaveLength(2)
      expect(wrapper.find('.review-words-target-word strong').attributes('style')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  describe('collapsing', () => {
    it('starts fully collapsed, showing chapter headings and no topics', async () => {
      const { wrapper } = await mountPage()
      try {
        expect(wrapper.get('.review-words-chapter-heading').text()).toBe('1. Basics')
        expect(wrapper.find('.review-words-topic').exists()).toBe(false)
        expect(wrapper.find('.review-words-structure').exists()).toBe(false)
        expect(wrapper.get('.review-words-chapter-header').attributes('aria-expanded')).toBe('false')
      } finally {
        wrapper.unmount()
      }
    })

    it('opening a chapter reveals its topics, still collapsed', async () => {
      const { wrapper } = await mountPage()
      try {
        await wrapper.get('.review-words-chapter-header').trigger('click')

        expect(wrapper.get('.review-words-chapter-header').attributes('aria-expanded')).toBe('true')
        expect(wrapper.get('.review-words-topic-heading').text()).toBe('Greetings')
        expect(wrapper.get('.review-words-topic-header').attributes('aria-expanded')).toBe('false')
        expect(wrapper.find('.review-words-structure').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })

    it('opening a topic reveals its structures, and clicking again hides them', async () => {
      const { wrapper } = await mountExpanded()
      try {
        expect(wrapper.findAll('.review-words-structure')).toHaveLength(2)

        await wrapper.get('.review-words-topic-header').trigger('click')

        expect(wrapper.find('.review-words-structure').exists()).toBe(false)
        // The topic itself stays visible — only its body collapsed.
        expect(wrapper.find('.review-words-topic-header').exists()).toBe(true)
      } finally {
        wrapper.unmount()
      }
    })

    it('collapsing a chapter hides its topics without forgetting which were open', async () => {
      const { wrapper } = await mountExpanded()
      try {
        await wrapper.get('.review-words-chapter-header').trigger('click')
        expect(wrapper.find('.review-words-topic').exists()).toBe(false)

        // Reopening restores the topic's own open state rather than
        // resetting it — the two sets are independent.
        await wrapper.get('.review-words-chapter-header').trigger('click')
        expect(wrapper.findAll('.review-words-structure')).toHaveLength(2)
      } finally {
        wrapper.unmount()
      }
    })

    it('hides an open word balloon when a section is collapsed under it', async () => {
      const { wrapper } = await mountExpanded()
      try {
        await wrapper.get('.review-words-target-word').trigger('click')
        await flushPromises()
        expect(document.querySelector('.target-word-balloon')).not.toBeNull()

        await wrapper.get('.review-words-topic-header').trigger('click')
        await flushPromises()

        expect(document.querySelector('.target-word-balloon')).toBeNull()
      } finally {
        wrapper.unmount()
      }
    })
  })

  it('shows an empty message when no topic has structures yet', async () => {
    vi.mocked(api.getChapters).mockResolvedValue({ lang: 'pt-ko', chapters: [CHAPTERS[1]] })

    const { wrapper } = await mountPage()
    try {
      expect(wrapper.get('.review-words-empty').text()).toContain('No phrase structures yet')
    } finally {
      wrapper.unmount()
    }
  })

  it('shows an error message if the chapters fetch fails', async () => {
    vi.mocked(api.getChapters).mockRejectedValue(new Error('network down'))

    const { wrapper } = await mountPage()
    try {
      expect(wrapper.get('.review-words-error').text()).toContain('network down')
    } finally {
      wrapper.unmount()
    }
  })
})
