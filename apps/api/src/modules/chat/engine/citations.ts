import { type DocIndex, type DocStore, resolveDoc } from "./types";
import {
  normalizeCaseDocument,
  sourceDocumentType,
  type SourceDocumentQuote,
} from "../../../lib/sourceDocuments";

// ---------------------------------------------------------------------------
// Internal citation parse types
// ---------------------------------------------------------------------------

type DocumentQuote = {
  page: number | string;
  quote: string;
  // Spreadsheet sources are located by cell instead of page: `sheet` is the
  // worksheet name and `cell` is an A1 address or range (e.g. "B7" or "B7:C9").
  sheet?: string;
  cell?: string;
};

type ParsedDocumentCitation = {
  kind: "document";
  ref: number;
  doc_id: string;
  page: number | string;
  quote: string;
  sheet?: string;
  cell?: string;
  quotes: DocumentQuote[];
};

type ParsedCaseCitation = {
  kind: "case";
  ref: number;
  cluster_id: number;
  quotes: {
    opinionId: number | null;
    type: string | null;
    author: string | null;
    quote: string;
  }[];
};

type ParsedCitation = ParsedDocumentCitation | ParsedCaseCitation;

export function normalizeCitation(raw: unknown): ParsedCitation | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const markerRef =
    typeof c.marker === "string"
      ? Number(c.marker.match(/^\[(\d+)\]$/)?.[1])
      : NaN;
  const ref =
    typeof c.ref === "number"
      ? c.ref
      : Number.isFinite(markerRef)
        ? markerRef
        : null;
  if (typeof ref !== "number") return null;
  const quote = typeof c.quote === "string" ? c.quote : c.text;

  const rawClusterId =
    typeof c.cluster_id === "number"
      ? c.cluster_id
      : typeof c.clusterId === "number"
        ? c.clusterId
        : typeof c.cluster_id === "string"
          ? Number.parseInt(c.cluster_id, 10)
          : typeof c.clusterId === "string"
            ? Number.parseInt(c.clusterId, 10)
            : NaN;
  if (Number.isFinite(rawClusterId) && rawClusterId > 0) {
    const quotes = normalizeCaseCitationQuotes(c);
    if (!quotes.length) {
      if (typeof quote !== "string" || !quote) return null;
      quotes.push({ opinionId: null, type: null, author: null, quote });
    }
    return { kind: "case", ref, cluster_id: Math.floor(rawClusterId), quotes };
  }

  if (typeof c.doc_id !== "string") return null;
  const quotes = normalizeDocumentCitationQuotes(c);
  if (!quotes.length) {
    if (typeof quote !== "string" || !quote) return null;
    quotes.push({
      page: normalizeCitationPage(c.page),
      quote,
      ...normalizeCellLocator(c),
    });
  }
  return {
    kind: "document",
    ref,
    doc_id: c.doc_id,
    page: quotes[0].page,
    quote: quotes[0].quote,
    sheet: quotes[0].sheet,
    cell: quotes[0].cell,
    quotes,
  };
}

/** Pull an optional spreadsheet `{sheet, cell}` locator off a raw object. */
function normalizeCellLocator(
  c: Record<string, unknown>,
): { sheet?: string; cell?: string } {
  const out: { sheet?: string; cell?: string } = {};
  if (typeof c.sheet === "string" && c.sheet.trim()) out.sheet = c.sheet.trim();
  if (typeof c.cell === "string" && c.cell.trim()) out.cell = c.cell.trim();
  return out;
}

function normalizeCitationPage(value: unknown): number | string {
  if (typeof value === "number") {
    return value;
  } else if (typeof value === "string" && /^\d+\s*-\s*\d+$/.test(value)) {
    return value;
  } else {
    const n = parseInt(String(value ?? ""), 10);
    if (!Number.isFinite(n)) return 1;
    return n;
  }
}

function normalizeDocumentCitationQuotes(
  c: Record<string, unknown>,
): DocumentQuote[] {
  if (!Array.isArray(c.quotes)) return [];
  return c.quotes
    .slice(0, 3)
    .map((raw): DocumentQuote | null => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const row = raw as Record<string, unknown>;
      const text = typeof row.quote === "string" ? row.quote : row.text;
      if (typeof text !== "string" || !text.trim()) return null;
      // Fall back to the top-level sheet/cell so a citation can set them once.
      return {
        page: normalizeCitationPage(row.page ?? c.page),
        quote: text,
        ...normalizeCellLocator({
          sheet: row.sheet ?? c.sheet,
          cell: row.cell ?? c.cell,
        }),
      };
    })
    .filter((quote): quote is DocumentQuote => !!quote);
}

