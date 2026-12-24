// Prints the text pdf-parse extracts from one PDF: the application's extractor (packages/ingestion/src/text-extractor.ts).
// Run from packages/ingestion so that its pdf-parse dependency resolves.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(join(process.cwd(), 'package.json'));
// The package entry runs a debug self-test when loaded directly; the library file does not.
const pdfParse = require('pdf-parse/lib/pdf-parse.js');
const result = await pdfParse(readFileSync(process.argv[2]));
process.stdout.write(result.text);
