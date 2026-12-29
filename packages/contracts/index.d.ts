// Authored wire contracts. No server, browser, UI or storage dependencies.

export type TabularReviewHistoryStatus = {
  id: string;
  is_running: boolean;
  is_complete: boolean;
};

export type SourceDocumentType =
  | "docx"
  | "pdf"
  | "spreadsheet"
  | "case"
  | "legislation";

export type SourceDocumentMetadata = {
  label: string;
  value: string;
  format?: "date";
};

export type SourceDocumentAction = {
  type: "download" | "link";
  url: string;
  label: string;
  title?: string;
};

export type SourceDocumentQuote = {
  quote: string;
  verification?: {
    verified: boolean;
    source_excerpt?: string;
    start_char?: number;
    end_char?: number;
  };
  target: {
    page?: number | string;
    sheet?: string;
    cell?: string;
    subdocument_id?: string;
  };
};

export type SourceSubdocument = {
  document_id: string;
  title: string;
  type: "html";
  html?: string | null;
  text?: string | null;
};

export type SourceDocument = {
  document_id: string;
  title: string;
  type: SourceDocumentType;
  metadata: SourceDocumentMetadata[];
  actions?: SourceDocumentAction[];
  quotes: SourceDocumentQuote[];
  subdocuments?: SourceSubdocument[];
  version_id?: string | null;
  version_number?: number | null;
};

/**
 * Per-quote verification result. `start_char`/`end_char` index into the
 * EXTRACTED source text (not the raw file bytes) and are only present for
 * single-segment quotes that matched.
 */
export type QuoteVerification = {
  verified: boolean;
  start_char?: number;
  end_char?: number;
  source_excerpt?: string;
};

// ---------------------------------------------------------------------------
// Event / annotation types (shared between toolDispatcher and streaming)
// ---------------------------------------------------------------------------

export type AskInputOption = {
  value: string;
};

export type AskInputItem =
  | {
      id: string;
      kind: "choice";
      question: string;
      options: AskInputOption[];
      allow_other: boolean;
      other_label: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "multi_choice";
      question: string;
      options: AskInputOption[];
      allow_other: boolean;
      other_label: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "text";
      question: string;
      response_prefix?: string;
    }
  | {
      id: string;
      kind: "documents";
      document_types: string[];
      response_prefix?: string;
    }
  | ConnectorApprovalItem;

/**
 * A connector write the server paused for the user's approval. The server
 * creates these items, never the model's ask_inputs tool, and on approval it
 * runs the stored `action` from the persisted event — the client supplies
 * only the decision.
 */
export type ConnectorApprovalItem = {
  id: string;
  kind: "approval";
  connector_name: string;
  /** Tool name as the model called it. */
  tool_name: string;
  /** Human-readable action label, e.g. "Send email". */
  title: string;
  /** Arguments that run on approval, shown for review. */
  arguments: Record<string, unknown>;
  /** Current state the action changes, when the connector can read it. */
  before?: unknown;
  /** Account the action runs as, when known. */
  account?: string;
  /** Title of the delegated task that asked for this action, if a subagent did. */
  requested_by?: string;
  /** Server-side binding to the connection that was reviewed. */
  binding: ConnectorApprovalBinding;
};

export type ConnectorApprovalBinding =
  | {
      type: "mcp";
      connector_id: string;
      tool_id: string;
      /** Absent on legacy approvals, which must be reviewed again. */
      connection_fingerprint?: string;
    }
  | {
      type: "google";
      provider: GoogleWorkspaceProvider | "google-drive";
      grant_id: string;
      etag?: string;
    };

export type AskInputsEvent = {
  type: "ask_inputs";
  /** Stable identity for this particular prompt within its assistant message. */
  event_id: string;
  items: AskInputItem[];
};

export type AskInputResponseItem =
  | {
      id: string;
      kind: "choice";
      question: string;
      answer?: string;
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "multi_choice";
      question: string;
      answers?: string[];
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "text";
      question: string;
      answer?: string;
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "documents";
      filenames: string[];
      skipped?: boolean;
    }
  | {
      id: string;
      kind: "approval";
      decision: "approve" | "reject";
    };

export type AskInputsResponseRequest = {
  /** Durable assistant row that contains the unanswered ask_inputs event. */
  assistant_message_id: string;
  /** The exact ask_inputs event being answered. */
  ask_event_id: string;
  responses: AskInputResponseItem[];
};

export type EditAnnotation = {
  kind: "edit";
  edit_id: string;
  document_id: string;
  version_id: string;
  version_number?: number | null;
  change_id: string;
  del_w_id?: string;
  ins_w_id?: string;
  deleted_text: string;
  inserted_text: string;
  context_before: string;
  context_after: string;
  reason?: string;
  status: "pending" | "accepted" | "rejected";
};

export type CourtlistenerToolEvent =
  | {
      type: "courtlistener_search_case_law";
      query: string;
      result_count: number;
      error?: string;
    }
  | {
      type: "courtlistener_get_cases";
      cluster_ids: number[];
      case_count: number;
      opinion_count: number;
      cases?: {
        cluster_id: number;
        case_name: string | null;
        citation: string | null;
        dateFiled?: string | null;
        url?: string | null;
      }[];
      error?: string;
    }
  | {
      type: "courtlistener_find_in_case";
      cluster_id: number | null;
      query: string;
      total_matches: number;
      case_name?: string | null;
      citation?: string | null;
      searches?: {
        cluster_id: number | null;
        query: string;
        total_matches: number;
        case_name?: string | null;
        citation?: string | null;
        error?: string;
      }[];
      error?: string;
    }
  | {
      type: "courtlistener_read_case";
      cluster_id: number | null;
      case_name?: string | null;
      citation?: string | null;
      opinion_count: number;
      error?: string;
    }
  | {
      type: "courtlistener_verify_citations";
      citation_count: number;
      match_count: number;
      error?: string;
    };

