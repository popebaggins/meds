// Keep this list deliberately small. Every exception is scoped to a single
// file and one exact informational sentence; broad phrase-only exceptions are
// not permitted.
export const BANNED_CONTENT_ALLOWLIST: Array<{
  file: string;
  phrase: string;
  statement: string;
}> = [
  // PRD #7 permits this wording only as a plain informational statement on the full disclaimer.
  {
    file: "disclaimer.html",
    phrase: "talk to your doctor before",
    statement: "The phrase “talk to your doctor before” is permitted only as an informational note on this disclaimer page.",
  },
];
