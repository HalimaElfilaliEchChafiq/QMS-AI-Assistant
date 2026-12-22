/**
 * -------------------------------------------------------
 * API Route: Chat Sessions — List & Create
 * GET /api/chat/sessions, POST /api/chat/sessions
 * -------------------------------------------------------
 */
import { NextRequest, NextResponse } from 'next/server';

import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerClient } from '@kit/supabase/server-client';

// GET — List user's chat sessions
export async function GET() {
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await supabase
      .from('chat_sessions')
      .select('id, title, created_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      throw error; // Logged by the catch below; the client gets a fixed message.
    }

    return NextResponse.json({ sessions: data });
  } catch (err) {
    (await getLogger()).error({ err }, 'Listing chat sessions failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}

// POST — Create new session
export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const title = (body as { title?: string }).title || 'New Conversation';

    const { data, error } = await supabase
      .from('chat_sessions')
      .insert({ user_id: user.id, title })
      .select('id, title, created_at')
      .single();

    if (error) {
      throw error; // Logged by the catch below; the client gets a fixed message.
    }

    return NextResponse.json({ session: data }, { status: 201 });
  } catch (err) {
    (await getLogger()).error({ err }, 'Creating a chat session failed');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}