export type CaseCitationEvent = {
  type: "case_citation";
  cluster_id: number | null;
  case_name: string | null;
  citation: string | null;
  url: string;
  pdfUrl?: string | null;
  dateFiled?: string | null;
  document: SourceDocument;
};

export type McpToolEvent = {
  type: "mcp_tool_call";
  connector_id: string;
  connector_name: string;
  tool_name: string;
  /** Human-readable tool label from the connector, when it provides one. */
  tool_title?: string;
  openai_tool_name: string;
  status: "ok" | "error";
  error?: string;
  /** The approval item this call ran for, when it needed the user's approval. */
  approval_id?: string;
  /** Bounded tool output replayed to the model after an approved call. */
  result?: string;
};

export type WebSource = { url: string; title?: string };

export type WebToolErrorCode =
  /** NorthWrit's search has no key for the chosen search service. */
  | "not_configured"
  /** The search API refused the key: invalid, or its plan does not cover the request. */
  | "rejected"
  /** No search backend could run, or the model provider refused its own search. */
  | "unavailable"
  /** The page could not be read: a blocked address, an unsupported type, a failed fetch. */
  | "unreadable"
  | "failed";

/**
 * Web activity in a turn. A search done by the model provider and one done
 * by NorthWrit's own search look the same.
 */
export type WebToolEvent =
  | {
      type: "web_search";
      search_id: string;
      query: string;
      results: WebSource[];
      error?: string;
      error_code?: WebToolErrorCode;
    }
  | {
      type: "web_read";
      read_id: string;
      url: string;
      title?: string;
      error?: string;
      error_code?: WebToolErrorCode;
    }
  /** Pages the answer cites, as reported by the model provider. */
  | { type: "web_sources"; sources: WebSource[] };

export type DelegationEffort = "quick" | "standard" | "deep";
export type DelegationModelTier = "light" | "standard" | "same";

/**
 * One delegated task: a subagent's own steps and the brief it returned to the
 * assistant. The brief keeps the subagent's citation markers; the assistant
 * re-cites anything it relies on.
 */
export type DelegationEvent = {
  type: "delegation";
  delegation_id: string;
  continued_from?: string;
  title: string;
  task: string;
  /**
   * `incomplete`: stopped by its time or token budget; the brief is partial.
   * `needs_input`: paused to ask `question` or for `approval_ids`.
   */
  status: "completed" | "incomplete" | "needs_input" | "failed" | "cancelled";
  brief?: string;
  question?: string;
  /** Approval items, held by the answer, that this paused subagent waits on. */
  approval_ids?: string[];
  events: AssistantEvent[];
  model: string;
  effort: DelegationEffort;
  /** The reasoning level the subagent ran at. Older runs did not record it. */
  reasoning?: string;
  /** The tokens its effort allowed. Older runs did not record it. */
  token_budget?: number;
  usage?: { input_tokens: number; output_tokens: number };
};

/**
 * What an answer ran on, sent once at its end: the model, the reasoning level
 * it was asked for, and the tokens the assistant itself used (each subagent
 * reports its own on its delegation event). Shown only when the user turns on
 * Settings > Features > Response details.
 */
export type ResponseDetailsEvent = {
  type: "response_details";
  model: string;
  reasoning?: string;
  usage?: { input_tokens: number; output_tokens: number };
};

export type DocumentSearchErrorCode =
  | "schema_out_of_date"
  | "invalid_search"
  | "search_timeout"
  | "search_unavailable"
  | "internal_error";

/** One scoped text search; counts describe this page, not every matching document. */
export type DocumentSearchEvent = {
  type: "doc_search";
  search_id: string;
  scope: string;
  query: string;
  offset: number;
  match_count?: number;
  next_offset?: number | null;
  coverage?: {
    total_versions: number;
    indexed_versions: number;
    pending_versions: number;
    failed_versions: number;
    versions_needing_ocr: number;
  };
  /** Safe, user-facing failure message. No result count is supplied on failure. */
  error?: string;
  error_code?: DocumentSearchErrorCode;
};

export type TextCardEvent = {
  type: "text_card";
  card_id: string;
  title: string;
  /** Literal, copy-ready text. Whitespace and line breaks are significant. */
  text: string;
};

