const assert = require('node:assert/strict');
const http = require('node:http');

async function startShieldTestProxy() {
    let hold;
    let outage;
    const server = http.createServer((req, res) => {
        const inference = req.method === 'POST' && req.url === '/v1/chat/completions';
        if (inference && outage) {
            outage.attempts++;
            res.destroy();
            return;
        }
        if (inference && hold) {
            const current = hold;
            current.started++;
            res.once('close', () => { current.disconnected = !res.writableFinished; });
            req.resume();
            return;
        }
        const upstream = http.request({
            host: '127.0.0.1', port: 11437, method: req.method, path: req.url,
            headers: { 'Content-Type': req.headers['content-type'] ?? 'application/json' },
        }, response => {
            res.writeHead(response.statusCode, response.headers);
            response.pipe(res);
        });
        upstream.on('error', () => {
            if (res.headersSent) res.destroy();
            else res.writeHead(502).end();
        });
        res.on('close', () => upstream.destroy());
        req.pipe(upstream);
    });
    await new Promise((resolve, reject) =>
        server.once('error', reject).listen(11434, '127.0.0.1', resolve));
    return {
        arm() {
            hold = { started: 0, disconnected: false };
            return hold;
        },
        disarm() { hold = undefined; },
        disconnect() {
            outage = { attempts: 0 };
            return outage;
        },
        reconnect() { outage = undefined; },
        async close() {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections();
            });
        },
    };
}

exports.verifyShieldLive = async function (options) {
    const proxy = options.revocation ? await startShieldTestProxy() : undefined;
    try {
        await verify({ ...options, proxy });
    } finally {
        await proxy?.close();
    }
};

function fixtureParagraphs(clause, documentIndex) {
    const topics = [
        'access to the premises', 'equipment inspection', 'incident reporting',
        'delivery appointments', 'training records', 'monthly inventory',
        'site contacts', 'record safekeeping',
    ];
    const paragraphs = [clause];
    let size = clause.length;
    for (let section = 1; ; section++) {
        const topic = topics[(section + documentIndex) % topics.length];
        const paragraph = `Section ${section}. The supplier will maintain a register for ${topic} and send a copy on request. The customer may nominate a representative to review the record during ordinary business hours.`;
        if (size + paragraph.length + 2 > 11_900) break;
        paragraphs.splice(Math.floor(paragraphs.length / 2), 0, paragraph);
        size += paragraph.length + 2;
    }
    return paragraphs;
}

