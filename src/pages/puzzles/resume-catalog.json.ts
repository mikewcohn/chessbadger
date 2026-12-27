import { puzzleCards } from '../../lib/puzzleCards'

export function GET() {
  const catalog = puzzleCards.map(({ slug, title, sections }) => ({
    slug,
    title,
    sections: sections.filter(({ workedExamples }) => !workedExamples?.length).map(({ slug, title, puzzles }) => ({
      slug,
      title,
      puzzles: puzzles.map(({ id, title }) => ({ id, title })),
    })),
  }))

  return new Response(JSON.stringify(catalog), { headers: { 'Content-Type': 'application/json' } })
}
