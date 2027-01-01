import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../shared/api'
import { cacheKey, writeCache } from '../../shared/cache'
import { resetUserWordsStoreForTests } from '../../shared/userWords'
import Phrases from './Phrases.vue'

vi.mock('../../shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api')>()
  return {
    ...actual,
    getUserWords: vi.fn(),
    getWords: vi.fn(),
  }
})

function word(id: string, original: string, gender = 'not_apply') {
  return {
    word_id: id,
    original,
    filename: `${original}.webp`,
    sentence: '',
    cue: '',
    gender_id: gender,
    particle_type: 'not_apply',
    confident: false,
    shown_count: 0,
    show: true,
  }
}

const PADRE = word('wd-0001', 'padre', 'masculine')
const MADRE = word('wd-0002', 'madre', 'feminine')
const HIJO = word('wd-0003', 'hijo', 'masculine')
const HIJA = word('wd-0004', 'hija', 'feminine')
const HERMANO = word('wd-0005', 'hermano', 'masculine')
const HERMANA = word('wd-0006', 'hermana', 'feminine')
const ABUELO = word('wd-0007', 'abuelo', 'masculine')
const ABUELA = word('wd-0008', 'abuela', 'feminine')
const TIO = word('wd-0009', 'tío', 'masculine')

const ALL_WORDS = [PADRE, MADRE, HIJO, HIJA, HERMANO, HERMANA, ABUELO, ABUELA, TIO]

const TOPIC = {
  word_ids: ['wd-0001', 'wd-0002', 'wd-0003', 'wd-0004', 'wd-0005', 'wd-0006', 'wd-0007', 'wd-0008'],
  phrases: [
    { id: 'sent-1', sentence: 'Mi padre y mi madre viajan juntos.', word_ids: ['wd-0001', 'wd-0002'] },
  ],
}

const EARLIER_TOPIC = {
  word_ids: ['wd-0009'],
  phrases: [{ id: 'sent-r1', sentence: 'Mi tío llegó tarde.', word_ids: ['wd-0009'] }],
}

const ALL_CHAPTERS = [{ topics: [EARLIER_TOPIC, TOPIC] }]

// Same trick used across Reading/Dictation/Quiz's own tests: pinning
// Math.random just under 1 makes the Fisher-Yates shuffle's swap index
// always equal the current index, a same-index no-op — every pre-shuffle
// insertion order (correct words first, then the distractor pool in
// topic.word_ids order) survives intact so tests can assert exact option
// order/labels.
const NO_SHUFFLE_RANDOM = 0.999999

function options(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll<HTMLButtonElement>('.phrase-option')
}

function findOptionByText(wrapper: ReturnType<typeof mount>, text: string) {
  const found = options(wrapper).find((o) => o.find('.phrase-option-label').text() === text)
  if (!found) throw new Error(`no phrase option with text "${text}"`)
  return found
}

