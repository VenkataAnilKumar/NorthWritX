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
