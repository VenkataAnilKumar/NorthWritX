import { describe, expect, it, vi } from "vitest";

const { streamChatWithTools } = vi.hoisted(() => ({
  streamChatWithTools: vi.fn(),
}));

vi.mock("../../../../lib/llm", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../../../lib/llm/models")),
  streamChatWithTools: (params: unknown) => streamChatWithTools(params),
}));
vi.mock("../../../../lib/mcpConnectors", () => ({ buildUserMcpTools: async () => [] }));
vi.mock("../tools/toolDispatcher", () => ({ runToolCalls: vi.fn() }));
vi.mock("../../../../lib/integrations/googleDrive", () => ({ buildGoogleDriveTools: async () => [] }));
vi.mock("../../../../lib/integrations/googleWorkspace", () => ({ buildGoogleWorkspaceTools: async () => [] }));

import { runLLMStream } from "../streaming";

describe("runLLMStream citation streaming", () => {
  it.each(["xml", "heading"])("parses streamed citations and replays only the newest snapshot (%s)", async (format) => {
    const count = 60;
    const block =
      "<CITATIONS>[" +
      Array.from(
        { length: count },
        (_, i) => JSON.stringify({ ref: i + 1, doc_id: "doc-0", page: 1, quote: `quote ${i}` }),
      ).join(",") +
      "]</CITATIONS>";
    const text = `Answer.\n${format === "xml" ? block : block.replace("<CITATIONS>", "[Citations]\n").replace("</CITATIONS>", "")}`;
    streamChatWithTools.mockImplementation(async (params: {
      callbacks?: { onContentDelta?: (delta: string) => void };
    }) => {
      // A provider streams small deltas; 8 characters keeps the test fast
      // while every citation still spans several of them.
      for (let i = 0; i < text.length; i += 8) {
        params.callbacks?.onContentDelta?.(text.slice(i, i + 8));
      }
      return { fullText: text };
    });
    const frames: { line: string; replay?: () => boolean }[] = [];
    const parse = vi.spyOn(JSON, "parse");
    let citationParses = 0;
    try {
      await runLLMStream({
        model: "gemini-3.8-flash",
        apiMessages: [
          { role: "system", content: "Base prompt." },
          { role: "user", content: "Cite the lease." },
        ],
        docStore: new Map(),
        docIndex: {},
        userId: "u1",
        db: {} as never,
        write: (line: string, opts?: { replay?: () => boolean }) =>
          void frames.push({ line, replay: opts?.replay }),
        nonce: "turnnonce",
      } as Parameters<typeof runLLMStream>[0]);
      citationParses = parse.mock.calls.filter(([raw]) =>
        typeof raw === "string" && raw.startsWith('{"ref":'),
      ).length;
    } finally {
      parse.mockRestore();
    }
    // Rescanning the whole buffer per delta parses each citation once per
    // later delta: thousands of parses for 60 citations.
    expect(citationParses).toBe(count);

    const citationFrames = frames.filter((f) => f.line.includes('"type":"citations"'));
    expect(citationFrames).toHaveLength(count + 2); // started, one per citation, final
    // What a client attaching after the answer would be replayed.
    const replayed = citationFrames.filter((f) => f.replay?.() ?? true);
    expect(replayed.map((f) => JSON.parse(f.line.slice(6)).status)).toEqual(["final"]);
  });
});

describe("matter chat with explicitly selected sources", () => {
  const selection = {
    model: "gemini-3.8-flash",
    apiMessages: [{ role: "system", content: "Base prompt." }, { role: "user", content: "What notice applies?" }],
    selectedSourceIds: ["agreement", "amendment"],
    docIndex: {
      "doc-0": { document_id: "agreement", version_id: "agreement-v1", filename: "Agreement.docx" },
      "doc-1": { document_id: "amendment", version_id: "amendment-v2", filename: "Amendment.docx" },
    },
    docStore: new Map([
      ["doc-0", { storage_path: "agreement", filename: "Agreement.docx", file_type: "docx" }],
      ["doc-1", { storage_path: "amendment", filename: "Amendment.docx", file_type: "docx" }],
    ]),
    userId: "u1",
    nonce: "turnnonce",
    write: vi.fn(),
  };

  function sourceDb(options: { missing?: boolean; textless?: boolean; revoked?: boolean; stale?: boolean } = {}) {
    const rpc = vi.fn(async (operation: string, args: { p_document_id: string }) => {
      if (operation === "document_text_access") return { data: !options.revoked, error: null };
      const agreement = args.p_document_id === "agreement";
      return {
        data: !agreement && options.missing ? null : {
          status: "ready",
          revision: "revision-a",
          text: agreement ? "Give 30 days of notice." : "The amendment requires 47 days of notice.",
          textless_page_count: !agreement && options.textless ? 1 : 0,
        },
        error: null,
      };
    });
    const builder = {
      select: () => builder, eq: () => builder, is: () => builder,
      maybeSingle: async () => ({ data: { text_revision: options.stale ? "revision-b" : "revision-a" }, error: null }),
    };
    return { from: () => builder, rpc };
  }

  it("supplies both exact versions before inference and verifies the amendment quote", async () => {
    const db = sourceDb();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.messages.at(-1).content).toContain("Give 30 days of notice.\n</untrusted-content nonce=\"turnnonce\">");
      expect(params.messages.at(-1).content).toContain("The amendment requires 47 days of notice.\n</untrusted-content nonce=\"turnnonce\">");
      params.callbacks.onContentDelta('47 days [1].\n<CITATIONS>[{"ref":1,"doc_id":"doc-1","quotes":[{"page":1,"quote":"The amendment requires 47 days of notice."}]}]</CITATIONS>');
    });
    const result = await runLLMStream({ ...selection, db: db as never });
    expect(result.events.filter(event => event.type === "doc_read")).toMatchObject([
      { document_id: "agreement", version_id: "agreement-v1" },
      { document_id: "amendment", version_id: "amendment-v2" },
    ]);
    expect(result.citations).toMatchObject([{ document_id: "amendment", version_id: "amendment-v2", verified: true }]);
    expect(db.rpc).toHaveBeenCalledWith("read_document_text", expect.objectContaining({ p_document_id: "amendment", p_version_id: "amendment-v2" }));
  });

  it.each([{ missing: true }, { textless: true }, { revoked: true }, { stale: true }])(
    "ends an incomplete comparison without calling the model (%j)",
    async options => {
      streamChatWithTools.mockClear();
      await expect(runLLMStream({ ...selection, db: sourceDb(options) as never }))
        .rejects.toThrow("The comparison is incomplete");
      expect(streamChatWithTools).not.toHaveBeenCalled();
    },
  );

  it("refuses a selected document outside the server-resolved context", async () => {
    streamChatWithTools.mockClear();
    const db = sourceDb();
    await expect(runLLMStream({ ...selection, selectedSourceIds: ["unknown", "agreement"], db: db as never }))
      .rejects.toThrow("The comparison is incomplete");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(streamChatWithTools).not.toHaveBeenCalled();
  });
});