export type AssistantEvent =
  | TextCardEvent
  | DocumentSearchEvent
  | { type: "reasoning"; text: string }
  | AskInputsEvent
  | {
      type: "ask_inputs_response";
      assistant_message_id: string;
      ask_event_id: string;
      responses: AskInputResponseItem[];
      /** User who supplied this continuation, for scoped-memory attribution. */
      author_user_id?: string;
      /** Immutable evidence time used by memory wipe/enable cutoffs. */
      recorded_at?: string;
    }
  | {
      type: "doc_read";
      filename: string;
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
    }
  | {
      type: "doc_find";
      filename: string;
      document_id?: string;
      version_id?: string | null;
      version_number?: number | null;
      query: string;
      total_matches: number;
    }
  | {
      type: "doc_created";
      filename: string;
      download_url: string;
      document_id?: string;
      version_id?: string;
      version_number?: number | null;
    }
  | { type: "doc_download"; filename: string; download_url: string }
  | {
      type: "doc_replicated";
      /** Source document being copied. */
      filename: string;
      count: number;
      copies: {
        new_filename: string;
        document_id: string;
        version_id: string;
      }[];
    }
  | { type: "workflow_applied"; workflow_id: string; title: string }
  | {
      type: "doc_edited";
      filename: string;
      document_id: string;
      version_id: string;
      /** Per-document monotonic Vn; null if backend couldn't determine it. */
      version_number: number | null;
      download_url: string;
      annotations: EditAnnotation[];
    }
  | CaseCitationEvent
  | CourtlistenerToolEvent
  | McpToolEvent
  | WebToolEvent
  | DelegationEvent
  | ResponseDetailsEvent
  | {
      type: "case_opinions";
      cluster_id: number;
      document: SourceDocument;
    }
  | { type: "content"; text: string }
  | {
      /**
       * Placement marker for one edit a client tool proposed, spliced into
       * the event stream exactly where the tool call landed between content
       * blocks. `persistWordDocumentEdits` upserts it into the canonical
       * `word_document_edits` row and swaps it for a `word_edit_ref` — the
       * same normalization the `<EDITS>` protocol's blocks go through, so
       * both channels produce identical persisted history.
       */
      type: "word_edit_block";
      block_index: number;
      original_text: string;
      replacement_text: string;
      formats: string[];
      occurrence: "all" | null;
      reason: string | null;
    }
  | {
      type: "error";
      message: string;
      safe_to_display?: boolean;
      /**
       * Machine-readable cause, when the client can offer a specific remedy.
       * "invalid_api_key": the provider rejected the caller's key.
       */
      code?: AssistantErrorCode;
      /**
       * The server's request id for the turn that failed (also the
       * X-Request-ID header), so a user can quote it to support. Only on the
       * terminal error frame a route writes; never on a persisted event.
       */
      request_id?: string;
      /** Reporting responsibility, not confirmation of telemetry delivery. Absent on older servers. */
      reporting_owner?: "backend";
    };

export type AssistantErrorCode = "invalid_api_key";

export type WordEditApplyMode = "direct" | "approval";

export interface WordDocumentEdit {
  id: string;
  messageId: string;
  blockIndex: number;
  originalText: string;
  replacementText: string;
  formats: string[];
  occurrence?: "all";
  reason?: string;
  applyMode: "direct" | "approval";
  applyStatus: "proposed" | "applied" | "unmanaged" | "failed";
  resolutionStatus?: WordEditResolutionStatus;
  matchedOccurrences?: number;
  appliedOccurrences?: number;
  errorCode?: string;
  errorMessage?: string;
}

export type WordEditResolutionStatus = "accepted" | "rejected";

/** Explicit Google service connections are independent of NorthWrit sign-in. */
export type GoogleWorkspaceProvider = 'gmail' | 'google-calendar';
export interface GoogleDriveStatus {
    configured: boolean;
    /**
     * False when the operator switched Drive off for the deployment
     * (GOOGLE_WORKSPACE_DISABLED_PROVIDERS): Discover does not offer it, new
     * connections and Picker sessions are refused, and the assistant has none
     * of its tools.
     */
    available: boolean;
    schemaReady?: boolean;
    connected: boolean;
    scope: string | null;
    enabled: boolean;
    /** A Drive write scope (drive.file or legacy full drive) was granted and connection binding is available. */
    writeEnabled: boolean;
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    grantId?: string;
    /** Absent for connections made before the account was recorded. */
    accountEmail?: string;
    /**
     * Add files from Google Drive can be offered: the server has the Picker's
     * browser key and app id, and the connection (if any) holds the per-file
     * drive.file scope rather than a legacy whole-Drive one.
     */
    pickerAvailable: boolean;
    tools: NativeConnectorTool[];
    redirectUri?: string | null;
}
/** What the browser needs to open the Google Picker; never a refresh token. */
export interface GoogleDrivePickerSession {
    /** Short-lived drive.file access token. */
    accessToken: string;
    expiresAt: string;
    /** Google Cloud project number; picked files are granted to this app. */
    appId: string;
    /** Browser API key restricted to the Google Picker and Google Drive APIs. */
    developerKey: string;
}
export interface GoogleWorkspaceStatus {
    configured: boolean;
    /**
     * False when the operator switched this service off for the deployment
     * (GOOGLE_WORKSPACE_DISABLED_PROVIDERS): Discover does not offer it, new
     * connections are refused, and the assistant has none of its tools.
     */
    available: boolean;
    schemaReady: boolean;
    connected: boolean;
    /** Google granted write access; false when the user or an admin withheld it. */
    writeEnabled: boolean;
    /** Whether the assistant may use this connection at all. */
    enabled: boolean;
    /** Whether each write action waits for the user's approval in the conversation. */
    requireWriteApproval: boolean;
    /** Disables write tools while preserving individual tool choices. */
    readOnly?: boolean;
    tools: NativeConnectorTool[];
    grantId?: string;
    accountEmail?: string;
    redirectUri: string | null;
}
/** The CourtListener connector in one workspace (GET /user/integrations/courtlistener). */
export interface CourtListenerConnectorStatus {
    /** The workspace's on/off switch for US case law research. */
    enabled: boolean;
    /**
     * Listed under Installed: switched on with a usable token here (the
     * user's or the organization's) or the deployment's bulk index, or the
     * user has saved their own token here. Otherwise it is offered in Discover.
     */
    installed: boolean;
    /** The user saved their own token for this workspace. */
    ownToken: boolean;
    /** Whose token lookups run on: the user's own or their organization's. */
    tokenSource: "user" | "org" | null;
    /** The deployment answers lookups from its bulk index. */
    bulkData: boolean;
}
/** A built-in connector tool and whether the user has switched it on. */
export interface NativeConnectorTool {
    name: string;
    title: string;
    description: string;
    write: boolean;
    enabled: boolean;
}

