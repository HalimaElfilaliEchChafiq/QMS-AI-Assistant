/** pnpm --filter @kit/eval eval:report — regenerates reports/eval.md from saved runs. */
import { writeMarkdownReport } from '../report';

process.stdout.write(`Wrote ${writeMarkdownReport()}\n`);