function normalizeCaseCitationQuotes(c: Record<string, unknown>) {
  if (!Array.isArray(c.quotes)) return [];
  return c.quotes
    .slice(0, 3)
    .map((raw) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const row = raw as Record<string, unknown>;
      const text = typeof row.quote === "string" ? row.quote : row.text;
      if (typeof text !== "string" || !text.trim()) return null;
      const opinionId =
        typeof row.opinion_id === "number" && Number.isFinite(row.opinion_id)
          ? Math.floor(row.opinion_id)
          : typeof row.opinionId === "number" && Number.isFinite(row.opinionId)
            ? Math.floor(row.opinionId)
            : null;
      return {
        opinionId,
        type: typeof row.type === "string" ? row.type : null,
        author: typeof row.author === "string" ? row.author : null,
        quote: text,
      };
    })
    .filter(
      (quote): quote is {
        opinionId: number | null;
        type: string | null;
        author: string | null;
        quote: string;
      } => !!quote,
    );
}

// ---------------------------------------------------------------------------
// Citation block constants and parsers
// ---------------------------------------------------------------------------

export const CITATIONS_BLOCK_RE = /<CITATIONS>\s*([\s\S]*?)\s*<\/CITATIONS>/;
export const CITATIONS_OPEN_TAG = "<CITATIONS>";
export const CITATIONS_CLOSE_TAG = "</CITATIONS>";
// Retain a possible heading across stream chunks, including the preceding
// newline, CRLF, and up to eight indentation characters on either line.
export const CITATIONS_ARRAY_HEADER_TAIL = "\n[Citations]\r\n".length + 16;