/** Organization departure preview: only public transfer items expose titles. */
export interface OrgMemberHandover {
    sharedChats: number;
    sharedReviews: number;
    sharedDocuments: number;
    projects: { id: string; title: string }[];
    workflows: { id: string; title: string }[];
    privateProjects: number;
    privateWorkflows: number;
    chats: number;
    reviews: number;
    documents: number;
}

export type OrgPrivateContentKind = "project" | "workflow" | "chat" | "tabular_review" | "document";
export interface OrgPrivateContentItem {
    kind: OrgPrivateContentKind;
    item_id: string;
    title: string | null;
    user_id: string | null;
    display_name: string | null;
    email: string | null;
    has_access: boolean;
}
export interface OrgPrivateContentPage {
    items: OrgPrivateContentItem[];
    nextOffset: number | null;
}

/** Owner-only recovery list; these items are excluded from normal access. */
export interface OrgDepartureArchive {
    id: string;
    kind: "project" | "workflow" | "chat" | "tabular_review" | "document";
    item_id: string;
    title: string;
    archived_at: string;
    expires_at: string;
}
export interface OrgDepartureArchivePage {
    items: OrgDepartureArchive[];
    nextOffset: number | null;
}
/** An archived item as the Departed members view lists it. */
export interface OrgDepartureItem extends OrgDepartureArchive {
    /** What a project or workflow holds; absent for the other kinds. */
    contents?: { documents: number; chats: number; tabular_reviews: number };
}
/** The archived work one member left behind when they departed. */
export interface OrgDeparture {
    /** Identifies the departure for as long as any of its work is archived. */
    key: string;
    /** Null once the departed account has been deleted. */
    member: {
        user_id: string;
        display_name: string | null;
        email: string | null;
    } | null;
    departed_at: string;
    /** When the earliest of its items is permanently deleted. */
    expires_at: string;
    items: OrgDepartureItem[];
}
/** Soonest deletion first. `truncated` when there was more than is listed. */
export interface OrgDepartureList {
    departures: OrgDeparture[];
    truncated: boolean;
}
/** `unresolved` items could not be reassigned or deleted and are still archived. */
export interface OrgDepartureResolution {
    resolved: number;
    unresolved: number;
}

/** A team organization still inside its owner-only recovery period. */
export interface DeletedOrganization {
    id: string;
    name: string;
    deleted_at: string;
    purge_after: string;
}

/** An identity visible in an authorized organization's audit history. */
export interface AuditActor {
  user_id: string;
  email: string | null;
  display_name: string | null;
  profile_photo: string | null;
}

export interface AuditActorPage {
  users: AuditActor[];
  nextOffset: number | null;
}

/** Additive Matter metadata. Null is unspecified; status is not archive/legal hold. */
export type MatterStatus = "open" | "on_hold" | "closed";
export type MatterMetadata = {
  client_name: string | null;
  jurisdiction: string | null;
  matter_status: MatterStatus | null;
};
export type MatterMetadataInput = Partial<MatterMetadata>;

/** Manual draft contracts; no legal verification or approval is implied. */
export type WorkProductSourceRef = {
  document_id: string;
  version_id: string;
  content_sha256: string;
  locator?: string;
};
export type WorkProductSource = WorkProductSourceRef & {
  filename: string;
  version_number: number | null;
};
export type WorkProductDraftInput = {
  request_id: string;
  expected_version_id: string | null;
  title: string;
  body: string;
  scope: string;
  assumptions: string;
  sources: WorkProductSourceRef[];
};
export type WorkProductVersion = {
  id: string;
  work_product_id: string;
  revision: number;
  based_on_version_id: string | null;
  title: string;
  body: string;
  scope: string;
  assumptions: string;
  sources: WorkProductSource[];
  created_by: string | null;
  author_label: string;
  created_at: string;
};
export type WorkProduct = {
  research_memo_id?: string | null;
  research_revision?: number | null;
  id: string;
  project_id: string;
  title: string;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
};