async function verify({
    a, b, orgId, matterId, call, upload, docx, rest, check, until, apiUrl, signal, evidence, configure, runBrowser, proxy, largeFixture,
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
    evidence.fixtureIndexedCharacters = 0;

    await check('Synthetic agreement and amendment enter the Matter through uploads and indexing', async () => {
        const fixtures = [
            ['Shield-Agreement.docx', 'Service credit is defined in the executed amendment.', 'The renewal fee is CAD 500 for a renewal of one year.'],
            ['Shield-Amendment.docx', quote, 'The renewal fee is CAD 900 for a renewal of one year.'],
        ];
        for (const [index, [filename, content, conflictingClause]] of fixtures.entries()) {
            const paragraphs = largeFixture ? [...fixtureParagraphs(content, index), conflictingClause] : [content];
            const uploaded = await upload(a, filename, await docx(paragraphs), { scope: 'project', project_id: matterId });
            const document_id = uploaded.file.result.id;
            const versions = await call(a, `/single-documents/${document_id}/versions`);
            const versionId = versions.current_version_id;
            const text = await until('selected version indexed', async () => {
                const source = await rest('/rpc/read_document_text', {
                    p_user_id: a.id, p_user_email: a.email, p_document_id: document_id, p_version_id: versionId,
                });
                return source?.status === 'ready' && !source.textless_page_count && source.text;
            });
            for (const paragraph of paragraphs) assert(text.includes(paragraph));
            evidence.fixtureIndexedCharacters += text.length;
            documents.push({ document_id, filename });
            versionIds.push(versionId);
        }
        if (largeFixture) assert(evidence.fixtureIndexedCharacters >= 23_000 && evidence.fixtureIndexedCharacters <= 24_000);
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
        await call(b, `/audit?org_id=${orgId}&action=shield.decision`, undefined, 'GET', [403]);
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

    for (const { name, question, expectedQuote, expectedSends, withholding } of [
        { name: initiallyLoaded ? 'initial warm service credit' : 'cold service credit', question: prompt, expectedQuote: quote },
        { name: 'warm service credit', question: prompt, expectedQuote: quote },
        { name: 'missing term', question: 'Do the selected documents specify a late payment fee?', expectedSends: 0 },
        ...(largeFixture ? [{
            name: 'conflicting renewal fees',
            question: 'Do the selected documents specify a renewal fee?',
            expectedSends: 0,
            withholding: /state different amounts for the same term/,
        }] : []),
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
                assert.match(answer, withholding ?? /couldn't verify a matching passage/);
                assert.equal(citations.length, 0);
                assert.equal(allowed.length, expectedSends);
            }
            assert(!JSON.stringify(rows).includes(quote));
            evidence.shield.push({ name, elapsedMs, verifiedCitations: citations.length, allowedSends: allowed.length, withinProposedTarget: elapsedMs <= 30000 });
        });
    }

    if (proxy) {
        await check('Shield stops on a provider disconnect and recovers on an explicit retry', async () => {
            const { id: chatId } = await call(a, '/chat/create', { project_id: matterId });
            const outage = proxy.disconnect();
            const savedAnswers = () => rest(`/chat_messages?chat_id=eq.${chatId}&role=eq.assistant&select=content,citations`);
            try {
                const failed = await request(a, prompt, { chat_id: chatId });
                assert.equal(failed.status, 200);
                const body = await failed.text();
                assert.match(body, /Please try again/);
                assert(!body.includes('"type":"content_delta"'));
                assert(!body.includes(quote));
                assert.equal(outage.attempts, 1, 'Shield must not retry a disconnected provider automatically');
                assert.equal((await savedAnswers()).length, 0);
            } finally {
                proxy.reconnect();
            }

            const recovered = await request(a, prompt, { chat_id: chatId });
            assert.equal(recovered.status, 200);
            const body = await recovered.text();
            assert(body.includes(quote));
            const answers = await savedAnswers();
            assert.equal(answers.length, 1);
            assert(answers[0].citations.some(cite => cite.verified && cite.version_id === versionIds[1]));

            const rows = (await auditRows()).filter(row => row.chat_id === chatId);
            const decisions = rows.filter(row => row.action === 'shield.decision' && row.detail.decision === 'allow');
            assert.equal(decisions.length, 2);
            assert.equal(new Set(decisions.map(row => row.detail.requestId)).size, 2);
            assert.equal(new Set(decisions.map(row => row.detail.attemptId)).size, 2);
            assert(decisions.every(row => row.detail.route === 'local_ollama'));
            const outcomes = decisions.map(({ detail }) => {
                const row = rows.find(event => event.action === 'shield.transport_outcome' && event.detail.attemptId === detail.attemptId);
                assert(row);
                return row.detail.outcome;
            });
            assert.deepEqual(outcomes.sort(), ['request_failed', 'response_received']);
            evidence.shieldOutage = {
                failedAttempts: outage.attempts, recoveredAnswers: answers.length, distinctAuditAttempts: decisions.length,
            };
        });
        await check('Shield cancels a held provider call after Matter access is revoked', async () => {
            await rest('/org_members', { org_id: orgId, user_id: b.id, role: 'member' });
            await call(b, `/projects/${matterId}`, undefined, 'GET', [403, 404]);
            await call(a, `/projects/${matterId}/access`, { email: b.email, role: 'editor' });
            const { id: chatId } = await call(b, '/chat/create', { project_id: matterId });
            const started = proxy.arm();
            const response = request(b, prompt, { chat_id: chatId });
            // The hold's arrival is the synchronization point. No model output
            // is available until the API closes the provider connection.
            try {
                await until('Shield reaches the held inference request', () => started.started > 0, 15000);
                const revokedAt = performance.now();
                await call(a, `/projects/${matterId}/access/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
                const turn = await response;
                assert.equal(turn.status, 200);
                const body = await turn.text();
                const closedMs = Math.round(performance.now() - revokedAt);
                assert.match(body, /access to this matter or conversation changed/);
                assert(!body.includes('"type":"content_delta"'));
                assert(!body.includes(quote));
                await until('provider connection is aborted', () => started.disconnected, 10000);
                assert.equal(started.started, 1, 'Shield retried after revocation');
                await call(b, `/projects/${matterId}`, undefined, 'GET', [403, 404]);
                const saved = await rest(`/chat_messages?chat_id=eq.${chatId}&role=eq.assistant&select=id`);
                assert.equal(saved.length, 0);
                const jobs = await rest(`/db_jobs?kind=eq.memory.consolidate&payload->>conversationId=eq.${chatId}&select=id`);
                assert.equal(jobs.length, 0);
                const rows = (await auditRows()).filter(row => row.chat_id === chatId);
                const decision = rows.find(row => row.detail.decision === 'allow');
                assert(decision, 'Held request must have a recorded allow decision');
                assert(rows.some(row => row.action === 'shield.transport_outcome' &&
                    row.detail.attemptId === decision.detail.attemptId && row.detail.outcome === 'request_failed'));
                evidence.shieldRevocation = { closedMs, providerAttempts: started.started, providerAborted: true, answerFrames: 0, savedAssistantRows: saved.length, memoryJobs: jobs.length };
                const ownerLog = await call(a, `/audit?org_id=${orgId}&action=shield.decision`);
                assert(ownerLog.events.some(event => event.chat_id === chatId && event.detail?.attemptId === decision.detail.attemptId));
                await call(b, `/audit?org_id=${orgId}&action=shield.decision`, undefined, 'GET', [403]);
                for (const action of ['shield.decision', 'shield.transport_outcome']) {
                    const personalLog = await call(b, `/audit?action=${action}`);
                    assert.equal(personalLog.total, 0);
                }
                evidence.shieldAuditAccess = { ownerCanRead: true, foreignAdminDenied: true, memberDenied: true, personalRows: 0 };
            } finally {
                proxy.disarm();
                await response.catch(() => {});
            }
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
}
