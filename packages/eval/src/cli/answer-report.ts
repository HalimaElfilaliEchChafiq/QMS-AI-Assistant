/** pnpm --filter @kit/eval eval:answers-report: regenerates reports/answers.md. */
import { writeAnswerReport } from '../answer-report';

process.stdout.write(`Wrote ${writeAnswerReport()}\n`);