export type NoticeEvidenceStatus = "current" | "changed_or_unavailable";
export type WorkProductSaveResponse = {
  evidence_status?: "current" | "changed_or_unavailable";
  work_product: WorkProduct;
  version: WorkProductVersion;
  idempotent: boolean;
  notice_evidence_status?: NoticeEvidenceStatus;
};
export type WorkProductReviewer = { email: string; assigned_at: string; active: boolean };
export type WorkProductReviewAction = "submit" | "request_changes" | "approve";
export type WorkProductReviewTransition = {
  action: WorkProductReviewAction;
  expected_event_id: string | null;
  request_id: string;
  reason?: string;
};
export type WorkProductReview = {
  state: "draft" | "in_review" | "changes_requested" | "approved";
  is_current: boolean;
  evidence_current: boolean;
  event_id: string | null;
  can_submit: boolean;
  can_decide: boolean;
  can_export: boolean;
  events: {
    id: string;
    action: WorkProductReviewAction | "invalidated_evidence" | "invalidated_authority";
    actor_label: string;
    reason: string | null;
    created_at: string;
  }[];
};
export type NoticeReviewInput = {
  playbook_id: string;
  rule_id: string;
  original: { source_index: number; excerpt: string };
  amendment: { source_index: number; excerpt: string };
  missing_schedule?: string;
  audit_excerpt?: string;
  save?: { request_id: string; preview_sha256: string };
};
export type NoticeReviewEvidence = {
  source: WorkProductSource;
  excerpt: string;
  days: number;
  text_revision: string;
};
export type NoticeReviewResult = {
  preview_sha256: string;
  original: NoticeReviewEvidence;
  amendment: NoticeReviewEvidence;
  rule: { playbook_id: string; playbook_name: string; id: string; name: string; criteria: string; ceiling_days: number; snapshot_sha256: string };
  excess_days: number;
  proposed_wording: string | null;
  missing_schedule: string | null;
  audit_excerpt: string | null;
  saved?: WorkProductSaveResponse;
};
export type WorkflowMemorySelection = { line: number; revision: number; hash: string };
export type WorkflowSuggestionInput = { request_id: string; task: string; memory?: WorkflowMemorySelection };
export type WorkflowSuggestion = {
  id: string;
  status: "queued" | "running" | "cancelled" | "failed" | "completed";
  created_at: string;
  model: "qwen2.5:3b";
  route: "notice" | "research" | "none" | null;
  events: {
    event: "queued" | "claimed" | "preparing" | "inference" | "suggested" | "cancelled" |
      "denied" | "expired" | "invalid_output" | "unavailable" | "worker_failed" | "memory_changed";
    memoryRevision?: number;
    memoryLine?: number;
    at: string;
    inputTokens?: number;
    outputTokens?: number;
    elapsedMs?: number;
  }[];
};

export type NoticeTeam = {
  comparison?: "notice-change@1";
  drafting: "work-product-drafting@1" | "findings-drafting@1";
  critic: "terms-critic@1" | "completeness-critic@1";
  max_passes: number;
};
export type NoticeIntake = {
  team?: NoticeTeam;
  goal: "check_notice_ceiling";
  output: "private_report";
  project_id: string;
  product_id: string;
  version_id: string;
  original_version_id: string;
  amendment_version_id: string;
  rule_sha256: string;
};
export type NoticeHandoff = {
  coordinator: "master@1";
  evidence: "evidence-review@1";
  review: "contract-review@1";
  skill: "notice-report@1";
} & (NoticeTeam | { drafting: "work-product-drafting@1"; critic?: never; max_passes?: never; comparison?: never });
export type NoticeRunStart = {
  intake?: NoticeIntake;
  request_id: string;
  preview_sha256: string;
  scope: Omit<NoticeReviewInput, "save">;
};
export type NoticeRunDecision =
  | { action: "retry" | "cancel"; revision: number }
  | { action: "save"; revision: number; checkpoint: string };
export type NoticeRunSummary = {
  id: string;
  created_at: string;
  status: "queued" | "running" | "review" | "partial" | "failed" | "completed" | "cancelled";
};
export type NoticeRun = NoticeRunSummary & {
  handoff?: NoticeHandoff | null;
  reviewer_instructions?: string | null;
  revision: number;
  checkpoint: string | null;
  current_scope: boolean;
  expired: boolean;
  /** Parts of this review an administrator has withdrawn. Its report is withheld until they are restored. */
  withdrawn?: AgentComponent[];
  /** The version that started this review is suspended. Its report is withheld until its owner resumes it. */
  suspended?: boolean;
  /** An administrator withdrew the shared setup that started this review. */
  release_withdrawn?: boolean;
  review_until: string | null;
  finding: Omit<NoticeReviewResult, "saved"> | null;
  report: string | null;
  report_id: string | null;
  events: {
    at: string; revision: number; attempt?: number;
    event: "critique_passed" | "unsupported_claim" | "missing_schedule" | "confirmed" | "delegated" | "checking" | "rescheduled" | "worker_failed" | "scope_changed" |
      "prepared" | "expired" | "cancelled" | "retried" | "saved" | "agent_withdrawn" | "version_suspended" | "release_withdrawn";
  }[];
};

export type WorkProductReadResponse = {
  work_product: WorkProduct;
  version: WorkProductVersion;
  evidence_status: "current" | "changed_or_unavailable";
  /** Availability of the dependencies captured at notice-report creation. */
  notice_evidence_status?: NoticeEvidenceStatus;
  /** Original snapshot positions for the visible sources when some are unavailable. */
  source_indices?: number[];
};
export type WorkProductVersionSummary = Pick<WorkProductVersion, "id" | "work_product_id" | "revision" | "title" | "created_by" | "author_label" | "created_at">;
export type WorkProductVersionPage = { current_version_id: string | null; versions: WorkProductVersionSummary[] };

export type WorkProductSourceReplacementInput = { previous_index: number; replacement_index: number; rationale: string };
export type WorkProductSourceReview = {
  previous_revision: number;
  previous_sources: WorkProductSource[];
  replacement_sources: WorkProductSource[];
  replacements: (WorkProductSourceReplacementInput & { recorded_at: string })[];
  can_record: boolean;
};

export type WorkProductClaimInput = {
  id: string;
  claim: string;
  rationale: string;
  state: ResearchAssessmentState;
  evidence: { source_index: number; excerpt: string } | null;
  missing_source?: string;
};
export type WorkProductClaimAssessment = Pick<WorkProductClaimInput, "id" | "state"> & {
  reviewer_id: string | null;
  created_at: string;
} & ({ evidence_status: "unavailable"; missing_source?: never } | {
  evidence_status: "unavailable";
  missing_source: string;
  claim: string;
  claim_context: string;
  rationale: string;
} | {
  evidence_status: "current" | "historical" | "superseded";
  claim: string;
  claim_context: string;
  rationale: string;
  source_index: number | null;
  excerpt: string | null;
});
export type WorkProductClaimReview = { items: WorkProductClaimAssessment[]; next_cursor: string | null; can_record: boolean };

