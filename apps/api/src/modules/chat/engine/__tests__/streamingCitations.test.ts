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

  function sourceDb(options: { missing?: boolean; textless?: boolean; revoked?: boolean; stale?: boolean; expressReplacement?: boolean; agreementText?: string; amendmentText?: string } = {}) {
    const rpc = vi.fn(async (operation: string, args: { p_document_id: string }) => {
      if (operation === "document_text_access") return { data: !options.revoked, error: null };
      const agreement = args.p_document_id === "agreement";
      return {
        data: !agreement && options.missing ? null : {
          status: "ready",
          revision: "revision-a",
          text: agreement
            ? options.agreementText ?? (options.expressReplacement ? "Section 4.2. The Customer may terminate this Agreement on 30 calendar days of written notice." : "Give 30 days of notice.")
            : options.amendmentText ?? (options.expressReplacement ? "This signed amendment replaces Section 4.2 of Agreement in full. The Customer may terminate this Agreement on 47 calendar days of written notice." : "The amendment requires 47 days of notice."),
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

  it.each([1, 8, 500])("hides a case-insensitive citation array and preserves following prose (%i characters per chunk)", async chunkSize => {
    const write = vi.fn();
    const text = 'The amendment governs [1].\n\n[CITATIONS]  \r\n\t[\n' +
      '{"ref":1,"doc_id":"doc-1","quotes":[{"page":1,"quote":"The amendment requires 47 days of notice."}]}\n' +
      ']\n\nThe 47-day notice period applies.';
    streamChatWithTools.mockImplementationOnce(async params => {
      for (let i = 0; i < text.length; i += chunkSize) params.callbacks.onContentDelta(text.slice(i, i + chunkSize));
    });
    const result = await runLLMStream({ ...selection, write, db: sourceDb() as never });
    const expected = 'The amendment governs [1].\n\n\n\nThe 47-day notice period applies.';
    const streamed = write.mock.calls.flatMap(([frame]) => frame.includes('"type":"content_delta"') ? [JSON.parse(frame.slice(6)).text] : []);
    expect(streamed.join('')).toBe(expected);
    expect(result.events).toContainEqual({ type: 'content', text: expected });
    expect(result.citations).toMatchObject([{ document_id: 'amendment', version_id: 'amendment-v2', verified: true }]);
  });

  it.each([true, false])("publishes only complete, verified evidence for an explicit exact-passage request (%s)", async complete => {
    const question = "What did the original say and what did the amendment change? Cite the exact passage for each answer.";
    const write = vi.fn();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.tools).toEqual([]);
      expect(params.messages).toHaveLength(1);
      expect(params.messages[0].content).toContain("<untrusted-content nonce=\"turnnonce\">");
      expect(params.systemPrompt).not.toContain("Base prompt.");
      return { fullText: JSON.stringify({ citations: [
        { ref: 8, doc_id: "doc-0", page: 1, quote: "Give 30 days of notice." },
        { ref: 8, doc_id: "doc-1", page: 1, quote: complete ? "The amendment requires 47 days of notice." : "The amendment requires 99 days of notice." },
      ] }) };
    });
    const result = await runLLMStream({ ...selection, model: "ollama/qwen2.5:3b", write, db: sourceDb() as never, selectedSourceQuestion: question });
    expect(result.fullText).not.toContain("99 days");
    expect(write.mock.calls.map(([line]) => line).join("")).not.toContain("99 days");
    if (complete) {
      expect(result.fullText).toBe("> Give 30 days of notice. [1]\n\n> The amendment requires 47 days of notice. [2]");
      expect(result.citations).toMatchObject([
        { ref: 1, document_id: "agreement", version_id: "agreement-v1", verified: true },
        { ref: 2, document_id: "amendment", version_id: "amendment-v2", verified: true },
      ]);
    } else {
      expect(result.fullText).toContain("couldn't verify a matching passage");
      expect(result.citations).toEqual([]);
    }
  });

  it.each(["supported", "irrelevant", "indirect", "fabricated", "malformed", "revoked", "missing"] as const)(
    "publishes a single-term passage only after source and relevance checks (%s)", async scenario => {
      const question = "Do the selected agreement and amendment specify an early termination fee?";
      const feeClause = "The Customer must pay an early termination fee of CAD 17,500 to terminate for convenience.";
      const quote = scenario === "irrelevant" ? "The amendment requires 47 days of notice."
        : scenario === "indirect" ? "The early termination fee is described in a separate schedule." : feeClause;
      const amendmentText = scenario === "fabricated" ? quote.replace("17,500", "21,000")
        : scenario === "irrelevant" ? `${quote}\n${feeClause}` : quote;
      const db = sourceDb({ amendmentText: `${amendmentText}\nEarly termination fee definitions are in the main agreement.` });
      const write = vi.fn();
      streamChatWithTools.mockClear();
      streamChatWithTools.mockImplementationOnce(async params => {
        expect(params.messages[0].content).toContain("early termination fee");
        expect(params.messages[0].content).not.toContain("Give 30 days of notice.");
        return { fullText: JSON.stringify({ citations: scenario === "missing" ? [] : [
          { doc_id: "doc-1", page: 1, quote },
        ] }) };
      });
      const requiresAssessment = scenario !== "irrelevant" && scenario !== "missing" && scenario !== "fabricated";
      if (requiresAssessment) {
        streamChatWithTools.mockImplementationOnce(async params => {
          expect(params.messages[0].content).toContain(quote);
          expect(params.messages[0].content).not.toContain("Give 30 days of notice.");
          expect(write.mock.calls.some(([frame]) => frame.includes('"type":"content_delta"'))).toBe(false);
          if (scenario === "revoked") {
            const read = db.rpc.getMockImplementation()!;
            db.rpc.mockImplementation((operation, args) => operation === "document_text_access" && args.p_document_id === "amendment"
              ? Promise.resolve({ data: false, error: null }) : read(operation, args));
          }
          return { fullText: scenario === "malformed" ? "yes" : JSON.stringify({ supported: scenario !== "indirect" }) };
        });
      }
      const result = await runLLMStream({
        ...selection, model: "ollama/qwen2.5:3b", db: db as never, write, selectedSourceQuestion: question,
        docIndex: { ...selection.docIndex, "doc-1": { ...selection.docIndex["doc-1"], filename: "Amendment.pdf" } },
        docStore: new Map(selection.docStore).set("doc-1", { storage_path: "amendment", filename: "Amendment.pdf", file_type: "pdf" }),
      });
      expect(streamChatWithTools).toHaveBeenCalledTimes(requiresAssessment ? 2 : 1);
      if (scenario === "supported") {
        expect(result.fullText).toBe(`> ${feeClause} [1]`);
        expect(result.citations).toMatchObject([{ ref: 1, document_id: "amendment", version_id: "amendment-v2", verified: true }]);
      } else {
        expect(result.fullText).toContain("couldn't verify a matching passage");
        expect(result.citations).toEqual([]);
        expect(write.mock.calls.map(([frame]) => frame).join("")).not.toContain(quote);
      }
    },
  );

  it.each([
    ["CAD 900 for a renewal of one year", true],
    ["CAD 500.00 for a renewal of one year", false],
    ["CAD 900 for a renewal of two years", false],
  ])("withholds conflicting Shield fees under the same condition (%s)", async (amendment, conflicts) => {
    streamChatWithTools.mockClear();
    if (!conflicts) streamChatWithTools.mockResolvedValueOnce({ fullText: '{"passage":0}' });
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b",
      db: sourceDb({
        agreementText: "The renewal fee is CAD 500 for a renewal of one year.",
        amendmentText: `The renewal fee is ${amendment}.`,
      }) as never,
      selectedSourceQuestion: "Do the selected documents specify a renewal fee?",
      localOllamaFetch: vi.fn(),
    });
    expect(streamChatWithTools).toHaveBeenCalledTimes(conflicts ? 0 : 1);
    expect(result.citations).toEqual([]);
    if (conflicts) expect(result.fullText).toContain("different amounts");
  });

  it("keeps Shield questions on the bounded transport and rejects general prompts", async () => {
    const amendmentText = "The early termination fee for convenience is CAD 17,500.";
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    const params = {
      ...selection,
      model: "ollama/qwen2.5:3b",
      db: sourceDb({ amendmentText }) as never,
      localOllamaFetch: transport,
    };
    streamChatWithTools.mockClear();
    await expect(runLLMStream({
      ...params, selectedSourceQuestion: "Summarize both documents.",
    })).rejects.toThrow(/Shield requires a single-term question/);
    expect(streamChatWithTools).not.toHaveBeenCalled();

    streamChatWithTools.mockImplementationOnce(async request => {
      expect(request.tools).toEqual([]);
      expect(request.localOllamaFetch).toBeTypeOf("function");
      await request.localOllamaFetch("http://127.0.0.1:11434/v1/chat/completions");
      return { fullText: '{"supported":true}' };
    });
    const result = await runLLMStream({
      ...params, selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(transport).toHaveBeenCalledOnce();
    expect(result.fullText).toBe(`> ${amendmentText} [1]`);
    await expect(result.checkShieldSources?.()).resolves.toBeUndefined();
  });

  it("assesses a single indexed paragraph directly and verifies its exact version", async () => {
    const clause = "The early termination fee for convenience is CAD 17,500.";
    streamChatWithTools.mockClear();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.responseSchema.properties).toHaveProperty("supported");
      expect(params.messages[0].content).toContain(clause);
      return { fullText: '{"supported":true}' };
    });
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb({ amendmentText: clause }) as never,
      selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(streamChatWithTools).toHaveBeenCalledOnce();
    expect(result.fullText).toBe(`> ${clause} [1]`);
    expect(result.citations).toMatchObject([{ document_id: "amendment", version_id: "amendment-v2", verified: true }]);
  });

  it.each([1, 2, 0, 3, "1"])("verifies the relevance of the selected indexed paragraph (%s)", async passage => {
    const clause = "The early termination fee for convenience is CAD 17,500.";
    const reference = "The parties will agree the early termination fee in a future schedule.";
    streamChatWithTools.mockClear();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.responseSchema.properties.passage).toMatchObject({ minimum: 0, maximum: 2 });
      expect(params.messages[0].content).toContain(clause);
      expect(params.messages[0].content).toContain(reference);
      return { fullText: JSON.stringify({ passage }) };
    });
    if (passage === 1 || passage === 2) {
      streamChatWithTools.mockResolvedValueOnce({ fullText: JSON.stringify({ supported: passage === 1 }) });
    }
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb({ amendmentText: `${clause}\n${reference}` }) as never,
      selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(streamChatWithTools).toHaveBeenCalledTimes(passage === 1 || passage === 2 ? 2 : 1);
    if (passage === 1) {
      expect(result.fullText).toBe(`> ${clause} [1]`);
      expect(result.citations).toMatchObject([{ document_id: "amendment", version_id: "amendment-v2", verified: true }]);
    } else {
      expect(result.fullText).toContain("couldn't verify a matching passage");
      expect(result.citations).toEqual([]);
    }
  });

  it("keeps operative terms that follow an amendment reference on the same line", async () => {
    const clause = "The early termination fee is defined in the executed amendment. It is CAD 17,500.";
    streamChatWithTools.mockClear();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.messages[0].content).toContain(clause);
      return { fullText: '{"supported":true}' };
    });
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb({ amendmentText: clause }) as never,
      selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(streamChatWithTools).toHaveBeenCalledOnce();
    expect(result.fullText).toBe(`> ${clause} [1]`);
  });

  it.each([
    "Section 22. See the amendment for the early termination fee.",
    "The early termination fee is defined in the executed amendment.",
    "Early termination fee is defined in the signed amendment.",
  ])("excludes a bare cross-reference before assessing a quoted term (%s)", async (reference) => {
    const clause = "The early termination fee for convenience is CAD 17,500.";
    streamChatWithTools.mockClear();
    streamChatWithTools.mockImplementationOnce(async params => {
      expect(params.responseSchema.properties).toHaveProperty("supported");
      expect(params.messages[0].content).toContain(clause);
      expect(params.messages[0].content).not.toContain(reference);
      return { fullText: '{"supported":true}' };
    });
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb({ amendmentText: `${reference}\n${clause}` }) as never,
      selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(streamChatWithTools).toHaveBeenCalledOnce();
    expect(result.fullText).toBe(`> ${clause} [1]`);
  });

  it("checks both indexed versions and withholds a missing exact term before inference", async () => {
    streamChatWithTools.mockClear();
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb() as never,
      selectedSourceQuestion: "Do the selected documents specify an early termination fee?",
    });
    expect(result.events.filter(event => event.type === "doc_read")).toHaveLength(2);
    expect(streamChatWithTools).not.toHaveBeenCalled();
    expect(result.fullText).toContain("couldn't verify a matching passage");
    expect(result.citations).toEqual([]);
  });

  it.each(["unique", "fabricated", "revoked"] as const)(
    "corrects a repeated DOCX label only for a current, verbatim source (%s)", async scenario => {
      const db = sourceDb();
      streamChatWithTools.mockImplementationOnce(async () => {
        if (scenario === "revoked") {
          const read = db.rpc.getMockImplementation()!;
          db.rpc.mockImplementation((operation, args) => operation === "document_text_access" && args.p_document_id === "amendment"
            ? Promise.resolve({ data: false, error: null }) : read(operation, args));
        }
        return { fullText: JSON.stringify({ citations: [
          { doc_id: "doc-0", page: 1, quote: "Give 30 days of notice." },
          { doc_id: "doc-0", page: 34, quote: scenario === "fabricated" ? "The amendment requires 99 days of notice." : "The amendment requires 47 days of notice." },
        ] }) };
      });
      const result = await runLLMStream({
        ...selection, model: "ollama/qwen2.5:3b", db: db as never,
        selectedSourceQuestion: "What did each version require? Cite the exact passage for each answer.",
      });
      if (scenario === "unique") {
        expect(result.fullText).toBe("> Give 30 days of notice. [1]\n\n> The amendment requires 47 days of notice. [2]");
        expect(result.citations).toMatchObject([
          { document_id: "agreement", version_id: "agreement-v1", verified: true },
          { document_id: "amendment", version_id: "amendment-v2", page: 1, verified: true },
        ]);
      } else {
        expect(result.fullText).toContain("couldn't verify a matching passage");
        expect(result.citations).toEqual([]);
      }
    },
  );

  const noticeQuestion = "If the customer ends the agreement, how many days of written notice does the current contract require? Quote the clause that controls.";

  it("withholds a repeated label when the quote occurs in two other selected versions", async () => {
    const alternate = { document_id: "alternate", version_id: "alternate-v1", filename: "Alternate.docx" };
    // This fixture uses the same indexed passage in both non-agreement documents.
    const repeatedQuote = "The amendment requires 47 days of notice.";
    streamChatWithTools.mockResolvedValueOnce({ fullText: JSON.stringify({ citations: [
      { doc_id: "doc-0", page: 1, quote: "Give 30 days of notice." },
      { doc_id: "doc-0", page: 1, quote: repeatedQuote },
      { doc_id: "doc-2", page: 1, quote: repeatedQuote },
    ] }) });
    const result = await runLLMStream({
      ...selection, model: "ollama/qwen2.5:3b", db: sourceDb() as never,
      selectedSourceIds: [...selection.selectedSourceIds, alternate.document_id],
      docIndex: { ...selection.docIndex, "doc-2": alternate },
      docStore: new Map([...selection.docStore, ["doc-2", { storage_path: "alternate", filename: alternate.filename, file_type: "docx" }]]),
      selectedSourceQuestion: "What did each version require? Cite the exact passage for each answer.",
    });
    expect(result.fullText).toContain("couldn't verify a matching passage");
    expect(result.citations).toEqual([]);
  });

  it("answers a termination-notice question using the verified replacement passage before calling a provider", async () => {
    const write = vi.fn();
    streamChatWithTools.mockClear();
    const result = await runLLMStream({
      ...selection, write, db: sourceDb({ expressReplacement: true }) as never, selectedSourceQuestion: noticeQuestion,
    });
    expect(streamChatWithTools).not.toHaveBeenCalled();
    expect(result.events.filter(event => event.type === "content")).toEqual([
      { type: "content", text: expect.stringContaining("47 calendar days") },
    ]);
    expect(write.mock.calls.map(([frame]) => frame)).not.toContainEqual(expect.stringContaining("30 calendar days"));
    expect(result.citations).toMatchObject([{ document_id: "amendment", version_id: "amendment-v2", verified: true }]);
  });

  it("withholds the proposed correction when access to the amendment has changed", async () => {
    const db = sourceDb({ expressReplacement: true });
    const read = db.rpc.getMockImplementation()!;
    let amendmentChecks = 0;
    db.rpc.mockImplementation((operation, args) => {
      if (operation === "document_text_access" && args.p_document_id === "amendment" && ++amendmentChecks > 1) {
        return Promise.resolve({ data: false, error: null });
      }
      return read(operation, args);
    });
    streamChatWithTools.mockClear();
    await expect(runLLMStream({ ...selection, db: db as never, selectedSourceQuestion: noticeQuestion }))
      .rejects.toThrow("A selected source changed or is no longer available");
    expect(streamChatWithTools).not.toHaveBeenCalled();
  });

  it.each([
    "How many days of written notice was required to terminate before the amendment?",
    "How many days of written notice are required to terminate? Also save a draft.",
  ])("uses ordinary matter chat for questions outside the direct notice lookup", async selectedSourceQuestion => {
    streamChatWithTools.mockClear();
    streamChatWithTools.mockResolvedValueOnce({ fullText: "" });
    await runLLMStream({
      ...selection, db: sourceDb({ expressReplacement: true }) as never, selectedSourceQuestion,
    });
    expect(streamChatWithTools).toHaveBeenCalledOnce();
  });

  it("strips echoed filename delimiters across chunks before streaming or persistence", async () => {
    const write = vi.fn();
    streamChatWithTools.mockImplementationOnce(async params => {
      for (const part of ['In <untrus', 'ted-content nonce="turnnonce">', 'Agreement.docx</untrusted-', 'content nonce="turnnonce">, no fee is stated.']) {
        params.callbacks.onContentDelta(part);
      }
    });
    const result = await runLLMStream({ ...selection, write, db: sourceDb() as never });
    const streamed = write.mock.calls.flatMap(([frame]) => frame.includes('"type":"content_delta"') ? [JSON.parse(frame.slice(6)).text] : []);
    expect(streamed.join(""))
      .toBe("In Agreement.docx, no fee is stated.");
    expect(result.events).toContainEqual({ type: "content", text: "In Agreement.docx, no fee is stated." });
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
