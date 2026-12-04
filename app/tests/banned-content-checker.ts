import { BANNED_CONTENT_ALLOWLIST } from "./banned-content-allowlist";

const BANNED_PATTERN = /\b(?:causes|caused\s+by|treats|treat|fixes|leads\s+to|dose|dosage|mg|stop\s+taking|start\s+taking|you\s+should|talk\s+to\s+your\s+doctor\s+before)\b/giu;

export function bannedContentMatches(text: string, file: string): string[] {
  const allowedStatements = BANNED_CONTENT_ALLOWLIST
    .filter((entry) => entry.file === file)
    .flatMap((entry) => {
      const start = text.indexOf(entry.statement);
      const phraseOffset = entry.statement.toLocaleLowerCase().indexOf(entry.phrase.toLocaleLowerCase());
      return start >= 0 && phraseOffset >= 0
        ? [{ start: start + phraseOffset, end: start + phraseOffset + entry.phrase.length, phrase: entry.phrase }]
        : [];
    });
  const matches: string[] = [];
  for (const match of text.matchAll(BANNED_PATTERN)) {
    const phrase = match[0];
    const index = match.index ?? -1;
    const allowed = allowedStatements.some((entry) =>
      index >= entry.start && index + phrase.length <= entry.end
        && phrase.toLocaleLowerCase() === entry.phrase.toLocaleLowerCase(),
    );
    if (allowed) continue;
    matches.push(phrase);
  }
  return matches;
}

export function assertNoBannedContent(text: string, file: string): void {
  const matches = bannedContentMatches(text, file);
  if (matches.length > 0) {
    throw new Error(`${file} contains banned content: ${matches.join(", ")}`);
  }
}