export type WorkProductRecoveryFields = Pick<WorkProductDraftInput, "title" | "body" | "scope" | "assumptions" | "sources">;
export type WorkProductRecoveryInput = {
 expected_user_id: string; sequence: number; work_product_id: string | null;
 base_version_id: string | null; fields: WorkProductRecoveryFields;
};
export type WorkProductRecovery = Omit<WorkProductRecoveryInput,"expected_user_id"> & {
 id: string; project_id: string; updated_at: string; expires_at: string;
};
export type WorkProductRecoverySummary = Omit<WorkProductRecovery,"fields"> & { title: string };

export type OntarioResearchCollection = {
    source_id: string;
    title: string;
    coverage_from: string;
    coverage_through: string;
};

export type ResearchPassage = {
    source_id: string;
    version_id: string;
    section_id: string;
    title: string;
    jurisdiction: "CA-ON";
    effective_from: string;
    effective_until: string;
    content_sha256: string;
    text: string;
} & ({ source_type: "synthetic_statute" } | {
    source_type: "ontario_statute";
    provenance: {
        section_label: string;
        canonical_url: string;
        currency_date: string;
        acquired_on: string;
        source_sha256: string;
        copyright_notice: string;
        version_notice: string;
    };
});

export type ResearchSourceResult =
    | { status: "available"; passages: ResearchPassage[] }
    | { status: "out_of_scope" | "unavailable_version"; passages: [] };

export type ResearchMemoInput = {
    id: string;
    based_on_memo_id?: string;
    question: string;
    finding: string;
    as_of: string;
    version_id: string;
    section_id: string;
};

export type ResearchMemo = {
    id: string;
    based_on_memo_id?: string | null;
    question: string;
    finding: string;
    as_of: string;
    passage: ResearchPassage & { supporting_passages?: ResearchPassage[] };
    unavailable_sections?: string[];
    created_at: string;
};

export type ResearchMemoSummary = Pick<ResearchMemo, "id" | "question" | "as_of" | "created_at">;

export type ResearchMemoPage = { items: ResearchMemoSummary[]; next_cursor: string | null };

export type ResearchAssessmentState = "verified" | "unverified" | "contradicted";

export type ResearchEvidenceRef = Pick<ResearchPassage, "source_id" | "version_id" | "section_id" | "content_sha256">;

export type ResearchFilingAction =
    | { action: "prepare" }
    | { action: "approve" | "cancel" | "reconcile"; checkpoint: string };

export type ResearchFiling =
    | { state: "available" | "unavailable" }
    | {
        state: "review" | "queued" | "dispatching" | "recorded" | "completed" | "expired" | "cancelled" | "partial" | "blocked";
        checkpoint: string;
        expires_at: string;
        stop_requested: boolean;
        receipt: string | null;
        digest: string;
        payload: {
            operation: string; recipient: string; destination: string; revision: number;
            content: { as_of: string; question: string; finding: string; evidence: ResearchEvidenceRef[] };
        } | null;
        events: { event: string; at: string; attempt?: number }[];
    };

export type ResearchRunInput = Pick<ResearchMemoInput, "id" | "question" | "finding" | "as_of" | "version_id"> & {
    evidence: ResearchEvidenceRef[];
};

export type ResearchRunDecision =
    | { action: "approve"; revision: number; checkpoint: string }
    | { action: "revise"; revision: number; checkpoint: string; finding: string }
    | { action: "retry" | "cancel"; revision: number };

export type ResearchRunStatus = "queued" | "running" | "review" | "partial" | "failed" | "cancelled" | "completed";
export type ResearchRunSummary = { id: string; question: string; created_at: string; status: ResearchRunStatus };
export type ResearchRunEvent = {
    event: "started" | "checking" | "rescheduled" | "worker_failed" | "source_changed" | "access_changed"
        | "checked" | "revised" | "expired" | "retried" | "approved" | "cancelled";
    at: string;
    revision: number;
    attempt?: number;
    reviewer?: string;
    checkpoint?: string | null;
};
export type ResearchRun = Omit<ResearchRunSummary, "question"> & {
    test_filing_enabled?: boolean;
    revision: number;
    input: Omit<ResearchRunInput, "id">;
    checkpoint: string | null;
    review_until: string | null;
    passages: ResearchPassage[];
    events: ResearchRunEvent[];
    memo_id: string | null;
};

export type ResearchAssessmentInput = {
    id: string;
    claim: string;
    rationale: string;
    state: ResearchAssessmentState;
    evidence: ResearchEvidenceRef[];
};

export type ResearchAssessment = {
    id: string;
    reviewer_id: string | null;
    created_at: string;
} & ((Omit<ResearchAssessmentInput, "id"> & { claim_context: string | null }) |
    { state: "unavailable"; historical_state: ResearchAssessmentState });

export type ResearchAssessmentPage = { items: ResearchAssessment[]; next_cursor: string | null };

