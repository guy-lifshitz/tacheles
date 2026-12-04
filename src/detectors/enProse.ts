import type { Finding, Severity } from "../types.js";

/**
 * English prose-rhythm detectors for the model's default compression habits:
 *
 *   en-semicolon-antithesis   "Your backups still run; they have to be tested."
 *   en-semicolon-density      semicolons per 1,000 prose words
 *   en-telegraphic-fragment   "Keyed on the user ID; never on the IP header."
 *   en-closing-nugget-single  a short generic "X does Y" line closing a longer paragraph
 *
 * All four read prose only. Headings, list items, table rows, blockquote markers and
 * label-less fragments without terminal punctuation are skipped, and code is already
 * masked by check(). Everything is regex + counting; no model.
 */

// ── prose segmentation ───────────────────────────────────────────────────────

export interface ProseSentence {
  text: string;
  /** 1-based line of the sentence start in the input text */
  line: number;
  /** index of the paragraph this sentence belongs to */
  para: number;
  /** true when this is the last sentence of its paragraph */
  last: boolean;
  /** word count of the whole paragraph */
  paraWords: number;
  /** number of sentences in the paragraph */
  paraSentences: number;
}

const NON_PROSE_LINE = /^\s*(?:#{1,6}\s|[-*+•]\s|\d{1,3}[.)]\s|\||>\s*[-*+]\s|```|~~~)/;

function words(s: string): string[] {
  return s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
}

/**
 * Split text into prose paragraphs and sentences, keeping line numbers.
 * A paragraph is a run of non-blank lines; list/heading/table lines are dropped,
 * and a paragraph that does not end in sentence punctuation (a heading or caption
 * written without a '#') is dropped as well.
 */
export function proseSentences(text: string): ProseSentence[] {
  const lines = text.split("\n");
  const out: ProseSentence[] = [];
  let para = 0;
  let buf: Array<{ line: number; text: string }> = [];

  const flush = () => {
    if (buf.length === 0) return;
    const joined = buf.map((b) => b.text).join(" ").replace(/\s+/g, " ").trim();
    const startLine = buf[0]!.line;
    const lineStarts: Array<{ offset: number; line: number }> = [];
    let off = 0;
    for (const b of buf) {
      lineStarts.push({ offset: off, line: b.line });
      off += b.text.length + 1;
    }
    buf = [];
    if (!/[.!?;:)"'’”]$/.test(joined)) return; // heading / caption / label
    const pieces = joined.match(/[^.!?]+(?:[.!?]+["'’”)\]]*|$)/g) ?? [];
    const sents = pieces.map((s) => s.trim()).filter((s) => words(s).length > 0);
    // re-merge splits caused by abbreviations / decimals ("e.g.", "v1.2", "U.S.")
    const merged: string[] = [];
    for (const s of sents) {
      const prev = merged.at(-1);
      if (prev !== undefined && (/\b(?:e\.g|i\.e|etc|vs|Mr|Ms|Dr|U\.S|approx|cf)\.$/i.test(prev) || /^[a-z0-9]/.test(s))) {
        merged[merged.length - 1] = `${prev} ${s}`;
      } else {
        merged.push(s);
      }
    }
    const paraWords = words(joined).length;
    let cursor = 0;
    merged.forEach((s, i) => {
      const at = joined.indexOf(s.slice(0, 20), cursor);
      const pos = at >= 0 ? at : cursor;
      cursor = pos + 1;
      let line = startLine;
      for (const ls of lineStarts) if (ls.offset <= pos) line = ls.line;
      out.push({ text: s, line, para, last: i === merged.length - 1, paraWords, paraSentences: merged.length });
    });
    para++;
  };

  lines.forEach((raw, i) => {
    if (raw.trim() === "") {
      flush();
      return;
    }
    if (NON_PROSE_LINE.test(raw)) {
      flush();
      return;
    }
    buf.push({ line: i + 1, text: raw.replace(/^\s*>\s?/, "") });
  });
  flush();
  return out;
}

function proseWordCount(text: string): number {
  // count prose words only, so a long table or list doesn't dilute a density
  let n = 0;
  for (const s of proseSentences(text)) n += words(s.text).length;
  return n;
}

// ── finite-verb heuristic ────────────────────────────────────────────────────

const AUX =
  "is|are|was|were|am|has|have|had|do|does|did|can|could|will|would|shall|should|may|might|must|" +
  "isn't|aren't|wasn't|weren't|doesn't|don't|didn't|won't|can't|cannot|hasn't|haven't|hadn't|" +
  "wouldn't|shouldn't|couldn't|mustn't";
const AUX_RE = new RegExp(`\\b(?:${AUX})\\b|\\b\\w+['’](?:s|re|ll|ve|d|m)\\b`, "i");
const PRONOUN_SUBJ_RE = /\b(?:I|we|you|they|he|she|it|these|those|there)\s+[a-z]/;
const DET = "the|a|an|this|that|these|those|our|your|their|its|his|her|my|each|every|no|some|most|all|any|one";
// determiner + up to 2 modifiers + noun + verb-ish word ("the tool scans", "a backup runs")
const DET_VERB_RE = new RegExp(`\\b(?:${DET})\\s+(?:[\\w-]+\\s+){0,2}?[\\w-]+\\s+[a-z]{2,}(?:s|ed)\\b`, "i");
// plural/proper subject + verb ("Scanners send", "humans work", "Kafka handles")
const BARE_SUBJ_VERB_RE = /(?:^|[,;:]\s*)[A-Za-z][a-z]+s?\s+(?:also\s+|still\s+|only\s+|never\s+|always\s+|often\s+)?[a-z]{2,}\b/;

export function hasFiniteVerb(clause: string): boolean {
  return AUX_RE.test(clause) || PRONOUN_SUBJ_RE.test(clause) || DET_VERB_RE.test(clause);
}

// ── en-semicolon-antithesis ──────────────────────────────────────────────────

const CLAUSE_START_RE = new RegExp(
  `^(?:(?:${DET}|I|we|you|they|he|she|it|there|nothing|everyone|everything|nobody|none|both|neither|either)\\b|[A-Za-z][a-z]{2,}s\\b|[A-Z][a-z]+\\b)`,
  "i"
);
const CONTRAST_RE = /\b(?:not|no|never|only|still|instead|without|n't|nothing|none|rather|just)\b|n['’]t\b/i;

function headWords(clause: string): number {
  // count the clause up to the first comma: "the lever is the success rate, and ..." → 6
  const head = clause.split(/,\s/)[0] ?? clause;
  return words(head).length;
}

export function semicolonAntithesis(
  text: string,
  params?: Record<string, unknown>,
  ruleId?: string,
  severity?: Severity
): Finding[] {
  const minWords = typeof params?.minClauseWords === "number" ? params.minClauseWords : 3;
  const maxWords = typeof params?.maxClauseWords === "number" ? params.maxClauseWords : 12;
  const findings: Finding[] = [];

  for (const s of proseSentences(text)) {
    const semis = s.text.split(";");
    if (semis.length !== 2) continue; // 0 = no semicolon; 3+ = a list
    const [leftRaw, rightRaw] = semis as [string, string];
    const left = leftRaw.replace(/\([^)]*\)/g, "").trim();
    const right = rightRaw.replace(/\([^)]*\)/g, "").replace(/[.!?]+["'’”)]*$/, "").trim();
    if (left.includes(":")) continue; // "Ports: 80; 443" — a colon-led list
    if (/^\d|^[\d\s,.%$]+$/.test(right) || /\d\s*$/.test(left) && /^\d/.test(right)) continue;
    const lw = words(left).length;
    const rh = headWords(right);
    if (lw < minWords || lw > maxWords || rh < minWords || rh > maxWords) continue;
    // both sides must be independent clauses: subject-like start + finite verb
    if (!CLAUSE_START_RE.test(right) || /^(?:and|but|or|so|then|which|who|where|e\.g|i\.e)\b/i.test(right)) continue;
    const leftClause = hasFiniteVerb(left) || BARE_SUBJ_VERB_RE.test(left);
    const rightClause = hasFiniteVerb(right) || BARE_SUBJ_VERB_RE.test(right);
    if (!leftClause || !rightClause) continue;
    // parallel (comparable length) or contrastive (negation/limiter on one side)
    const ratio = Math.max(lw, rh) / Math.max(1, Math.min(lw, rh));
    if (ratio > 2.5 && !CONTRAST_RE.test(left + " " + right)) continue;
    findings.push({
      ruleId: ruleId ?? "en-semicolon-antithesis",
      severity: severity ?? "HIGH",
      line: s.line,
      match: s.text.slice(0, 80),
      message: `Semicolon antithesis "clause; clause": "${s.text.slice(0, 80)}". Pick one clause, or join with a real connective.`,
    });
  }
  return findings;
}

// ── en-semicolon-density ─────────────────────────────────────────────────────

export function semicolonDensity(
  text: string,
  params?: Record<string, unknown>,
  ruleId?: string,
  severity?: Severity
): Finding[] {
  const perThousand = typeof params?.perThousand === "number" ? params.perThousand : 4;
  const minWords = typeof params?.minWords === "number" ? params.minWords : 300;
  const sents = proseSentences(text);
  let count = 0;
  let total = 0;
  for (const s of sents) {
    total += words(s.text).length;
    // a sentence with 3+ semicolons is a list; count only clause-joining semicolons
    const n = (s.text.match(/;/g) || []).length;
    if (n > 0 && n < 3) count += n;
  }
  if (total < minWords) return [];
  const density = (count / total) * 1000;
  if (density <= perThousand) return [];
  return [
    {
      ruleId: ruleId ?? "en-semicolon-density",
      severity: severity ?? "MEDIUM",
      line: undefined,
      match: `${count} semicolons / ${total} prose words`,
      message: `Semicolon density ${density.toFixed(1)}/1000 prose words exceeds ${perThousand}/1000 (human baseline is under 1)`,
    },
  ];
}

// ── en-telegraphic-fragment ──────────────────────────────────────────────────

const IRREGULAR_PARTICIPLES =
  "built|kept|held|made|set|run|done|written|known|given|taken|seen|shown|bound|found|sent|left|put|cut|" +
  "paid|told|sold|led|meant|read|spent|split|spread|shut|hidden|driven|chosen|broken|frozen|stolen|" +
  "worn|torn|drawn|grown|thrown|blown|flown|sworn|born|borne|caught|taught|bought|brought|thought|fought|" +
  "won|lost|hit|hung|stuck|struck|spun|dug|fed|fled|laid|lit|slid|sought|wound|ground|sunk|shrunk";
const ED_STOP = new Set([
  "need", "needed", "feed", "seed", "speed", "bed", "red", "shed", "indeed", "hundred", "embed", "proceed",
  "exceed", "succeed", "breed", "greed", "weed", "deed", "reed", "creed", "naked", "wicked", "sacred",
  "rugged", "ragged", "kindred", "hatred", "wed", "fred", "ted", "ned", "led",
]);
const PREP =
  "on|in|at|for|with|from|by|to|into|onto|through|via|under|over|after|before|against|around|behind|per|as|off|out|up|across|inside|outside|within";
// participle + optional adverb + preposition: "Keyed on", "Scoped only to", "Built for"
const PARTICIPLE_START_RE = new RegExp(
  `^([A-Z][a-z]{2,}ed|${IRREGULAR_PARTICIPLES.replace(/\b(\w)/g, (m) => `[${m.toUpperCase()}${m}]`)})` +
    `\\s+(?:(?:only|solely|directly|mostly|always|never|once|entirely|strictly|primarily)\\s+)?(?:${PREP})\\b`
);
const NEVER_ALWAYS_RE =
  /(?:^|;\s*)(?:never|always|not)\s+(?:on|in|at|for|with|from|by|to|through|via|under|over|after|before|against|inside|outside|behind|per|as)\b/i;

const MAIN_CLAUSE_AFTER_COMMA_RE = new RegExp(
  `,\\s+(?:(?:${DET})\\s+|[A-Z][\\w-]*\\s+|[a-z]+s\\s+)(?:[\\w-]+\\s+){0,3}?[a-z]{2,}(?:s|ed)\\b`
);

export function telegraphicFragment(
  text: string,
  _params?: Record<string, unknown>,
  ruleId?: string,
  severity?: Severity
): Finding[] {
  const findings: Finding[] = [];
  for (const s of proseSentences(text)) {
    const t = s.text.replace(/^["'“‘(]+/, "");
    if (/[?]$/.test(t)) continue;
    const wc = words(t).length;
    if (wc < 3) continue;
    let kind: string | null = null;
    const pm = PARTICIPLE_START_RE.exec(t);
    if (pm) {
      const first = (pm[1] ?? "").toLowerCase();
      if (!ED_STOP.has(first)) kind = "participle-led";
    }
    if (!kind && /^(?:never|always)\b/i.test(t) && NEVER_ALWAYS_RE.test(t)) kind = "Never/Always-led";
    if (!kind) continue;
    // a main clause anywhere ("Built in 2019, the tool scans repos.") means it is a sentence
    // (stricter than hasFiniteVerb: "the two bastion hosts" is a plural noun, not a verb, so
    // determiner evidence only counts after a comma, where a main clause would start)
    if (AUX_RE.test(t) || PRONOUN_SUBJ_RE.test(t)) continue;
    if (MAIN_CLAUSE_AFTER_COMMA_RE.test(t)) continue;
    findings.push({
      ruleId: ruleId ?? "en-telegraphic-fragment",
      severity: severity ?? "MEDIUM",
      line: s.line,
      match: t.slice(0, 80),
      message: `Telegraphic ${kind} fragment with no finite verb: "${t.slice(0, 80)}". Give it a subject and a verb.`,
    });
  }
  return findings;
}

// ── en-closing-nugget-single ─────────────────────────────────────────────────

const NUGGET_SKIP_START_RE =
  /^(?:and|but|or|so|yet|because|although|however|therefore|thus|hence|since|while|when|if|as|i|my|me|we|our|here|see|thanks|update|note|edit|ps)\b/i;
// "X does/is Y": a subject then a verb (aux/copula, or a verb-s within the first four words)
const NUGGET_VERB_RE = new RegExp(`^(?:[\\w'’-]+\\s+){0,4}?(?:${AUX}|[a-z]{2,}s)\\b`, "i");

export function closingNuggetSingle(
  text: string,
  params?: Record<string, unknown>,
  ruleId?: string,
  severity?: Severity
): Finding[] {
  const maxWords = typeof params?.maxWords === "number" ? params.maxWords : 8;
  const minParaWords = typeof params?.minParaWords === "number" ? params.minParaWords : 30;
  const findings: Finding[] = [];
  for (const s of proseSentences(text)) {
    if (!s.last || s.paraSentences < 2) continue;
    const t = s.text.trim();
    const wc = words(t).length;
    if (wc < 3 || wc > maxWords) continue;
    if (s.paraWords - wc < Math.max(minParaWords, wc * 3)) continue; // needs a longer paragraph before it
    if (!/\.$/.test(t)) continue; // declaratives only: no questions, exclamations, colons
    if (/\d/.test(t)) continue; // a number is a fact, not a nugget
    if (/["“”():]|https?:/.test(t)) continue;
    if (NUGGET_SKIP_START_RE.test(t)) continue;
    if (!NUGGET_VERB_RE.test(t)) continue;
    findings.push({
      ruleId: ruleId ?? "en-closing-nugget-single",
      severity: severity ?? "LOW",
      line: s.line,
      match: t.slice(0, 80),
      message: `Short generic closer after a long paragraph: "${t.slice(0, 80)}". End on the concrete detail instead.`,
    });
  }
  return findings;
}

export { proseWordCount };
