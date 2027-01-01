// The per-word lookup behind the "**bold** span -> clickable, styled target
// word" treatment, shared by features/sentences/Sentences.vue (the /read
// page) and pages/ReviewWordsPage.vue (the phrase-structures page). Both
// resolve a bold span by its exact surface spelling against the /words
// catalog, so the elision table and the lookup fallbacks have to stay
// identical between them — hence one copy here rather than one per view.
//
// Rendering itself is deliberately not here: Sentences.vue builds HTML
// strings imperatively, ReviewWordsPage renders parts declaratively, and
// splitBoldParts is the only piece of that worth sharing.
import type { Word } from './types'

export interface TargetWordStyle {
  // From the word's catalog row — "topic", "subject", ... for Korean
  // particles, "not_apply"/"" for everything else. Feeds
  // koreanParticles.ts's getParticle for the per-particle color.
  particleTypeId: string
  cue: string
  auxiliarSentence: string
}

// Content bolds elided French pronouns/articles on their own (e.g.
// "**m'****appelle**" inside "je m'appelle") so each half of the contraction
// stays independently clickable — but the elided surface form ("m'") never
// matches the dictionary word it stands for ("me"), which is what the style
// map is keyed by. This maps each elided form back to the base word(s) to
// retry when the direct lookup misses, mirroring the elisions
// backend/app/domain/text_boundaries.py's French strategy already knows
// about.
export const FRENCH_ELISION_TO_BASE: Record<string, string[]> = {
  "j'": ['je'],
  "m'": ['me'],
  "t'": ['te'],
  "s'": ['se'],
  "l'": ['le', 'la'],
  "n'": ['ne'],
  "d'": ['de'],
  "qu'": ['que'],
  "c'": ['ce'],
}

export function buildWordStyleMap(words: Word[]): Map<string, TargetWordStyle> {
  return new Map(
    words.map((w) => [
      w.original.toLowerCase(),
      {
        particleTypeId: w.particle_type,
        cue: w.cue,
        auxiliarSentence: w.auxiliar_sentence || '',
      },
    ])
  )
}

export function lookupWordStyle(
  map: Map<string, TargetWordStyle>,
  word: string
): TargetWordStyle | undefined {
  const lower = word.toLowerCase()
  if (map.has(lower)) return map.get(lower)
  for (const base of FRENCH_ELISION_TO_BASE[lower] || []) {
    if (map.has(base)) return map.get(base)
  }
  return undefined
}

export interface BoldPart {
  text: string
  bold: boolean
}

// Splits on the **...** marker convention mixed_sentences.json and
// phrase_structures.json share. The capturing split puts every odd index at
// a marked word, so "**저****는**" comes back as five parts, three of them
// empty — kept rather than filtered so a caller can map index to bold-ness
// without re-deriving it.
export function splitBoldParts(content: string): BoldPart[] {
  return content
    .split(/\*\*(.+?)\*\*/g)
    .map((text, index) => ({ text, bold: index % 2 === 1 }))
}