export type MemoScenario = { question: string; facts: string; as_of: string; jurisdiction: string; source_id: string };
export type MemoClaimCheck = { state: "verified" | "unverified" | "contradicted"; rationale: string };
export type MemoDraftVersion = {
    fields?: { offer: string; acceptance: string; differentMethod: string; electronicForm: string };
    claims: { heading: string; text: string; source: number }[];
    finding: string;
    checks?: MemoClaimCheck[];
};
export type MemoDraftSummary = { phase: string; last_event: string; updated_at: string; id: string; status: ResearchRunStatus; revision: number; created_at: string };
export type MemoDraftRun = Pick<MemoDraftSummary, "id" | "status" | "revision"> & {
    folio_id?: string | null;
    input: MemoScenario & { phase: "sources" | "claims" | "changes" | "approval"; attempts: number; versions: MemoDraftVersion[] };
    events: { event: string; at: string; revision: number; inputTokens?: number; outputTokens?: number; elapsedMs?: number }[];
    model: string;
    checkpoint: string | null;
    review_until: string | null;
    memo_id: string | null;
    passages: ResearchPassage[];
};
export type MemoDraftIndex = { scenario: MemoScenario; runs: MemoDraftSummary[]; enabled: boolean };
export type MemoDraftDecision = { action: "cancel" | "retry" } | ({ checkpoint: string; revision: number } & (
    { action: "draft" | "approve" | "folio" } | { action: "assess"; checks: MemoClaimCheck[] } | { action: "revise"; analysis: string }
));

export type MatterAgentRun = {
    id: string;
    created_at: string;
    status: ResearchRunStatus;
    revision: number;
    review_until: string | null;
    last_event: string;
} & (
    { agent: "contract"; product_id: string; version_id: string; phase: null }
    | { agent: "memo"; product_id: null; version_id: null; phase: MemoDraftRun["input"]["phase"] }
);
export type MatterAgentPage = { items: MatterAgentRun[]; next: string | null };

export type NoticeWorkflow = { instructions: string; team: NoticeTeam };
export type NoticeAgentSource = {
    private_until?: string | null;
    workflow?: NoticeWorkflow | null;
    preset_revision?: number | null;
    version_state?: "suspended" | "retired" | "withdrawn" | null;
    source_run: string; product_id: string; version_id: string; created_at: string;
    task: string | null; minimum_days: number | null; revision: number | null;
    state: "draft" | "tested" | "failed" | "active" | null;
};
export type NoticeAgentDecision = { source_run: string; revision: number } & (
    { action: "save"; task: string; minimum_days: number } |
    { action: "test" | "enable" | "disable" } | { action: "run"; request_id: string }
);
export type NoticeAgentResult = Pick<NoticeAgentSource, "source_run" | "task" | "minimum_days" | "revision" | "state"> & {
    sample?: NoticeReviewResult; run_id?: string;
};

/** The versioned skill, specialists and optional tools an administrator can withdraw. */
export type AgentComponent = "notice-report@1" | NoticeTeam["drafting"] | NoticeTeam["critic"] | NonNullable<NoticeTeam["comparison"]>;
export type AgentPolicy = {
    revision: number; withdrawn: AgentComponent[]; can_manage: boolean;
    /** Newest first. Null unless the reader can manage the policy. */
    history: { revision: number; withdrawn: AgentComponent[]; changed_at: string; changed_by: string | null }[] | null;
};
export type AgentResource = "contract-notice@1" | "research-ai@1";
export type LibraryRun = {
    id: string; project_id: string; matter: string; created_at: string; status: string;
    pending: boolean; review_until: string | null; agent: "contract" | "memo";
    product_id: string | null; version_id: string | null;
};
export type AgentPreset = { id: string; name: string; minimum_days: number; revision: number; workflow?: NoticeWorkflow | null;
    created_at?: string; state?: "released" | "suspended" | "retired" | "withdrawn";
    /** Copied from a setup the firm approved. */
    shared?: boolean;
    /** Your own Matter reviews started from this version. */
    runs?: { started: number; prepared: number; rejected: number } };
/** A setup shared with the firm. Settings only: no private instructions, Matter or access. */
type FirmSetup = { id: string; revision: number; name: string; summary: string; minimum_days: number; team: NoticeTeam; author: string | null };
export type FirmListing = FirmSetup & {
    listing_id: string; decided_at: string; mine: boolean;
    /** The reader's newest version copied from this setup, and the release it came from. */
    adopted: { version: number; release: number } | null;
};
export type FirmRelease = {
    id: string; revision: number; name: string; state: "submitted" | "cancelled" | "rejected" | "approved" | "withdrawn";
    reason: string | null; submitted_at: string; decided_at: string | null; version: number | null;
};
export type FirmReview = FirmSetup & Omit<FirmRelease, "version"> & { decided_by: string | null };
export type NoticeSchedule = {
    source_run: string; revision: number; frequency: "daily" | "weekdays" | "weekly" | "monthly"; time: string; day: number | null; time_zone: string;
    next_at: string | null;
    /** Null while active. "owner" when paused by hand, otherwise why the server stopped it. */
    paused: "owner" | "access" | "agent_withdrawn" | "version_unavailable" | "evidence_changed" | "setup_changed" | null;
    /** Null once its owner can no longer edit the Matter. */
    matter: string | null; project_id: string | null; task: string | null;
    events: { id: number; event: "saved" | "paused" | "resumed" | "started" | "waiting" | "missed" | "failed" | "stopped";
        due_at: string | null; reason: string | null; at: string;
        run: { id: string; product_id: string; version_id: string; status: string } | null }[];
};
export type NoticeSchedules = { schedules: NoticeSchedule[]; setups: { source_run: string; task: string; matter: string }[] };
export type NoticeScheduleAction =
    | { action: "pause" | "resume" | "delete"; source_run: string; revision: number }
    | { action: "save"; source_run: string; revision: number; time: string; time_zone: string; frequency: "daily" | "weekdays" }
    | { action: "save"; source_run: string; revision: number; time: string; time_zone: string; frequency: "weekly" | "monthly"; day: number };
