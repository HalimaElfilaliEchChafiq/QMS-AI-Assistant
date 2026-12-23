/** A retrieved passage the answer may cite, as sent by /api/chat (SourceForMessage in @kit/llm/prompts). */
export interface Source {
  /** Citation label used in the answer, `S1` for the first passage; absent on messages stored before labels existed. */
  label?: string;
  documentId: string;
  documentTitle: string;
  criticality: string;
  excerpt: string;
  similarity: number;
  chunkIndex: number;
  docType: string | null;
  version: string | null;
  clause?: string | null;
  clauseTitle?: string | null;
  /** Next periodic review date (YYYY-MM-DD); absent on messages stored before it was sent. */
  reviewDue?: string | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: Source[];
  confidenceLevel: string | null;
  createdAt: string;
  /** Names of the files attached to a user message, for display. */
  attachmentName?: string;
  /**
   * The id the message had while it streamed. The stored id replaces `id`
   * when the answer ends; rendering keys on this one so the bubble is not
   * remounted and keeps its citation numbers.
   */
  streamKey?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}
