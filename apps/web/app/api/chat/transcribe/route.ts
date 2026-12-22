/**
 * POST /api/chat/transcribe
 *
 * Transcribes a recorded audio question to text.
 *   - cloud mode: an OpenAI-compatible /audio/transcriptions endpoint
 *     (TRANSCRIPTION_BASE_URL, TRANSCRIPTION_MODEL, TRANSCRIPTION_API_KEY)
 *   - local mode: a local Whisper-compatible server (WHISPER_LOCAL_URL)
 *
 * Upstream response bodies are logged on the server and never returned to the
 * client.
 */
import { NextRequest, NextResponse } from 'next/server';

import { getDeploymentMode } from '@kit/llm/client';
import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const TRANSCRIPTION_TIMEOUT_MS = 60_000;
const DEFAULT_CLOUD_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_CLOUD_MODEL = 'whisper-1';
const DEFAULT_LOCAL_URL = 'http://127.0.0.1:8000/v1/audio/transcriptions';
const DEFAULT_LOCAL_MODEL = 'Systran/faster-whisper-small';

class TranscriptionUnavailableError extends Error {}

export async function POST(request: NextRequest) {
  const logger = await getLogger();
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await request.formData();
    const audio = formData.get('audio');
    if (!(audio instanceof Blob)) {
      return NextResponse.json(
        { error: 'No audio file provided' },
        { status: 400 },
      );
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: 'Audio file too large (max 25 MB)' },
        { status: 413 },
      );
    }

    const mode = await getDeploymentMode();
    const apiKey = process.env.TRANSCRIPTION_API_KEY;
    const target =
      mode === 'cloud' && apiKey
        ? {
            url: `${(process.env.TRANSCRIPTION_BASE_URL || DEFAULT_CLOUD_BASE_URL).replace(/\/+$/, '')}/audio/transcriptions`,
            model: process.env.TRANSCRIPTION_MODEL || DEFAULT_CLOUD_MODEL,
            apiKey,
          }
        : {
            url: process.env.WHISPER_LOCAL_URL || DEFAULT_LOCAL_URL,
            model: process.env.WHISPER_LOCAL_MODEL || DEFAULT_LOCAL_MODEL,
            apiKey: undefined,
          };

    const text = await transcribe(audio, target, logger);
    return NextResponse.json({ text });
  } catch (error) {
    if (error instanceof TranscriptionUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    logger.error({ error }, 'Transcription failed');
    return NextResponse.json(
      { error: 'Transcription failed' },
      { status: 500 },
    );
  }
}

async function transcribe(
  audio: Blob,
  target: { url: string; model: string; apiKey: string | undefined },
  logger: Awaited<ReturnType<typeof getLogger>>,
): Promise<string> {
  const body = new FormData();
  body.append('file', audio, 'recording.webm');
  body.append('model', target.model);
  body.append('response_format', 'json');

  let response: Response;
  try {
    response = await fetch(target.url, {
      method: 'POST',
      headers: target.apiKey
        ? { Authorization: `Bearer ${target.apiKey}` }
        : undefined,
      body,
      signal: AbortSignal.timeout(TRANSCRIPTION_TIMEOUT_MS),
    });
  } catch (error) {
    logger.warn({ error }, 'Transcription service unreachable');
    throw new TranscriptionUnavailableError(
      'Voice transcription is not available. Start a local Whisper server or configure TRANSCRIPTION_API_KEY.',
    );
  }

  if (!response.ok) {
    logger.error(
      { status: response.status, detail: await response.text() },
      'Transcription service error',
    );
    throw new TranscriptionUnavailableError(
      `Transcription service returned HTTP ${response.status}`,
    );
  }

  const data = (await response.json()) as { text?: string };
  if (!data.text)
    throw new TranscriptionUnavailableError(
      'The transcription service returned no text',
    );
  return data.text;
}
