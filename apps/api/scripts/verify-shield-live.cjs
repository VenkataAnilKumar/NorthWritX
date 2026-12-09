const assert = require('node:assert/strict');

exports.verifyShieldLive = async function ({
    a, b, orgId, matterId, call, upload, docx, rest, check, until, apiUrl, signal, evidence, configure, runBrowser,
}) {
    const model = 'ollama/qwen2.5:3b';
    const quote = 'The service credit is CAD 750 if the monthly outage exceeds four hours.';
    const modelStatus = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
    assert(modelStatus.ok, 'Local Ollama status endpoint unavailable');
    const initiallyLoaded = (await modelStatus.json()).models.some(entry => entry.name === 'qwen2.5:3b');
    const documents = [];
    const versionIds = [];
    evidence.runtime.ai = 'Live local Ollama Qwen2.5 3B';
    evidence.shield = [];

    await check('Synthetic agreement and amendment enter the Matter through uploads and indexing', async () => {
        for (const [filename, content] of [
            ['Shield-Agreement.docx', 'Service credit is defined in the executed amendment.'],
            ['Shield-Amendment.docx', quote],
        ]) {
            const uploaded = await upload(a, filename, await docx(content), { scope: 'project', project_id: matterId });
            const document_id = uploaded.file.result.id;
            const versions = await call(a, `/single-documents/${document_id}/versions`);
            const versionId = versions.current_version_id;
            const text = await until('selected version indexed', async () => {
                const source = await rest('/rpc/read_document_text', {
                    p_user_id: a.id, p_user_email: a.email, p_document_id: document_id, p_version_id: versionId,
                });
                return source?.status === 'ready' && !source.textless_page_count && source.text;
            });
            assert(text.includes(content));
            documents.push({ document_id, filename });
            versionIds.push(versionId);
        }
        await configure(documents.map(({ document_id }, index) => `${document_id}:${versionIds[index]}`).join(','));
    });

    const auditRows = () => rest(`/audit_events?org_id=eq.${orgId}&project_id=eq.${matterId}&action=like.shield.*&select=action,detail,chat_id`);
    const url = `${apiUrl}/projects/${matterId}/chat`;
    const prompt = 'Do the selected documents specify a service credit?';
    const request = (account, question, options = {}) => fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${account.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model, attached_documents: documents, messages: [{ role: 'user', content: question }], ...options,
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });

    await check('Foreign users and mixed source selections stop before inference', async () => {
        const foreign = await request(b, prompt);
        assert([403, 404].includes(foreign.status));
        await foreign.arrayBuffer();
        const unlisted = await upload(a, 'Shield-Unlisted.docx', await docx('A separate synthetic source.'), {
            scope: 'project', project_id: matterId,
        });
        const mixed = await request(a, prompt, {
            attached_documents: [documents[0], { document_id: unlisted.file.result.id, filename: 'Shield-Unlisted.docx' }],
        });
        assert.equal(mixed.status, 403);
        await mixed.arrayBuffer();
        const rows = await auditRows();
        assert(rows.some(row => row.detail.decision === 'deny' && row.detail.reason === 'outside_profile'));
        assert(!rows.some(row => row.detail.decision === 'allow'));
    });

    for (const { name, question, expectedQuote } of [
        { name: initiallyLoaded ? 'initial warm service credit' : 'cold service credit', question: prompt, expectedQuote: quote },
        { name: 'warm service credit', question: prompt, expectedQuote: quote },
        { name: 'missing term', question: 'Do the selected documents specify a late payment fee?' },
    ]) {
        await check(`Shield ${name} verifies the stored answer and outbound audit`, async () => {
            const started = performance.now();
            const response = await request(a, question);
            assert.equal(response.status, 200);
            const body = await response.text();
            const elapsedMs = Math.round(performance.now() - started);
            const frames = body.split(/\r?\n/).filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
            assert(!frames.some(frame => frame.type === 'error'), 'Shield returned a stream error');
            const chatId = frames.find(frame => frame.type === 'chat_id')?.chatId;
            assert(chatId, 'Chat ID missing');
            const streamed = frames.filter(frame => frame.type === 'content_delta').map(frame => frame.text).join('');
            const saved = await call(a, `/chat/${chatId}`);
            const assistant = saved.messages.findLast(message => message.role === 'assistant');
            const answer = assistant?.content?.filter(event => event.type === 'content').map(event => event.text).join('');
            assert.equal(answer, streamed);
            const citations = assistant?.citations ?? [];
            const rows = (await auditRows()).filter(row => row.chat_id === chatId);
            const allowed = rows.filter(row => row.action === 'shield.decision' && row.detail.decision === 'allow');
            if (expectedQuote) {
                assert(answer.includes(expectedQuote), 'Expected controlling passage missing');
                assert(citations.some(cite => cite.verified && cite.version_id === versionIds[1]));
                assert(allowed.length > 0);
                for (const event of allowed)
                    assert(rows.some(row => row.action === 'shield.transport_outcome' && row.detail.attemptId === event.detail.attemptId && row.detail.outcome === 'response_received'));
            } else {
                assert.match(answer, /couldn't verify a matching passage/);
                assert.equal(citations.length, 0);
                assert.equal(allowed.length, 0);
            }
            assert(!JSON.stringify(rows).includes(quote));
            evidence.shield.push({ name, elapsedMs, verifiedCitations: citations.length, allowedSends: allowed.length, withinProposedTarget: elapsedMs <= 30000 });
        });
    }

    if (runBrowser) {
        await check('Chromium sends a live Shield question and reopens the persisted citation', async () => {
            await call(a, '/user/onboarding', {});
            const { id: chatId } = await call(a, '/chat/create', { project_id: matterId });
            await call(a, `/chat/${chatId}`, { model, title: 'Shield acceptance' }, 'PATCH');
            await runBrowser({
                matterId, chatId, owner: { email: a.email, password: a.password },
                documents, prompt, quote,
            });
            const rows = (await auditRows()).filter(row => row.chat_id === chatId);
            assert(rows.some(row => row.action === 'shield.transport_outcome' && row.detail.outcome === 'response_received'));
        });
    }
};
