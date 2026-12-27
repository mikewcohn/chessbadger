// Remove a slug here to restore it to the homepage, catalog, and resume suggestions.
export const hiddenPuzzleCollections: readonly string[] = ['steps-2-workbook']

export const isPuzzleCollectionListed = (slug: string) => !hiddenPuzzleCollections.includes(slug)
