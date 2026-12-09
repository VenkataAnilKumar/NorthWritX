import type { Db } from "../../../lib/supabase";
import { UserFacingError } from "../../../lib/userFacingError";
import { readStoredDocumentText, storedDocumentTextCurrent } from "../../documents/documents.service";
import type { DocIndex, DocStore } from "./types";

const MAX_SOURCES = 6;
const MAX_SOURCE_CHARS = 24_000;

export async function loadSelectedSources({
  db, userId, userEmail, documentIds, docIndex, docStore, signal,
}: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  documentIds: string[];
  docIndex: DocIndex;
  docStore: DocStore;
  signal?: AbortSignal;
}) {
  const ids = [...new Set(documentIds)];
  if (ids.length < 2) return [];
  if (ids.length > MAX_SOURCES) {
    throw new UserFacingError("Select up to six documents for a complete comparison.");
  }

  const unavailable = () => new UserFacingError(
    "The comparison is incomplete because a selected document could not be read in full. Check that all selected files are available and have finished text processing, then try again.",
  );
  const byId = new Map(Object.entries(docIndex).map(([label, doc]) => [doc.document_id, { label, doc }]));
  const sources = [];
  let totalChars = 0;
  for (const documentId of ids) {
    signal?.throwIfAborted();
    const entry = byId.get(documentId);
    const versionId = entry?.doc.version_id;
    if (!entry || !versionId || !docStore.has(entry.label)) throw unavailable();

    const actor = { userId, userEmail, documentId, versionId };
    const stored = await readStoredDocumentText(db, actor);
    if (stored?.status !== "ready" || !stored.text?.trim() || stored.textless_page_count) {
      throw unavailable();
    }
    totalChars += stored.text.length;
    if (totalChars > MAX_SOURCE_CHARS) {
      throw new UserFacingError("The selected documents are too long for a complete comparison in one turn. Select fewer or shorter documents.");
    }
    sources.push({ ...entry, actor, revision: stored.revision, text: stored.text });
  }

  // Check earlier reads again before the whole selected set leaves the API.
  for (const source of sources) {
    signal?.throwIfAborted();
    const current = await storedDocumentTextCurrent(db, { ...source.actor, revision: source.revision });
    if (!current) throw unavailable();
  }
  signal?.throwIfAborted();
  return sources;
}

type SelectedSource = Awaited<ReturnType<typeof loadSelectedSources>>[number];

export function asksForExactAnswerPassages(question: string): boolean {
  return /^(?:what|when|which|who|where|how) [^?\n;]{1,700}\?\s+cite (?:the )?exact (?:passage|text|clause) for each (?:answer|claim|finding)\.?$/i.test(question.trim());
}

export function selectedSourceTerm(question: string): string | undefined {
  const term = question.match(
    /^Do the selected (?:documents|files|agreement and amendment) (?:specify|state|include) (?:an? |the )?([\p{L}][\p{L}\p{N} -]{2,79})\?(?:\s+Cite the exact passage\.)?$/iu,
  )?.[1].trim();
  return term && !/\b(?:and|or|but|with|without|except|then)\b/i.test(term) ? term : undefined;
}

function normalizedWords(value: string): string {
  return value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
}

export function mentionsSelectedSourceTerm(quote: string, term: string): boolean {
  return ` ${normalizedWords(quote)} `.includes(` ${normalizedWords(term)} `);
}

export function isStandaloneTermReference(quote: string, term: string): boolean {
  const text = normalizedWords(quote);
  const phrase = normalizedWords(term);
  const subject = text.startsWith("the ") ? text.slice(4) : text;
  const referral = `${phrase} is defined in the `;
  if (subject.startsWith(referral) && /^(?:(?:executed|signed) )?amendment$/.test(subject.slice(referral.length))) {
    return true;
  }
  if (!/^(?:(?:section|article|clause|paragraph) (?:\d+ )+)?(?:see|refer to) /.test(text)) return false;
  return ["", "the ", "a ", "an "].some(article => text.endsWith(` for ${article}${phrase}`));
}

