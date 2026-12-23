/**
 * -------------------------------------------------------
 * API Route: Chat — Main Endpoint
 *
 * POST /api/chat
 *
 * Flow:
 *   1. Authenticate user
 *   2. Create or retrieve session
 *   3. Run hybrid search (RLS-filtered by user criticality)
 *   4. Check anti-hallucination guard
 *   5. Calculate confidence score
 *   6. Build prompt (procedural + context + memory)
 *   7. Call LLM (streamed as server-sent events when the body has
 *      `stream: true`; protocol in @kit/llm/chat-stream)
 *   8. Persist message + sources + confidence
 *   9. Extract semantic memory (fire-and-forget)
 *  10. Log to audit_trail
 * -------------------------------------------------------
 */
import { NextRequest, NextResponse } from 'next/server';

import { createHybridSearch } from '@kit/ingestion/hybrid-search';
import { decideAbstention } from '@kit/llm/abstention';
import { getAbstentionModel } from '@kit/llm/abstention-loader';
import {
  CHAT_STREAM_CONTENT_TYPE,
  type ChatStreamEvent,
  encodeChatEvent,
} from '@kit/llm/chat-stream';
import { createLLMProvider } from '@kit/llm/client';
import { confidenceFromDecision } from '@kit/llm/confidence';
import {
  extractAndStoreSemanticFacts,
  getEpisodicMemory,
  getSemanticMemory,
} from '@kit/llm/memory';
import {
  ABSTENTION_MESSAGE,
  buildSystemPrompt,
  contextFor,
} from '@kit/llm/prompts';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

import { recordAudit } from '~/lib/audit-trail';
import { ownsChatSession } from '~/lib/chat-session';

// ---------------------------------------------------------------------------
// POST /api/chat
// ---------------------------------------------------------------------------
/** Session titles keep the whole question up to this length; the list truncates with CSS. */
const SESSION_TITLE_MAX = 120;