/** People lists everyone else who can open files in the folder. */
export type FilingFolder = {
    id: string; name: string; people: string[]; unavailable?: "shared_drive" | "read_only" | "link" | "unknown";
};
export type FilingFolders = { account: string; folders: FilingFolder[]; more: boolean };
export type ReportFiling = {
    id: string; state: "review" | "queued" | "dispatching" | "partial" | "filed" | "cancelled" | "expired" | "blocked";
    reason: "app_off" | "report_changed" | "connection_changed" | "folder_changed" | "rejected" | "worker_failed"
        | "unknown" | "missing" | "mismatch" | null;
    checkpoint: string; expires_at: string; file_sha256: string; size: number;
    destination: { account: string; filename: string; folder: { id: string; name: string; people: string[]; is_new: boolean } };
    /** Looking for the copy in Drive. Nothing is sent. */
    checking: boolean;
    /** The same copy is offered again after Drive reported that it has none. */
    resend: boolean;
    receipt: { file_id: string; sha256: string; url: string | null; at: string } | null;
    events: { at: string; event: "prepared" | "approved" | "cancelled" | "expired" | "sending" | "filed" | "blocked" | "check_requested"
        | "not_found" | "outcome_unknown" | "worker_failed"; reason?: ReportFiling["reason"] }[];
};
export type FilingReport = {
    version_id: string; product_id: string; project_id: string; title: string; revision: number; matter: string;
    approval_id: string; approved_at: string;
    /** The approval, reviewer and evidence still allow a new filing. */
    ready: boolean; filing: ReportFiling | null; filed_by_other: boolean | null;
};
export type ReportFilings = {
    policy: { enabled: boolean; revision: number; can_manage: boolean; changed_at: string | null; changed_by: string | null };
    connection: { state: "unconfigured" | "disconnected" | "restricted" | "ready"; account: string | null };
    reports: FilingReport[];
};
export type ReportFilingAction =
    | { action: "policy"; enabled: boolean; revision: number }
    | { action: "prepare"; version_id: string; approval_id: string; folder: { id: string } | { name: string } }
    | { action: "approve" | "cancel" | "check" | "renew"; filing_id: string; checkpoint: string };
/** One saved version on the fixed synthetic examples, under the current firm policy. */
export type AgentEvaluation = {
    preset_id: string; revision: number; example_set: string; elapsed_ms: number; at: string;
    results: { id: string; status: "passed" | "below_minimum" | "missing_schedule" | "withdrawn"; excess: number | null; delta: number | null }[];
};
export type AgentVersionEvent = {
    id: number; revision: number; at: string; actor: string | null; reason: string | null; source_revision: number | null;
    event: "released" | "rolled_back" | "suspended" | "resumed" | "retired" | "cloned" | "adopted";
    /** The passing sample test that allowed a release. */
    test: (NonNullable<BuilderDraft["result"]> & { sample: BuilderInput["sample"] }) | null;
};
export type BuilderInput = {
    name: string; minimum_days: number; workflow: NoticeWorkflow;
    sample: { original: number; amended: number; ceiling: number; missing_schedule: boolean };
};
export type BuilderDraft = BuilderInput & {
    id: string;
    result: null | { status: "passed" | "below_minimum" | "missing_schedule"; excess: number; delta: number | null };
};
export type AgentLibrary = {
    policy?: AgentPolicy;
    draft?: BuilderDraft | null;
    recent: LibraryRun[]; pending: LibraryRun[]; pending_count: number; sources: LibraryRun[];
    private_sources?: LibraryRun[];
    memo_project: string | null; installed: AgentResource[]; versions: AgentPreset[]; version_events?: AgentVersionEvent[];
    /** Null in a personal workspace. Reviews are null unless the reader can decide them. */
    firm?: { listings: FirmListing[]; mine: FirmRelease[]; reviews: FirmReview[] | null } | null;
    /** Your schedules the server stopped. */
    schedules_stopped?: number;
    evaluations?: AgentEvaluation[]; examples?: (BuilderInput["sample"] & { id: string })[]; copied_to: string | null;
};
export type AgentLibraryAction =
    | { action: "policy"; policy_revision: number; withdrawn: AgentComponent[] }
    | { action: "install" | "remove"; resource: AgentResource }
    | { action: "draft" | "test"; revision: number; draft_id: string | null; input: BuilderInput }
    | { action: "save" | "discard"; revision: number; draft_id: string }
    | { action: "restore" | "clone"; revision: number; preset_id: string }
    | { action: "evaluate"; preset_ids: string[] }
    | { action: "submit"; preset_id: string; summary: string }
    | { action: "cancel_release"; release_id: string }
    | { action: "decide"; release_id: string; decision: "approve" }
    | { action: "decide"; release_id: string; decision: "reject"; reason: string }
    | { action: "withdraw_release"; release_id: string; reason: string }
    | { action: "adopt"; revision: number; release_id: string }
    | { action: "suspend"; preset_id: string; reason: string }
    | { action: "resume" | "retire"; preset_id: string; reason?: string }
    | { action: "copy"; revision: number; preset_id: string; source_run: string; private_checkpoint?: string };