export function hasConflictingTermAmounts(quotes: string[], term: string): boolean {
  const amountsByClause = new Map<string, string>();
  for (const quote of quotes) {
    const clause = quote.toLowerCase().replace(/\s+/g, " ").trim();
    const match = /^(.*?)\s+is\s+(cad|usd)\s+((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?=[.!?; ]|$)(?![.,]\d)(.*)$/.exec(clause);
    if (!match) continue;
    const [, subject, currency, amount, condition] = match;
    if (normalizedWords(subject).replace(/^the /, "") !== normalizedWords(term)) continue;
    const [whole, decimal = ""] = amount.replaceAll(",", "").split(".");
    const normalizedAmount = `${whole.replace(/^0+(?=\d)/, "")}.${decimal.padEnd(2, "0")}`;
    const key = JSON.stringify([currency, condition.replace(/[.!?]$/, "").trim()]);
    const existing = amountsByClause.get(key);
    if (existing !== undefined && existing !== normalizedAmount) return true;
    amountsByClause.set(key, normalizedAmount);
  }
  return false;
}

export function selectedTermExcerpts(text: string, term: string): { excerpts: string; matchingLines: string[] } {
  if (!mentionsSelectedSourceTerm(text, term)) return { excerpts: "", matchingLines: [] };
  const lines = text.split("\n");
  const nearby = new Set<number>();
  const matchingLines: string[] = [];
  lines.forEach((line, index) => {
    if (!mentionsSelectedSourceTerm(line, term)) return;
    matchingLines.push(line.trim());
    if (index > 0) nearby.add(index - 1);
    nearby.add(index);
    if (index + 1 < lines.length) nearby.add(index + 1);
  });
  // A term can wrap across indexed lines. Keep the complete text in that case.
  const excerpts = lines.filter((_, index) => nearby.has(index)).join("\n");
  return { excerpts: excerpts || text, matchingLines };
}

export function selectedTerminationNotice(question: string, sources: SelectedSource[]) {
  if (sources.length !== 2) return;
  const request = question.trim().match(/^([^?;\n]+)\?(?:\s+(?:cite|quote) [^.!?;\n]+[.!]?)?$/i)?.[1];
  if (!request || !/\b(?:how many days|how much (?:written )?notice|what is the (?:current )?notice period)\b/i.test(request) ||
      !/\b(?:terminat\w*|ends? the (?:agreement|contract))\b/i.test(request) ||
      /\b(?:original|previous|prior|superseded|before|initially|as of|was|were|used to|and|or)\b/i.test(request)) return;

  // Match only an express full replacement with an unambiguous filename and
  // numbered section. Do not infer legal precedence from dates or filenames.
  const docx = sources.filter(source => /\.docx$/i.test(source.doc.filename));
  const matches = docx.flatMap(amendment => {
    const references = amendment.text.matchAll(/(?:^|\n)[ \t]*(?:section \d+(?:\.\d+)*\.[ \t]+)?(this (?:signed )?amendment replaces section (\d+(?:\.\d+)*) of (.{1,180}?) in full\.[ \t]+([^\n]{1,800}))(?=\n|$)/gi);
    return [...references].flatMap(reference => {
      const [, quote, section, target, replacement] = reference;
      const namedSources = docx.filter(source =>
        source !== amendment && [source.doc.filename, source.doc.filename.replace(/\.docx$/i, "")]
          .some(name => name.toLowerCase() === target.toLowerCase()),
      );
      if (namedSources.length !== 1) return [];
      const original = namedSources[0];
      const heading = new RegExp(`(?:^|\\n)\\s*section ${section.replaceAll(".", "\\.")}\\.[ \\t]+([^\\n]{1,800})(?=\\n|$)`, "gi");
      const passages = [...original.text.matchAll(heading)];
      const notice = /\bterminat\w*\b[^.!?;]*\b\d+ (?:calendar |business )?days? of written notice\b/gi;
      if (passages.length !== 1 || !/[.!?]$/.test(replacement.trim()) ||
          [...passages[0][1].matchAll(notice)].length !== 1 || [...replacement.matchAll(notice)].length !== 1) return [];
      return [{ original, amendment, quote, replacement }];
    });
  });
  return matches.length === 1 ? matches[0] : undefined;
}
