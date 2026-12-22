import { getLogger } from '@kit/shared/logger';
import { getSupabaseServerAdminClient } from '@kit/supabase/server-admin-client';

/**
 * Records an action in the audit trail. Written by the server after the action
 * succeeded; a failure to record is logged and does not undo the action.
 */
export async function recordAudit(entry: {
  userId: string;
  action: string;
  summary: string;
  documentId?: string | null;
}): Promise<void> {
  const { error } = await getSupabaseServerAdminClient()
    .from('audit_trail')
    .insert({
      user_id: entry.userId,
      action: entry.action,
      query: entry.summary.slice(0, 500),
      document_id: entry.documentId ?? null,
    });
  if (error)
    (await getLogger()).error(
      { error, action: entry.action },
      'Could not record the audit trail entry',
    );
}
