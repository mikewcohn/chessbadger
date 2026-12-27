import { puzzleCollections } from './puzzleCollections'
import { isPuzzleCollectionListed } from './puzzleCollectionVisibility'

const cardDetails: Record<string, { title?: string; author?: string; subtitle?: string; description?: string | null }> = {
  'steps-2-workbook': {
    title: 'Chess Steps 2',
    author: 'Rob Brunia and Cor van Wijgerden',
    subtitle: 'Earlier edition',
  },
  'polgar-5334': {
    author: 'László Polgár',
    description: 'Mating problems, combinations, miniature games, and endgames.',
  },
  'chess-steps-2-mix': { author: 'Cor van Wijgerden' },
  'chess-steps-2': {
    title: 'Chess Steps 2',
    author: 'Cor van Wijgerden',
    subtitle: '10th edition',
  },
  'mastering-defensive-technique': {
    title: 'Mastering Defensive Technique',
    author: 'Susan Polgar',
    subtitle: 'Learn Chess the Right Way Book 3',
    description: 'Practice escaping threats, defending pieces, and counterattacking.',
  },
  'must-know-checkmates': {
    author: 'Susan Polgar',
    subtitle: 'Learn Chess the Right Way Book 1',
    description: null,
  },
}

const titleOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export const puzzleCards = puzzleCollections.filter(({ slug }) => isPuzzleCollectionListed(slug)).map((collection) => ({
  ...collection,
  ...cardDetails[collection.slug],
})).sort((first, second) =>
  titleOrder.compare(first.title, second.title)
  || titleOrder.compare(first.subtitle ?? '', second.subtitle ?? ''),
)