describe('Phrases', () => {
  beforeEach(() => {
    localStorage.clear()
    resetUserWordsStoreForTests()
    vi.mocked(api.getUserWords).mockReset()
    // Empty by default so every test below keeps resolving tagged word_ids
    // against its own getUserWords list alone — the catalog is only a
    // fallback for ids missing from it (see the enabled-topics test below).
    vi.mocked(api.getWords).mockResolvedValue({ lang: 'pt-es', words: [] })
    vi.spyOn(Math, 'random').mockReturnValue(NO_SHUFFLE_RANDOM)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('shows the empty state when the topic has no usable phrases', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', { word_ids: [], phrases: [] })

      expect(wrapper.find<HTMLElement>('#phrases-empty-state').element.style.display).toBe('block')
      expect(wrapper.find<HTMLElement>('#phrases-stage').element.style.display).toBe('none')
    } finally {
      wrapper.unmount()
    }
  })

  it('renders instantly from a cached word list and refreshes in the background', async () => {
    writeCache(cacheKey('user-words', 'test@example.com', 'pt-es', 'target', 'origin'), ALL_WORDS)
    vi.mocked(api.getUserWords).mockReturnValue(new Promise(() => {}))

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)

      expect(wrapper.find<HTMLElement>('#phrases-stage').element.style.display).toBe('flex')
      expect(wrapper.find('#phrases-counter').text()).toBe('1 / 1')
    } finally {
      wrapper.unmount()
    }
  })

  it('builds 8 options: the correct words first, padded with topic distractors', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)

      const labels = options(wrapper).map((o) => o.find('.phrase-option-label').text())
      expect(labels).toEqual(['padre', 'madre', 'hijo', 'hija', 'hermano', 'hermana', 'abuelo', 'abuela']);
      for (const opt of options(wrapper)) {
        expect(opt.classes()).toContain('dimmed')
      }
    } finally {
      wrapper.unmount()
    }
  })

  it('tapping the correct words in order badges them and un-dims them, then completes and auto-advances after 1s', async () => {
    vi.useFakeTimers()
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)

      await findOptionByText(wrapper, 'padre').trigger('click')
      expect(findOptionByText(wrapper, 'padre').classes()).not.toContain('dimmed')
      expect(findOptionByText(wrapper, 'padre').find('.phrase-option-order-badge').text()).toBe('1')

      await findOptionByText(wrapper, 'madre').trigger('click')
      expect(findOptionByText(wrapper, 'madre').find('.phrase-option-order-badge').text()).toBe('2')
      expect(findOptionByText(wrapper, 'padre').classes()).toContain('phrase-option-correct')
      expect(findOptionByText(wrapper, 'madre').classes()).toContain('phrase-option-correct')

      // single-phrase topic: advancing wraps back to the same round
      await vi.advanceTimersByTimeAsync(999)
      expect(wrapper.find('#phrases-counter').text()).toBe('1 / 1')
      await vi.advanceTimersByTimeAsync(1)
      // a fresh round was loaded — the previous selection state is reset
      expect(findOptionByText(wrapper, 'padre').classes()).toContain('dimmed')
      expect(findOptionByText(wrapper, 'padre').classes()).not.toContain('phrase-option-correct')
    } finally {
      wrapper.unmount()
    }
  })

  it('a wrong tap locks the round, reveals the filled sentence, and shows Proceed instead of auto-advancing', async () => {
    vi.useFakeTimers()
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)

      await findOptionByText(wrapper, 'hijo').trigger('click')

      expect(findOptionByText(wrapper, 'hijo').classes()).toContain('phrase-option-wrong')
      expect(wrapper.find<HTMLElement>('#phrase-audio-btn').element.style.display).toBe('none')
      expect(wrapper.find<HTMLElement>('#phrase-sentence-display').element.style.display).toBe('block')
      expect(wrapper.find<HTMLElement>('#phrase-proceed-btn').element.style.display).toBe('flex')

      await vi.advanceTimersByTimeAsync(5000)
      expect(wrapper.find('#phrases-counter').text()).toBe('1 / 1')

      await wrapper.find('#phrase-proceed-btn').trigger('click')
      expect(wrapper.find<HTMLElement>('#phrase-proceed-btn').element.style.display).toBe('none')
      expect(wrapper.find<HTMLElement>('#phrase-audio-btn').element.style.display).toBe('flex')
    } finally {
      wrapper.unmount()
    }
  })

  it('further taps are ignored once a round has locked (correct or wrong)', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)

      await findOptionByText(wrapper, 'hijo').trigger('click') // wrong, locks
      await findOptionByText(wrapper, 'padre').trigger('click') // ignored

      expect(findOptionByText(wrapper, 'padre').find('.phrase-option-order-badge').text()).toBe('')
    } finally {
      wrapper.unmount()
    }
  })

  it('pause() cancels a pending auto-advance', async () => {
    vi.useFakeTimers()
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC)
      await findOptionByText(wrapper, 'padre').trigger('click')
      await findOptionByText(wrapper, 'madre').trigger('click')

      wrapper.vm.pause()
      await vi.advanceTimersByTimeAsync(2000)

      expect(findOptionByText(wrapper, 'padre').classes()).toContain('phrase-option-correct')
    } finally {
      wrapper.unmount()
    }
  })

  it('pulls a reinforcement word into its own round, sourced from the topic that actually teaches it', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC, undefined, undefined, ALL_CHAPTERS, ['wd-0009'])

      expect(wrapper.find('#phrases-counter').text()).toBe('1 / 2')
    } finally {
      wrapper.unmount()
    }
  })

  it('reports progress via onProgress as rounds advance, and (0, 0) for the empty state', async () => {
    vi.useFakeTimers()
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const progress: Array<[number, number]> = []
    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show(
        'test@example.com', 'pt-es', TOPIC, undefined, undefined, ALL_CHAPTERS, ['wd-0009'],
        (current: number, total: number) => progress.push([current, total]),
      )
      expect(progress).toEqual([[1, 2]])

      await findOptionByText(wrapper, 'padre').trigger('click')
      await findOptionByText(wrapper, 'madre').trigger('click')
      await vi.advanceTimersByTimeAsync(1000)
      expect(progress).toEqual([[1, 2], [2, 2]])

      await wrapper.vm.show('test@example.com', 'pt-es', { word_ids: [], phrases: [] }, undefined, undefined, undefined, undefined,
        (current: number, total: number) => progress.push([current, total]))
      expect(progress).toEqual([[1, 2], [2, 2], [0, 0]])
    } finally {
      wrapper.unmount()
    }
  })

  it('resumes at a given startIndex instead of always restarting at round 1', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show(
        'test@example.com', 'pt-es', TOPIC, undefined, undefined, ALL_CHAPTERS, ['wd-0009'],
        undefined, 1,
      )
      expect(wrapper.find('#phrases-counter').text()).toBe('2 / 2')
    } finally {
      wrapper.unmount()
    }
  })

  it('blanks out a multi-word vocabulary entry (e.g. "un día") instead of leaving the sentence fully revealed', async () => {
    // Regression test: backend/words/es_words.json has entries whose
    // "word" is itself multiple space-separated tokens (e.g. "un día").
    // The old tokenizer split the sentence into single-word chunks and
    // compared each chunk to the whole expected phrase, which could never
    // match — so the pointer never advanced and the "blanks" view rendered
    // the complete, unblanked sentence for every word in it, not just the
    // multi-word one.
    const UN_DIA = word('wd-0010', 'un día')
    const VIAJAR = word('wd-0011', 'viajar')
    const words = [UN_DIA, VIAJAR]
    const topic = {
      word_ids: ['wd-0010', 'wd-0011'],
      phrases: [
        { id: 'sent-2', sentence: 'Un día, quiero viajar por todo el mundo.', word_ids: ['wd-0010', 'wd-0011'] },
      ],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', topic)

      await wrapper.find('#phrase-toggle-btn').trigger('click') // audio -> blanks
      const display = wrapper.find('#phrase-sentence-display')
      const html = display.html()

      expect(display.text()).not.toContain('Un día')
      expect(display.text()).not.toContain('viajar')
      expect(html.match(/phrase-blank/g)).toHaveLength(2)
      expect(display.text()).toContain(', quiero')
      expect(display.text()).toContain('por todo el mundo.')
    } finally {
      wrapper.unmount()
    }
  })

  it('blanks out Korean words glued to a following particle/ending with no space', async () => {
    // Regression test: Korean has no spaces between a word and the
    // particle/ending glued onto it (e.g. "아침" + "에" -> "아침에", "저" + "는"
    // -> "저는"). findWordMatch used to require a non-letter character on
    // BOTH sides of a match, so these never matched and were left fully
    // revealed instead of blanked.
    const ACHIM = word('wd-0301', '아침')
    const JEO = word('wd-0302', '저')
    const NEUN = word('wd-0303', '는')
    const JAL = word('wd-0304', '잘')
    const JINAEYO = word('wd-0305', '지내요')
    const words = [ACHIM, JEO, NEUN, JAL, JINAEYO]
    const topic = {
      word_ids: ['wd-0301', 'wd-0302', 'wd-0303', 'wd-0304', 'wd-0305'],
      phrases: [
        {
          id: 'sent-ko-1',
          sentence: '아침에 저는 잘 지내요.',
          word_ids: ['wd-0301', 'wd-0302', 'wd-0303', 'wd-0304', 'wd-0305'],
        },
      ],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-ko', words })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-ko', topic)

      await wrapper.find('#phrase-toggle-btn').trigger('click') // audio -> blanks
      const display = wrapper.find('#phrase-sentence-display')
      const html = display.html()

      expect(display.text()).not.toContain('아침')
      expect(display.text()).not.toContain('저')
      expect(display.text()).not.toContain('는')
      expect(display.text()).not.toContain('잘')
      expect(display.text()).not.toContain('지내요')
      expect(html.match(/phrase-blank/g)).toHaveLength(5)
      expect(display.text()).toContain('에') // particle stays as plain gap text
    } finally {
      wrapper.unmount()
    }
  })

  it('blanks out a Korean particle/copula ending glued onto an untaught stem on its LEFT', async () => {
    // Regression test: "마리나예요" is "마리나" (an untaught proper noun, never
    // tagged as a word_id) + "예요" (a taught copula ending) glued together
    // with no space. Unlike the noun+trailing-particle case above, here the
    // taught word is on the right of the glue point, so a left-boundary
    // check (character before the match isn't a letter) used to reject it:
    // "나" immediately precedes "예요" with no separator.
    const EYO = word('wd-0401', '예요')
    const topic = {
      word_ids: ['wd-0401'],
      phrases: [{ id: 'sent-ko-2', sentence: '마리나예요.', word_ids: ['wd-0401'] }],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-ko', words: [EYO] })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-ko', topic)

      await wrapper.find('#phrase-toggle-btn').trigger('click') // audio -> blanks
      const display = wrapper.find('#phrase-sentence-display')

      expect(display.text()).not.toContain('예요')
      expect(display.html().match(/phrase-blank/g)).toHaveLength(1)
      expect(display.text()).toContain('마리나') // untaught stem stays visible
    } finally {
      wrapper.unmount()
    }
  })

  it('still splits off a Korean particle taught in a topic the user has not enabled', async () => {
    // Regression test: a phrase tags word_ids from wherever each word was
    // first taught, so chapter 1 topic 5's "한국 사람들은 밥을 많이 먹어요." tags
    // the topic particle 은 — introduced back in topic 1. GET /data only
    // returns words from topics currently enabled for the user, so with
    // topic 1 not enabled, 은 was missing from that list and the tagged id
    // resolved to nothing. It was then dropped from correctWords entirely:
    // left unblanked, and — since Korean glues a particle onto its host
    // with no space for tokenizeGapWords to split on — swallowed into a
    // single image square reading "사람들은" instead of getting its own.
    // filename cleared so every square renders as a text label, which is
    // what this test reads to check the split — see the images-mode tests
    // below for the picture/border rendering itself.
    const EUN = { ...word('wd-0360', '은'), filename: '' }
    const BAP = { ...word('wd-0175', '밥'), filename: '' }
    const MANI = { ...word('wd-0822', '많이'), filename: '' }
    const topic = {
      word_ids: ['wd-0175', 'wd-0822'],
      phrases: [
        {
          id: 'sent-ko-3',
          sentence: '한국 사람들은 밥을 많이 먹어요.',
          word_ids: ['wd-0360', 'wd-0175', 'wd-0822'],
        },
      ],
    }
    // 은 is absent here (its topic isn't enabled) but present in the catalog.
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-ko', words: [BAP, MANI] })
    vi.mocked(api.getWords).mockResolvedValue({ lang: 'pt-ko', words: [EUN, BAP, MANI] })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-ko', topic)
      await wrapper.find('#phrase-mode-btn').trigger('click')

      const labels = wrapper
        .findAll('.phrase-image-square')
        .map((s) => s.find('.phrase-image-fallback-label').text())
      // 은 is its own square, not glued onto 사람들; 을 and 먹어요 stay plain
      // gap words, which is correct — the phrase never tagged them.
      expect(labels).toEqual(['한국', '사람들', '은', '밥', '을', '많이', '먹어요'])

      await wrapper.find('#phrase-toggle-btn').trigger('click') // images -> blanks
      const display = wrapper.find('#phrase-sentence-display')
      expect(display.html().match(/phrase-blank/g)).toHaveLength(3)
      expect(display.text()).toBe('한국 사람들____ ____을 ____ 먹어요.')
    } finally {
      wrapper.unmount()
    }
  })

  // No gap words between "Padre" and "madre" on purpose — this test is
  // about per-word image/border rendering, not the separate gap-word
  // behavior covered by its own test below.
  const NO_GAP_TOPIC = {
    word_ids: ['wd-0001', 'wd-0002'],
    phrases: [{ id: 'sent-nogap', sentence: 'Padre madre.', word_ids: ['wd-0001', 'wd-0002'] }],
  }

  it('the mode button switches to images mode, showing gender-bordered squares for words with pictures', async () => {
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', NO_GAP_TOPIC)

      expect(wrapper.find<HTMLElement>('#phrase-audio-btn').element.style.display).toBe('flex')
      expect(wrapper.find<HTMLElement>('#phrase-images-row').element.style.display).toBe('none')
      // in listen mode, the icon previews the mode a click switches TO
      expect(wrapper.find('#phrase-mode-btn').text()).toBe('🖼️')

      await wrapper.find('#phrase-mode-btn').trigger('click')

      expect(wrapper.find<HTMLElement>('#phrase-audio-btn').element.style.display).toBe('none')
      expect(wrapper.find<HTMLElement>('#phrase-images-row').element.style.display).toBe('flex')
      expect(wrapper.find('#phrase-mode-btn').text()).toBe('🔊')

      const squares = wrapper.findAll<HTMLElement>('.phrase-image-square')
      expect(squares).toHaveLength(2) // padre, madre — both have a filename

      const [padreSquare, madreSquare] = squares
      expect(padreSquare.find('img').attributes('src')).toBe('/images/padre.webp')
      expect(padreSquare.element.style.borderColor).toBe('rgb(79, 140, 255)') // masculine
      expect(madreSquare.find('img').attributes('src')).toBe('/images/madre.webp')
      expect(madreSquare.element.style.borderColor).toBe('rgb(255, 94, 139)') // feminine

      // the eye button still cycles on into blanks/filled from images mode
      await wrapper.find('#phrase-toggle-btn').trigger('click')
      expect(wrapper.find<HTMLElement>('#phrase-images-row').element.style.display).toBe('none')
      expect(wrapper.find<HTMLElement>('#phrase-sentence-display').element.style.display).toBe('block')

      // switching back to listen mode jumps straight to the audio button,
      // discarding wherever the eye-cycle currently was
      await wrapper.find('#phrase-mode-btn').trigger('click')
      expect(wrapper.find<HTMLElement>('#phrase-audio-btn').element.style.display).toBe('flex')
      expect(wrapper.find<HTMLElement>('#phrase-sentence-display').element.style.display).toBe('none')
      expect(wrapper.find('#phrase-mode-btn').text()).toBe('🖼️')
    } finally {
      wrapper.unmount()
    }
  })

  it('a neuter word gets a gray border, a not_apply word gets a beige border, and a word with no filename falls back to a text tile instead of being skipped', async () => {
    const NINO = word('wd-0101', 'niño', 'neuter')
    const PERRO = word('wd-0102', 'perro', 'not_apply')
    const RAPIDO = { ...word('wd-0103', 'rápido'), filename: '' }
    const words = [NINO, PERRO, RAPIDO]
    // No gap words between the three, same reason as NO_GAP_TOPIC above —
    // this test is about border/fallback rendering, not gap words.
    const topic = {
      word_ids: ['wd-0101', 'wd-0102', 'wd-0103'],
      phrases: [
        { id: 'sent-3', sentence: 'Niño perro rápido.', word_ids: ['wd-0101', 'wd-0102', 'wd-0103'] },
      ],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', topic)
      await wrapper.find('#phrase-mode-btn').trigger('click')

      const squares = wrapper.findAll<HTMLElement>('.phrase-image-square')
      expect(squares).toHaveLength(3) // every correctWords entry gets a square, image or not

      expect(squares[0].find('img').attributes('src')).toBe('/images/niño.webp')
      expect(squares[0].element.style.borderColor).toBe('rgb(139, 145, 160)')

      expect(squares[1].find('img').attributes('src')).toBe('/images/perro.webp')
      expect(squares[1].element.style.borderColor).toBe('')

      // "rápido" has no filename -> no img, just its own text as a fallback
      expect(squares[2].find('img').exists()).toBe(false)
      expect(squares[2].find('.phrase-image-fallback-label').text()).toBe('rápido')
    } finally {
      wrapper.unmount()
    }
  })

  it('falls back to the word\'s text when every image candidate 404s (e.g. a function word with no illustrated picture)', async () => {
    const EST = word('wd-0201', 'est')
    // No gap words around "Est" on purpose, same reason as NO_GAP_TOPIC above.
    const topic = {
      word_ids: ['wd-0201'],
      phrases: [{ id: 'sent-4', sentence: 'Est.', word_ids: ['wd-0201'] }],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-fr', words: [EST] })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-fr', topic)
      await wrapper.find('#phrase-mode-btn').trigger('click')

      const square = wrapper.find<HTMLElement>('.phrase-image-square')
      const img = square.find('img')
      expect(img.exists()).toBe(true)

      // simulate every extension candidate 404ing, one after another
      for (let i = 0; i < 6; i++) await img.trigger('error')

      expect(wrapper.find('.phrase-image-square img').exists()).toBe(false)
      expect(wrapper.find('.phrase-image-fallback-label').text()).toBe('est')
    } finally {
      wrapper.unmount()
    }
  })

  it('words the phrase never tagged as taught also get a square, with a beige border, interleaved in sentence order', async () => {
    const topic = {
      word_ids: ['wd-0001', 'wd-0002'],
      phrases: [
        { id: 'sent-5', sentence: 'El padre y la madre.', word_ids: ['wd-0001', 'wd-0002'] },
      ],
    }
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', topic)
      await wrapper.find('#phrase-mode-btn').trigger('click')

      const squares = wrapper.findAll<HTMLElement>('.phrase-image-square')
      // "El", padre, "y", "la", madre — untaught gap words interleaved with
      // the two taught words, in sentence order
      expect(squares).toHaveLength(5)

      expect(squares[0].find('.phrase-image-fallback-label').text()).toBe('El')
      expect(squares[0].element.style.borderColor).toBe('beige')
      expect(squares[0].find('img').exists()).toBe(false)

      expect(squares[1].find('img').attributes('src')).toBe('/images/padre.webp') // taught
      expect(squares[1].element.style.borderColor).toBe('rgb(79, 140, 255)') // masculine, not beige

      expect(squares[2].find('.phrase-image-fallback-label').text()).toBe('y')
      expect(squares[2].element.style.borderColor).toBe('beige')

      expect(squares[3].find('.phrase-image-fallback-label').text()).toBe('la')
      expect(squares[3].element.style.borderColor).toBe('beige')

      expect(squares[4].find('img').attributes('src')).toBe('/images/madre.webp') // taught
      expect(squares[4].element.style.borderColor).toBe('rgb(255, 94, 139)') // feminine, not beige
    } finally {
      wrapper.unmount()
    }
  })

  it("listen mode auto-plays each round's audio; images mode stays silent", async () => {
    vi.useFakeTimers()
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC, undefined, undefined, ALL_CHAPTERS, ['wd-0009'])
      expect(playSpy).toHaveBeenCalledTimes(1) // round 1 auto-plays in listen mode (the default)

      await wrapper.find('#phrase-mode-btn').trigger('click') // -> images mode
      playSpy.mockClear()

      await findOptionByText(wrapper, 'padre').trigger('click')
      await findOptionByText(wrapper, 'madre').trigger('click')
      await vi.advanceTimersByTimeAsync(1000) // advances into round 2 (reinforcement)

      expect(wrapper.find('#phrases-counter').text()).toBe('2 / 2')
      expect(playSpy).not.toHaveBeenCalled() // images mode: no auto-play on the new round

      await wrapper.find('#phrase-mode-btn').trigger('click') // back to listen mode
      await findOptionByText(wrapper, 'tío').trigger('click')
      await vi.advanceTimersByTimeAsync(1000) // advances back to round 1

      expect(wrapper.find('#phrases-counter').text()).toBe('1 / 2')
      expect(playSpy).toHaveBeenCalledTimes(1) // listen mode again: auto-plays the new round
    } finally {
      wrapper.unmount()
    }
  })

  it('marks a reinforcement word option with the 💪 badge', async () => {
    vi.useFakeTimers()
    vi.mocked(api.getUserWords).mockResolvedValue({ lang: 'pt-es', words: ALL_WORDS })

    const wrapper = mount(Phrases, { attachTo: document.body })
    try {
      await wrapper.vm.show('test@example.com', 'pt-es', TOPIC, undefined, undefined, ALL_CHAPTERS, ['wd-0009'])

      // With Math.random pinned (no-shuffle), round 1 is the topic's own
      // padre/madre phrase and tío isn't among its 8 options at all (the
      // distractor pool is capped before reaching it) — complete round 1
      // to advance into round 2, the reinforcement round pulled from tío's
      // own topic.
      await findOptionByText(wrapper, 'padre').trigger('click')
      await findOptionByText(wrapper, 'madre').trigger('click')
      await vi.advanceTimersByTimeAsync(1000)

      expect(wrapper.find('#phrases-counter').text()).toBe('2 / 2')
      expect(findOptionByText(wrapper, 'tío').find('.reinforcement-badge').exists()).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })
})
