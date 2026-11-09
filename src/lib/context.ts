/**
 * Edit › Copy … as Context: notes as one document to paste into an AI chat. Each note
 * is wrapped in <document> tags with its path, the layout Claude's documentation
 * recommends for long documents (and that other assistants read well too).
 */

export interface ContextNote {
  /** Shown as the document's source: relative to `base`. */
  source: string
  text: string
}

/** Roughly how many tokens a text is (about four characters each, for English prose). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4)

/**
 * The document: an introduction (what these are and how paths read), then each note.
 * `what` completes "Here are N notes from …", e.g. `the OKF bundle “Acme”`.
 */
export function contextDocument(notes: ContextNote[], what: string, extra = ''): string {
  const n = notes.length === 1 ? '1 note' : `${notes.length} notes`
  const intro = `Here ${notes.length === 1 ? 'is' : 'are'} ${n} from ${what}${extra ? `: ${extra}` : ''}. Each note’s source is its path in the folder; links starting with / lead from the folder’s top.`
  const docs = notes.map(
    (note, i) =>
      `<document index="${i + 1}">\n<source>${note.source}</source>\n<document_content>\n${note.text.replace(/\s+$/, '')}\n</document_content>\n</document>`,
  )
  return `${intro}\n\n<documents>\n${docs.join('\n')}\n</documents>\n`
}
