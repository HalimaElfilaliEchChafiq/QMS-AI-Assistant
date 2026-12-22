'use client';

/** Questions the demo corpus answers, taken from the evaluation gold set (packages/eval/gold/questions.json). */
const SUGGESTIONS = [
  'How many appraisers, parts and trials do we use for a gauge R&R study?',
  'What do we do when a gauge turns out to be out of tolerance?',
  'If bad parts may already have been shipped, how fast must the customer be told?',
  'How often must each process be audited internally?',
];

export function ChatEmptyState({
  onSuggestionClick,
}: {
  onSuggestionClick: (text: string) => void;
}) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 pt-6">
      <div>
        <h2 className="text-base font-semibold">Ask the QMS</h2>
        <p className="text-muted-foreground mt-1 max-w-2xl text-sm">
          Answers come only from the documents you are cleared to read. Each
          statement cites its passage; hover a citation to read it. When the
          documents do not answer, the assistant says so.
        </p>
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium">
          Try one of these
        </p>
        <ul className="divide-y rounded-md border">
          {SUGGESTIONS.map((q) => (
            <li key={q}>
              <button
                type="button"
                onClick={() => onSuggestionClick(q)}
                className="hover:bg-surface-sunken focus-visible:bg-surface-sunken w-full px-3 py-2.5 text-left text-sm focus-visible:outline-none"
              >
                {q}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