export function findCitationArrayHeader(text: string, atLineStart = true) {
  const match = atLineStart
    ? /(?:^|\n)\[Citations\][ \t]{0,8}\r?\n[ \t]{0,8}(?=\[)/i.exec(text)
    : /\n\[Citations\][ \t]{0,8}\r?\n[ \t]{0,8}(?=\[)/i.exec(text);
  if (!match) return null;
  return {
    start: match.index + (match[0].startsWith("\n") ? 1 : 0),
    arrayStart: match.index + match[0].length,
  };
}

type CitationParseDiagnostics = {
  hasBlock: boolean;
  rawLength: number;
  error: string | null;
};

export function parseCitationsWithDiagnostics(text: string): {
  citations: ParsedCitation[];
  diagnostics: CitationParseDiagnostics;
} {
  // Some local models emit an explicit citation heading and a complete JSON
  // array instead of XML-style tags. Only that delimited format is accepted.
  // JSON elsewhere in an answer is ordinary prose/code, not citation metadata.
  let raw = text.match(CITATIONS_BLOCK_RE)?.[1];
  if (raw === undefined) {
    const header = findCitationArrayHeader(text);
    if (header) {
      const remainder = text.slice(header.arrayStart);
      const parser = createPartialCitationParser({ collectObjects: false });
      parser.push(remainder);
      const end = parser.arrayEnd;
      // A complete array is self-delimited. Allow prose to resume on a new
      // line, while excluding arrays embedded inline in a sentence.
      if (end !== null && /^(?:[ \t]*\r?\n|\s*$)/.test(remainder.slice(end))) {
        raw = remainder.slice(0, end);
      }
    }
  }
  if (raw === undefined) {
    return { citations: [], diagnostics: { hasBlock: false, rawLength: 0, error: null } };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return {
        citations: [],
        diagnostics: { hasBlock: true, rawLength: raw.length, error: "CITATIONS block JSON was not an array." },
      };
    }
    return {
      citations: parsed.map(normalizeCitation).filter((c): c is ParsedCitation => c !== null),
      diagnostics: { hasBlock: true, rawLength: raw.length, error: null },
    };
  } catch (error) {
    return {
      citations: [],
      diagnostics: {
        hasBlock: true,
        rawLength: raw.length,
        error: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function parseCitations(text: string): ParsedCitation[] {
  return parseCitationsWithDiagnostics(text).citations;
}

/**
 * Completed citation objects from a CITATIONS block that is still streaming.
 *
 * The parser keeps its scan state between `push` calls, so each delta costs
 * work proportional to its own length: nothing already scanned is read,
 * split or JSON-parsed again. `push` returns only the citations completed by
 * that delta. Like the whole-buffer parse it replaces, it stops at the close
 * tag (even one split across deltas) or at the array's closing `]`, and skips
 * an object that does not parse as a citation.
 */
export function createPartialCitationParser({ collectObjects = true } = {}): {
  push: (delta: string) => ParsedCitation[];
  /** Offset just after the outer closing bracket in the most recent delta. */
  readonly arrayEnd: number | null;
} {
  let finished = false;
  let arrayDepth = 0;
  let arrayEnd: number | null = null;
  let inString = false;
  let escaped = false;
  let depth = 0;
  // Text of the object being read, from its `{` up to the end of the
  // previous delta; the current delta's part is sliced once it closes.
  let objectCarry: string | null = null;
  // How many leading characters of CITATIONS_CLOSE_TAG the input has
  // just matched. The tag's characters never change the JSON scan state,
  // so the scan can run ahead before the tag is recognised.
  let closeMatched = 0;

  const push = (delta: string): ParsedCitation[] => {
    const completed: ParsedCitation[] = [];
    arrayEnd = null;
    if (finished) return completed;
    let objectStart = objectCarry === null ? -1 : 0;
    for (let i = 0; i < delta.length; i += 1) {
      const char = delta[i];
      if (!inString && char === CITATIONS_CLOSE_TAG[closeMatched]) {
        closeMatched += 1;
        if (closeMatched === CITATIONS_CLOSE_TAG.length) {
          finished = true;
          break;
        }
      } else {
        closeMatched = !inString && char === CITATIONS_CLOSE_TAG[0] ? 1 : 0;
      }
      if (arrayDepth === 0) {
        if (char === "[") arrayDepth = 1;
        continue;
      }
      if (escaped) { escaped = false; continue; }
      if (char === "\\") { escaped = inString; continue; }
      if (char === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (char === "{") {
        if (depth === 0 && arrayDepth === 1 && collectObjects) {
          objectStart = i;
          objectCarry = "";
        }
        depth += 1;
      } else if (char === "}") {
        if (depth === 0) continue;
        depth -= 1;
        if (depth === 0 && objectCarry !== null) {
          const raw = objectCarry + delta.slice(objectStart, i + 1);
          objectCarry = null;
          objectStart = -1;
          try {
            const citation = normalizeCitation(JSON.parse(raw));
            if (citation) completed.push(citation);
          } catch { /* ignore incomplete/malformed partial object */ }
        }
      } else if (depth === 0) {
        if (char === "[") arrayDepth += 1;
        if (char === "]" && --arrayDepth === 0) {
          arrayEnd = i + 1;
          finished = true;
          break;
        }
      }
    }
    if (!finished && objectCarry !== null) {
      objectCarry += delta.slice(Math.max(objectStart, 0));
    }
    return completed;
  };
  return { push, get arrayEnd() { return arrayEnd; } };
}

export function parsePartialCitationObjects(text: string): ParsedCitation[] {
  return createPartialCitationParser().push(text);
}

type CasesByClusterId = Map<number, {
  caseName: string | null;
  citations: string[];
  url: string | null;
  pdfUrl: string | null;
  dateFiled: string | null;
}>;

export function createCitation(
  citation: ParsedCitation,
  docIndex: DocIndex,
  casesByClusterId?: CasesByClusterId,
  docStore?: DocStore,
) {
  if (citation.kind === "case") {
    const caseRecord = casesByClusterId?.get(citation.cluster_id);
    const document = normalizeCaseDocument({
      clusterId: citation.cluster_id,
      caseName: caseRecord?.caseName,
      citations: caseRecord?.citations,
      url: caseRecord?.url,
      pdfUrl: caseRecord?.pdfUrl,
      dateFiled: caseRecord?.dateFiled,
      quotes: citation.quotes,
    });
    return {
      type: "citation_data",
      kind: "case",
      ref: citation.ref,
      document,
      cluster_id: citation.cluster_id,
      case_name: caseRecord?.caseName ?? null,
      citation: caseRecord?.citations[0] ?? null,
      url: caseRecord?.url ?? null,
      pdfUrl: caseRecord?.pdfUrl ?? null,
      dateFiled: caseRecord?.dateFiled ?? null,
      quotes: citation.quotes,
    };
  }

  const docInfo = resolveDoc(citation.doc_id, docIndex);
  const requestScopedDocument = docStore?.get(citation.doc_id);
  const documentId = docInfo?.document_id ?? citation.doc_id;
  const filename =
    docInfo?.filename ?? requestScopedDocument?.filename ?? citation.doc_id;
  const quotes: SourceDocumentQuote[] = citation.quotes.map((quote) => ({
    quote: quote.quote,
    target: {
      page: quote.page,
      ...(quote.sheet ? { sheet: quote.sheet } : {}),
      ...(quote.cell ? { cell: quote.cell } : {}),
    },
  }));
  return {
    type: "citation_data",
    kind: "document",
    ref: citation.ref,
    document: {
      document_id: documentId,
      title: filename,
      type: sourceDocumentType(filename),
      metadata: [],
      quotes,
      version_id: docInfo?.version_id ?? null,
      version_number: docInfo?.version_number ?? null,
    },
    doc_id: citation.doc_id,
    document_id: docInfo?.document_id,
    version_id: docInfo?.version_id ?? null,
    version_number: docInfo?.version_number ?? null,
    filename,
    page: citation.page,
    quote: citation.quote,
    sheet: citation.sheet,
    cell: citation.cell,
    quotes: citation.quotes,
  };
}
