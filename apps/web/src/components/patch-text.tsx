/** The first character of each line says what it is; colour only repeats it. */
const lineClass = (line: string) =>
  /^(diff|index|---|\+\+\+|new|deleted|similarity|rename)/.test(line)
    ? 'text-soft'
    : line.startsWith('+')
      ? 'text-good'
      : line.startsWith('-')
        ? 'text-bad'
        : line.startsWith('@@')
          ? 'text-soft'
          : '';

export function PatchText({ patch }: { patch: string }) {
  return (
    <pre
      tabIndex={0}
      role="region"
      aria-label="Patch"
      className="max-h-[40rem] overflow-auto rounded-md border border-line p-3 font-mono text-sm"
    >
      {patch.split('\n').map((line, index) => (
        <span key={index} className={`block min-h-5 ${lineClass(line)}`}>
          {line}
        </span>
      ))}
    </pre>
  );
}
