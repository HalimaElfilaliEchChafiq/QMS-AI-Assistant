/**
 * The refusal sentence and its test, with no dependencies, so the browser
 * bundle can recognise a refusal without loading the prompt builder.
 */

/**
 * The answer shown when the documents do not support one. The route sends it
 * without calling the model when calibrated abstention refuses; the model is
 * told to reply with exactly this text when the passages do not answer.
 */
export const ABSTENTION_MESSAGE =
  'Not found in your QMS documents. Rephrase the question, or ask an administrator if a document you expect should be visible to you.';

/** True when the answer is the abstention message (whitespace and a trailing period aside). */
export function isAbstention(answer: string): boolean {
  const norm = (t: string) =>
    t.trim().replace(/\s+/g, ' ').replace(/\.$/, '').toLowerCase();
  return norm(answer) === norm(ABSTENTION_MESSAGE);
}