export async function POST(request: NextRequest) {
  try {
    // 1. Authenticate
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        {
          error: 'Unauthorized',
          details: authError?.message || 'No user found',
        },
        { status: 401 },
      );
    }

    // 2. Parse request
    const body = await request.json();
    const {
      message,
      sessionId: existingSessionId,
      attachmentContext,
      attachmentName,
      stream = false,
    } = body as {
      message: string;
      sessionId?: string;
      /** Phase 6: extracted text from an uploaded file (ephemeral context) */
      attachmentContext?: string;
      /** Phase 6: name of the attached file */
      attachmentName?: string;
      /** Stream the answer as server-sent events instead of one JSON response. */
      stream?: boolean;
    };

    if (!message || !message.trim()) {
      return NextResponse.json(
        { error: 'Message is required' },
        { status: 400 },
      );
    }

    const adminClient = getSupabaseServerAdminClient();

    // 3. Get or create session
    let sessionId = existingSessionId;
    if (!sessionId) {
      const sessionTitle =
        message.length > SESSION_TITLE_MAX
          ? `${message.slice(0, SESSION_TITLE_MAX - 1)}\u2026`
          : message;
      const { data: newSession, error: sessionError } = await adminClient
        .from('chat_sessions')
        .insert({
          user_id: user.id,
          title: sessionTitle,
        })
        .select('id')
        .single();

      if (sessionError) {
        (await getLogger()).error(
          { error: sessionError },
          'Creating the chat session failed',
        );
        return NextResponse.json(
          { error: 'The conversation could not be created. Try again.' },
          { status: 500 },
        );
      }
      sessionId = newSession.id;
    } else {
      // The service-role client below bypasses RLS: confirm ownership first.
      if (!(await ownsChatSession(supabase, user.id, sessionId))) {
        return NextResponse.json(
          { error: 'Session not found' },
          { status: 404 },
        );
      }
      await adminClient
        .from('chat_sessions')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', sessionId)
        .eq('user_id', user.id);
    }

    // 4. Persist user message
    await adminClient.from('chat_messages').insert({
      session_id: sessionId,
      role: 'user',
      content: message,
    });

    // 5. Hybrid search (RLS-filtered via user's Supabase client)
    const search = createHybridSearch(supabase);
    // Fetch a larger pool of candidates to ensure variety
    const searchResultsRaw = await search.search(message, undefined, {
      limit: 30,
      similarityThreshold: 0.15,
    });

    // Diversify sources: cap passages per document and in total
    const searchResults = contextFor(message, searchResultsRaw);

    // 6-7. Calibrated abstention (reports/abstention.md): features come from
    // the raw ranking, as at fit time, not from the diversified list.
    const abstention = decideAbstention(
      getAbstentionModel(process.env, search.lastEmbeddingModelId),
      searchResultsRaw,
      search.lastReranked,
      search.lastEmbeddingModelId,
    );
    if (abstention.fallback) {
      // The calibrated guard did not apply: answers rely on the uncalibrated similarity rule.
      (await getLogger()).warn(
        {
          fallback: abstention.fallback,
          embeddingModelId: search.lastEmbeddingModelId,
        },
        'Abstention used the uncalibrated similarity rule',
      );
    }
    const guardPassed = abstention.answer;
    const confidenceResult = {
      level: confidenceFromDecision(abstention),
      score: abstention.probability,
    };

    // 8. Gather memory (best effort: failures are logged, the answer goes on without it)
    const logger = await getLogger();
    const memoryWarn = (msg: string, err: unknown) =>
      logger.warn({ err, sessionId }, msg);
    const [episodicMemory, semanticFacts] = await Promise.all([
      getEpisodicMemory(adminClient, sessionId, undefined, memoryWarn),
      getSemanticMemory(adminClient, user.id, undefined, memoryWarn),
    ]);

    // 9. Build system prompt
    const { systemPrompt, sources } = buildSystemPrompt({
      userQuery: message,
      searchResults,
      episodicMemory,
      semanticFacts,
      passedGuard: guardPassed,
    });

    // 9a. Review dates of the cited documents, read under the user's own access,
    // so the answer can show a source that is overdue for review.
    const sourceIds = [...new Set(sources.map((s) => s.documentId))];
    if (sourceIds.length > 0) {
      const { data: reviews, error: reviewError } = await supabase
        .from('documents')
        .select('id, review_due')
        .in('id', sourceIds);
      if (reviewError)
        logger.warn(
          { err: reviewError },
          'Review dates of sources unavailable',
        );
      const due = new Map(
        (reviews ?? []).map((r) => [
          r.id as string,
          r.review_due as string | null,
        ]),
      );
      for (const source of sources)
        source.reviewDue = due.get(source.documentId) ?? null;
    }

    // 9b. [Phase 6] Inject attachment context if present
    let finalSystemPrompt = systemPrompt;
    if (attachmentContext && attachmentContext.trim()) {
      const attachLabel = attachmentName
        ? `Attached file: ${attachmentName}`
        : 'Attached file';
      finalSystemPrompt += `\n\n## ${attachLabel} (Temporary Context — NOT from the permanent document base)\nThe user has attached a file for contextual analysis. Use the following extracted content to help answer their question, but clearly distinguish it from the permanent QMS document sources:\n\n${attachmentContext.slice(0, 8000)}`;
    }

    // 10. Call LLM (skipped when calibrated abstention refused: the fixed
    // abstention message is the answer, so nothing can be hallucinated)
    const llm = await createLLMProvider();
    const llmMessages = [
      { role: 'system' as const, content: finalSystemPrompt },
      { role: 'user' as const, content: message },
    ];

    // 11-13. Persist the answer, audit, extract memory (shared by both response modes)
    const finish = async (content: string) => {
      const { data: assistantMsg } = await adminClient
        .from('chat_messages')
        .insert({
          session_id: sessionId,
          role: 'assistant',
          content,
          sources: JSON.stringify(sources),
          confidence_level: confidenceResult.level,
        })
        .select('id, created_at')
        .single();

      void recordAudit({
        userId: user.id,
        action: 'chat_query',
        summary: message.slice(0, 500),
      });

      void extractAndStoreSemanticFacts(
        adminClient,
        user.id,
        message,
        content,
        memoryWarn,
      );
      return assistantMsg;
    };

    if (stream) {
      const resolvedSessionId = sessionId as string;
      const encoder = new TextEncoder();
      // Set when the client goes away; writing to a cancelled stream would throw.
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
        async start(controller) {
          const send = (e: ChatStreamEvent) => {
            if (!cancelled)
              controller.enqueue(encoder.encode(encodeChatEvent(e)));
          };
          send({
            event: 'meta',
            data: {
              sessionId: resolvedSessionId,
              sources,
              confidenceLevel: confidenceResult.level,
              confidenceScore: confidenceResult.score,
              abstentionMethod: abstention.method,
            },
          });
          try {
            let content = '';
            if (!guardPassed) {
              content = ABSTENTION_MESSAGE;
              send({ event: 'delta', data: { text: content } });
            } else {
              for await (const e of llm.chatStream(llmMessages, {
                signal: request.signal,
              })) {
                if (e.type === 'delta') {
                  content += e.text;
                  send({ event: 'delta', data: { text: e.text } });
                } else {
                  content = e.response.content;
                }
              }
            }
            const stored = await finish(content);
            send({
              event: 'done',
              data: {
                id: stored?.id ?? null,
                createdAt: stored?.created_at ?? null,
              },
            });
          } catch (err) {
            if (!request.signal.aborted && !cancelled) {
              (await getLogger()).error(
                { err },
                'Streaming the chat answer failed',
              );
              send({
                event: 'error',
                data: {
                  message: 'The answer could not be completed. Try again.',
                },
              });
            }
          } finally {
            if (!cancelled) controller.close();
          }
        },
      });
      return new Response(body, {
        headers: {
          'Content-Type': CHAT_STREAM_CONTENT_TYPE,
          'Cache-Control': 'no-cache, no-transform',
        },
      });
    }

    const answer = guardPassed
      ? (await llm.chat(llmMessages)).content
      : ABSTENTION_MESSAGE;
    const assistantMsg = await finish(answer);

    // 14. Return response
    return NextResponse.json({
      sessionId,
      message: {
        id: assistantMsg?.id,
        role: 'assistant',
        content: answer,
        sources,
        confidenceLevel: confidenceResult.level,
        confidenceScore: confidenceResult.score,
        abstentionMethod: abstention.method,
        createdAt: assistantMsg?.created_at,
      },
    });
  } catch (err) {
    (await getLogger()).error({ err }, 'Answering the chat message failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
