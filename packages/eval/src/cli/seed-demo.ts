/**
 * pnpm --filter @kit/eval seed:demo [--remove]
 *
 * Seeds a LOCAL database with the demo of the fictional supplier Atlas
 * Components: the demo corpus (stored in the documents bucket and ingested
 * through the production pipeline with the active embedding model) and one
 * user per role and clearance, and the Quality cockpit records (actions, 8D
 * reports, an audit programme, review dates, two weeks of audit trail;
 * demo-workspace.ts). Re-running replaces the previous demo data;
 * --remove deletes it. Evaluations never need that: they run on their own
 * stack (`pnpm eval:db start`), and this command refuses that stack and any
 * database that is not on this machine.
 *
 * The demo password is for local use only; override it with DEMO_PASSWORD.
 */
import { parseArgs } from 'node:util';

import { loadCorpus } from '../corpus';
import {
  DEFAULT_DEMO_PASSWORD,
  DEMO_EMAIL_DOMAIN,
  DEMO_USERS,
  assertLocal,
  removeDemo,
  seedDocuments,
  seedUsers,
} from '../demo-seed';
import { seedAuditTrail, seedWorkspace } from '../demo-workspace';
import { findAppConnection, serviceClient } from '../supabase';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { remove: { type: 'boolean', default: false } },
  });
  const log = (m: string) => process.stdout.write(`${m}\n`);
  const conn = findAppConnection();
  assertLocal(conn);
  const admin = serviceClient(conn);

  await removeDemo(admin, log);
  if (values.remove) return;

  const password = process.env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD;
  const userIds = await seedUsers(admin, password, log);
  await seedDocuments(admin, loadCorpus(), log);
  const manager = userIds.get(DEMO_USERS[0]!.email);
  if (!manager)
    throw new Error('The quality manager demo user was not created.');
  const base = new Date();
  await seedWorkspace(admin, manager, base, log);
  await seedAuditTrail(admin, userIds, DEMO_EMAIL_DOMAIN, base, log);
  log(
    `Done. Sign in at ${process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100'} with any user above and the demo password${process.env.DEMO_PASSWORD ? ' from DEMO_PASSWORD' : ` "${DEFAULT_DEMO_PASSWORD}"`} (local only).`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
