// Isolated integration verification, model-free by default. Run from the repository root.
// Uses existing local Docker images and a disposable database.
// --memo-live uses loopback Ollama on 11434, optionally with --memo-browser.
// --routing-live uses loopback Ollama on 11436, optionally with --routing-browser.
// --shield-live adds the bounded Matter Chat check with local Ollama only.
// Usage: node apps/api/scripts/verify-source-journey.cjs --work-root /dev/shm
// Add --work-products for saved draft/export checks; --schema-baseline <ref>
// exercises the supported incremental migration path on a disposable database.
// --agent-builder checks private setups and team policies. --notice-team-browser exercises Teams in Chromium.
// --acceptance adds connected Chromium and deterministic upload and turn revocation checks.
// Docker, Node 22+, existing API workspace dependencies and LibreOffice required.
// The JSON evidence contains outcomes only; credentials remain in private temp files.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');

const args = process.argv.slice(2);
const acceptance = args.includes('--acceptance');
const teamBrowser = args.includes('--notice-team-browser');
const libraryBrowser = teamBrowser || args.includes('--agent-library-browser');
const builderOnly = libraryBrowser || args.includes('--agent-builder');
const memoLive = args.includes('--memo-live');
const memoBrowser = args.includes('--memo-browser');
const routingLive = args.includes('--routing-live');
const routingBrowser = args.includes('--routing-browser');
const workProducts = acceptance || args.includes('--work-products');
const shieldLive = args.includes('--shield-live');
const shieldBrowser = args.includes('--shield-browser');
const filingChecks = args.includes('--research-filings');
const filingBrowser = args.includes('--report-filing-browser');
const reportFilings = filingBrowser || args.includes('--report-filings');
const researchRuns = args.includes('--research-runs');
const researchBrowser = args.includes('--research-browser');
const researchOntario = args.includes('--research-ontario');
const connectedBrowser = filingBrowser || libraryBrowser || memoBrowser || acceptance || shieldBrowser || researchBrowser || routingBrowser;
const shieldLargeFixture = args.includes('--shield-large-fixture');
const shieldRevocation = args.includes('--shield-revocation');
const productionWeb = args.includes('--production-web');
const option = (name, fallback) => { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1]; };
const repo = path.resolve(option('--repo', process.cwd()));
const cancellation = new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => cancellation.abort(new Error('Verification cancelled')));
const run = 'northwrit-source-' + crypto.randomBytes(5).toString('hex');
const apiPort = Number(option('--api-port', '3013'));
const gatewayPort = Number(option('--gateway-port', '55431'));
const webPort = Number(option('--web-port', '3014'));
const authPort = gatewayPort + 1, restPort = gatewayPort + 2;
const workRoot = option('--work-root', os.tmpdir());
const evidenceFile = path.resolve(option('--evidence', '/tmp/northwrit-source-journey-evidence.json'));
const reviewArtifacts = option('--review-artifacts', null);
const reviewFiles = ['Synthetic-Original-Agreement.docx', 'Synthetic-Executed-Amendment.docx', 'Synthetic-Approved-Notice-Report.docx'];
const secrets = [];
const secret = () => { const value = crypto.randomBytes(32).toString('hex'); secrets.push(value); return value; };
const clean = text => {
    for (const value of secrets) text = text.split(value).join('[redacted]');
    return text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]')
        .replace(/(\/download\/(?:signed\/)?)[^\s"'<>]+/g, '$1[redacted-capability]')
        .replace(/((?:cookie|set-cookie|authorization|apikey)["']?\s*:\s*)[^\r\n]+/gi, '$1[redacted]');
};
const command = (cmd, argv, input) => {
    try { return execFileSync(cmd, argv, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (error) { throw new Error(`${cmd} ${argv[0]} failed: ${clean(String(error.stderr || '')).slice(-1800)}`); }
};
const docker = (argv, input) => command('docker', argv, input);
const containers = [];
let work, gateway, api, worker, networkCreated = false;
const evidence = { baseline: command('git', ['-C', repo, 'rev-parse', 'HEAD']).trim(), working_tree_dirty: Boolean(command('git',['-C',repo,'status','--porcelain']).trim()), verified_at: new Date().toISOString(), status: 'running', checks: [], runtime: { database: 'postgres:17-alpine', auth: 'supabase/gotrue:v2.189.0', rest: 'postgrest/postgrest:v14.12', storage: 'isolated filesystem', interface: 'real HTTP API and PostgREST RPC', ai: 'unconfigured; no inference' } };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(label, fn, timeout = 90000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { cancellation.signal.throwIfAborted(); const value = await fn(); if (value) return value; await pause(500); }
    throw new Error(`Timed out: ${label}`);
}
async function free(port) {
    const server = net.createServer();
    await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
    await new Promise(resolve => server.close(resolve));
}
function envFile(name, env) { const file = path.join(work, name); fs.writeFileSync(file, Object.entries(env).map(([k,v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 }); return file; }
function container(name, image, env, extra = []) {
    const full = `${run}-${name}`;
    containers.push(full);
    docker(['run', '-d', '--pull=never', '--name', full, '--network', run, '--label', `northwrit.test_run=${run}`, '--log-driver=none', '--env-file', envFile(name+'.env', env), ...extra, image]);
    return full;
}
function jwt(role, key) {
    const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ role, iss: 'supabase', iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+3600 });
    const token = input + '.' + crypto.createHmac('sha256', key).update(input).digest('base64url'); secrets.push(token); return token;
}
async function request(base, resource, token, body, method = body === undefined ? 'GET' : 'POST', expected = [200,201,202,204]) {
    const response = await fetch(base + resource, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type':'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.any([cancellation.signal, AbortSignal.timeout(30000)]) });
    const text = await response.text();
    assert(expected.includes(response.status), `${method} ${resource.split('?')[0]} returned ${response.status}: ${clean(text).slice(0,500)}`);
    return text ? JSON.parse(text) : null;
}
async function check(name, fn) {
    const started = performance.now();
    await fn();
    evidence.checks.push({ name, status: 'passed', elapsed_ms: Math.round(performance.now() - started) });
    console.log('PASS ' + name);
}
async function stopWorker() {
    if (!worker || worker.exitCode !== null || worker.signalCode !== null) return;
    worker.kill('SIGTERM');
    await Promise.race([new Promise(resolve => worker.once('exit', resolve)), pause(20000)]);
    if(worker.exitCode === null) { worker.kill('SIGKILL'); await new Promise(resolve => worker.once('exit',resolve)); }
}
async function cleanup() {
    await stopWorker();
    if (api && api.exitCode === null) { api.kill('SIGTERM'); await Promise.race([new Promise(resolve => api.once('exit', resolve)), pause(5000)]); if(api.exitCode === null) api.kill('SIGKILL'); }
    if (gateway) { gateway.closeAllConnections(); await new Promise(resolve => gateway.close(resolve)); }
    const errors=[];
    for (const name of containers.reverse()) {
        try {
            const label=docker(['inspect','--format','{{ index .Config.Labels "northwrit.test_run" }}',name]).trim();
            if(label!==run) {errors.push('Refused to remove a container without this run label');continue;}
            docker(['rm','-f',name]);
        } catch(error) {
            let exists=true;
            try {exists=Boolean(docker(['ps','-aq','--filter',`name=^/${name}$`]).trim());} catch {}
            if(exists) errors.push(clean(String(error.message)));
        }
    }
    if (networkCreated) { try { docker(['network','rm',run]); } catch(error) { errors.push(clean(String(error.message))); } }
    if (work) await fsp.rm(work,{recursive:true,force:true});
    evidence.cleanup=errors.length?{status:'incomplete',errors}:'only run-owned containers, network and temporary files removed';
    if(errors.length) {evidence.status='failed';process.exitCode=1;}
}
async function main() {
    assert(!teamBrowser || !args.includes('--agent-library-browser'), 'Run the team and library browser checks separately');
    assert(!builderOnly || (!acceptance && !memoBrowser && !routingBrowser && !researchBrowser && !shieldBrowser && !memoLive && !routingLive && !workProducts && !shieldLive && !researchRuns && !filingChecks), 'Run --agent-builder separately');
    assert(!reportFilings || (!builderOnly && !acceptance && !memoLive && !routingLive && !workProducts && !shieldLive && !researchRuns && !researchBrowser && !filingChecks), 'Run --report-filings separately');
    assert(!memoBrowser || memoLive, 'Use --memo-browser with --memo-live');
    assert(!memoLive || (!acceptance && !routingLive && !workProducts && !shieldLive && !researchBrowser && !researchRuns && !filingChecks), 'Run --memo-live separately');
    assert(!routingBrowser || routingLive, 'Use --routing-browser with --routing-live');
    assert(!routingLive || (!workProducts && !shieldLive && !researchBrowser && !researchRuns && !filingChecks), 'Run --routing-live separately');
    assert(!filingChecks || (!connectedBrowser && !shieldLive && !researchRuns), "Run --research-filings separately");
    assert(!researchRuns || (!connectedBrowser && !shieldLive), 'Run --research-runs separately');
    assert(!productionWeb || connectedBrowser, '--production-web requires a browser check');
    assert(!shieldRevocation || shieldLive, '--shield-revocation requires --shield-live');
    assert(!shieldBrowser || shieldLive, '--shield-browser requires --shield-live');
    assert(!shieldLargeFixture || shieldLive, '--shield-large-fixture requires --shield-live');
    assert(!researchBrowser || (!acceptance && !shieldLive), 'Run --research-browser separately');
    assert(!researchOntario || researchBrowser, 'Use --research-ontario with --research-browser');
    assert(!shieldLive || !acceptance, 'Run --shield-live separately from --acceptance');
    if (reviewArtifacts) {
        assert(acceptance && fs.statSync(reviewArtifacts).isDirectory(), 'Use --review-artifacts with --acceptance and a private output directory');
        for (const filename of reviewFiles) assert(!fs.existsSync(path.join(reviewArtifacts, filename)), 'Use an empty review artifact destination');
    }
    for(const port of [apiPort,gatewayPort,authPort,restPort,...(connectedBrowser ? [webPort] : [])]) assert(Number.isInteger(port)&&port>=1024&&port<=65535,'Use valid unprivileged port numbers');
    const disk=fs.statfsSync(repo);
    assert(disk.bavail*disk.bsize>=2*1024**3,'At least 2 GiB of free disk is required before creating the isolated Docker stack');
    for(const image of ['postgres:17-alpine','supabase/gotrue:v2.189.0','postgrest/postgrest:v14.12']) docker(['image','inspect','--format','{{.Id}}',image]);
    const endpoint=process.env.DOCKER_HOST || JSON.parse(docker(['context','inspect','--format','{{json .Endpoints.docker.Host}}']));
    assert(endpoint.startsWith('unix://'),'Verification requires a local Docker Unix socket');
    for (const port of [apiPort,gatewayPort,authPort,restPort,...(connectedBrowser ? [webPort] : [])]) await free(port);
    work = fs.mkdtempSync(path.join(workRoot, run+'-')); fs.chmodSync(work,0o700);
    const dbPassword = secret(), jwtSecret = secret();
    const anon = jwt('anon',jwtSecret), service = jwt('service_role',jwtSecret);
    const gatewayUrl = `http://127.0.0.1:${gatewayPort}`, apiUrl = `http://127.0.0.1:${apiPort}`;
    docker(['network','create','--label',`northwrit.test_run=${run}`,run]); networkCreated=true;
    const db = container('db','postgres:17-alpine',{ POSTGRES_PASSWORD:dbPassword },['--tmpfs','/var/lib/postgresql/data:rw,size=512m']);
    await until('disposable database', () => { try { docker(['exec',db,'pg_isready','-h','127.0.0.1','-U','postgres']); return true; } catch { return false; } });
    const sql = value => docker(['exec','-i',db,'psql','-X','-q','-v','ON_ERROR_STOP=1','-U','postgres'],value);
    sql(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login password '${dbPassword}' noinherit; grant anon,authenticated,service_role to authenticator;
create role supabase_auth_admin login password '${dbPassword}' createrole;
create schema auth authorization supabase_auth_admin;
grant all on database postgres to supabase_auth_admin; grant all on schema public to supabase_auth_admin;
alter role supabase_auth_admin set search_path=auth;`);
    container('auth','supabase/gotrue:v2.189.0',{
        GOTRUE_API_HOST:'0.0.0.0',GOTRUE_API_PORT:'9999',API_EXTERNAL_URL:gatewayUrl,
        GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_DATABASE_URL:`postgres://supabase_auth_admin:${dbPassword}@${db}:5432/postgres`,
        GOTRUE_SITE_URL:apiUrl,GOTRUE_URI_ALLOW_LIST:apiUrl,GOTRUE_JWT_SECRET:jwtSecret,GOTRUE_JWT_EXP:'3600',
        GOTRUE_JWT_AUD:'authenticated',GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_JWT_ADMIN_ROLES:'service_role',
        GOTRUE_DISABLE_SIGNUP:'false',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_EXTERNAL_PHONE_ENABLED:'false',
        GOTRUE_EXTERNAL_GOOGLE_ENABLED:'false',GOTRUE_MAILER_AUTOCONFIRM:'true',GOTRUE_PASSWORD_MIN_LENGTH:'10',
    },['-p',`127.0.0.1:${authPort}:9999`]);
    await until('disposable Auth migrations',async()=>{try{return (await fetch(`http://127.0.0.1:${authPort}/health`)).ok;}catch{return false;}});
    const baseline=option('--schema-baseline',null);
    if(baseline) {
        sql(command('git',['-C',repo,'show',`${baseline}:apps/api/schema.sql`]));
        const legacyId=crypto.randomUUID();
        sql(`insert into public.projects(id,name,cm_number,practice) values('${legacyId}','Synthetic upgrade fixture','UPGRADE-REF','Legacy vocabulary');`);
        for(const filename of fs.readdirSync(path.join(repo,'apps/api/migrations')).filter(name=>/^\d{8}_.*\.sql$/.test(name)).sort()) {
            const found=docker(['exec',db,'psql','-X','-qAt','-U','postgres','-c',`select exists(select 1 from public.schema_migrations where filename='${filename}')`]).trim();
            if(found==='f') sql('begin;\n'+fs.readFileSync(path.join(repo,'apps/api/migrations',filename),'utf8')+`\ninsert into public.schema_migrations(filename) values('${filename}'); commit;`);
        }
        sql(`do $$ begin if not exists(select 1 from public.projects where id='${legacyId}' and cm_number='UPGRADE-REF' and practice='Legacy vocabulary') then raise exception 'Upgrade changed legacy matter'; end if; end; $$;`);
        evidence.runtime.schema_baseline=baseline;
    } else sql(fs.readFileSync(path.join(repo,'apps/api/schema.sql'),'utf8'));
    if (filingChecks || (researchBrowser && !researchOntario))
        sql(fs.readFileSync(path.join(repo,'apps/api/scripts/test-filing-destination.sql'),'utf8'));
    container('rest','postgrest/postgrest:v14.12',{
        PGRST_DB_URI:`postgres://authenticator:${dbPassword}@${db}:5432/postgres`,PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:jwtSecret,
    },['-p',`127.0.0.1:${restPort}:3000`]);
    await until('disposable PostgREST',async()=>{try{return (await fetch(`http://127.0.0.1:${restPort}/`)).ok;}catch{return false;}});
    let heldTurns = 0;
    let cancelledTurns = 0;
    let completedFixtureTurns = 0;
    let completeFixtureTurn = false;
    let memoryProvider;
    const finishFixture = (res, delta, finishReason) => {
        const chunk = {id:'fixture-turn', object:'chat.completion.chunk', created:1, model:'revocation-fixture'};
        res.write(`data: ${JSON.stringify({...chunk, choices:[{index:0, delta:{role:'assistant', ...delta}, finish_reason:null}]})}\n\n`);
        res.end(`data: ${JSON.stringify({...chunk, choices:[{index:0, delta:{}, finish_reason:finishReason}]})}\n\ndata: [DONE]\n\n`);
    };
    const faults = { hold: null, offline: false, held: false };
    gateway = http.createServer((req,res)=>{
        if (acceptance && req.method === 'POST' && req.url === '/model/v1/chat/completions') {
            req.resume();
            req.once('end', () => {
                if (completeFixtureTurn) {
                    completedFixtureTurns++;
                    res.writeHead(200, {'Content-Type':'text/event-stream'});
                    finishFixture(res, {content:'Synthetic agreement applies.'}, 'stop');
                    return;
                }
                if (memoryProvider) {
                    res.writeHead(200, {'Content-Type':'text/event-stream'});
                    if (memoryProvider.started) {
                        finishFixture(res, {content:'Synthetic memory step finished.'}, 'stop');
                    } else {
                        res.flushHeaders();
                        memoryProvider.started = true;
                        memoryProvider.release = () => finishFixture(res, {
                            tool_calls:[{index:0,id:'fixture-memory-write',type:'function',function:{
                                name:'write_memory_file',arguments:JSON.stringify(memoryProvider.input),
                            }}],
                        }, 'tool_calls');
                    }
                    return;
                }
                heldTurns++;
                res.once('close', () => { cancelledTurns++; });
                res.writeHead(200, {'Content-Type':'text/event-stream'});
                res.flushHeaders();
            });
            return;
        }
        if (filingChecks && faults.offline && req.url === '/rest/v1/rpc/test_filing_lookup') {
            req.resume();
            res.writeHead(503).end();
            return;
        }
        let phaseBody = '';
        if (filingChecks && faults.hold && req.url === '/rest/v1/rpc/research_filing_step')
            req.on('data', chunk => { phaseBody += chunk; });
        const auth = req.url.startsWith('/auth/v1/'), rest = req.url.startsWith('/rest/v1/');
        if (!auth&&!rest) {res.writeHead(404).end();return;}
        const upstream=http.request({hostname:'127.0.0.1',port:auth?authPort:restPort,path:req.url.replace(auth?'/auth/v1':'/rest/v1',''),method:req.method,headers:req.headers},reply=>{
            // Hold a successful RPC acknowledgement after PostgreSQL committed. Kill the
            // worker from the test process without adding crash switches to product code.
            if (filingChecks && faults.hold && reply.statusCode >= 200 && reply.statusCode < 300 &&
                (req.url === '/rest/v1/rpc/' + faults.hold || (phaseBody && JSON.parse(phaseBody).p_phase === faults.hold))) {
                reply.resume();
                faults.held = true;
                return;
            }
            res.writeHead(reply.statusCode,reply.headers);
            reply.pipe(res);
        });
        upstream.on('error',()=>{res.writeHead(502).end();});req.pipe(upstream);
    });
    await new Promise(resolve=>gateway.listen(gatewayPort,'127.0.0.1',resolve));
    const apiEnv={PATH:process.env.PATH,NODE_ENV:'development',DOTENV_CONFIG_PATH:'/dev/null',PORT:String(apiPort),HOST:'127.0.0.1',
        SUPABASE_URL:gatewayUrl,SUPABASE_PUBLISHABLE_KEY:anon,SUPABASE_SECRET_KEY:service,FRONTEND_URL:connectedBrowser ?`http://127.0.0.1:${webPort}`:apiUrl,
        STORAGE_DRIVER:'fs',STORAGE_FS_ROOT:path.join(work,'storage'),BACKEND_PUBLIC_URL:apiUrl,API_PUBLIC_URL:apiUrl,
        DOWNLOAD_SIGNING_SECRET:secret(),USER_API_KEYS_ENCRYPTION_SECRET:secret(),AUTH_HANDOFF_ENCRYPTION_SECRET:secret(),
        WORKERS_MODE:reportFilings || builderOnly || memoLive || routingLive || workProducts || researchRuns || filingChecks?'none':'inline',SENTRY_DISABLED:'true',TMPDIR:work,UPLOAD_PROCESSING_TEMP_DIR:path.join(work,'processing'),
        TSX_TSCONFIG_PATH:path.join(repo,'apps/api/tsconfig.json')};
    if (acceptance) {
        apiEnv.OLLAMA_BASE_URL = gatewayUrl + '/model/v1';
        apiEnv.MEMORY_INACTIVITY_SECONDS = '1';
        // The disposable API sees fixture setup and both browser sessions on
        // one loopback IP within the same window.
        apiEnv.RATE_LIMIT_GENERAL_MAX = '1000';
    }
    // Each run makes all its calls from one loopback IP inside one 15-minute window. The product default is 300.
    // The browser journey needs slightly more. Keep its limit low enough that a page that floods the API still fails.
    if (builderOnly) apiEnv.RATE_LIMIT_GENERAL_MAX = connectedBrowser ? '450' : '1000';
    fs.mkdirSync(apiEnv.UPLOAD_PROCESSING_TEMP_DIR,{recursive:true});
    const startApi = async () => {
        const log=fs.openSync(path.join(work,'api.log'),'a',0o600);
        api=spawn(process.execPath,['--import',path.join(repo,'apps/api/node_modules/tsx/dist/loader.mjs'),path.join(repo,'apps/api/src/index.ts')],{cwd:work,env:apiEnv,stdio:['ignore',log,log]});
        fs.closeSync(log);
        await until('isolated API boot',async()=>{if(api.exitCode!==null)throw new Error('API boot failed: '+clean(fs.readFileSync(path.join(work,'api.log'),'utf8')).slice(-2200));try{return(await fetch(apiUrl+'/health')).ok;}catch{return false;}});
    };
    await startApi();
    const startWorker = async () => {
        const workerLog=path.join(work,'worker.log'); const output=fs.openSync(workerLog,'w',0o600);
        worker=spawn(process.execPath,['--import',path.join(repo,'apps/api/node_modules/tsx/dist/loader.mjs'),path.join(repo,'apps/api/src/worker.ts')],{cwd:work,env:apiEnv,stdio:['ignore',output,output]}); fs.closeSync(output);
        await until('standalone worker boot',async()=>{
            if(worker.exitCode!==null) throw new Error('Disposable worker boot failed');
            return fs.readFileSync(workerLog,'utf8').includes('NorthWrit worker process running');
        });
    };
    if (workProducts && !researchRuns && !filingChecks) {
        await startWorker();
        evidence.runtime.workers = 'separate disposable worker with controlled restarts for claim recovery';
    }
    console.log('Isolated Auth, PostgREST, API, workers and file storage ready');
    const rest = (resource,body,token=service,method) => request(gatewayUrl+'/rest/v1',resource,token,body,method);
    const account = async name => {
        const password=secret(); const email=`${name}@northwrit.local`;
        const user=await request(gatewayUrl+'/auth/v1','/admin/users',service,{email,password,email_confirm:true,user_metadata:{display_name:name}});
        const session=await request(gatewayUrl+'/auth/v1','/token?grant_type=password',anon,{email,password});
        secrets.push(session.access_token,session.refresh_token);
        return {id:user.id,email,password,token:session.access_token};
    };
    const a=await account('synthetic-owner'), b=await account('synthetic-other');
    const call=(who,resource,body,method,expected)=>request(apiUrl,resource,who.token,body,method,expected);
    let orgA,orgB,matterA,matterB,otherMatter,source,pdfSource,version1,version2,bytes1;
    await check('real sign-in, separate organizations and matter metadata',async()=>{
        orgA=await call(a,'/orgs',{name:'Synthetic firm A'});orgB=await call(b,'/orgs',{name:'Synthetic firm B'});
        matterA=await call(a,'/projects',{name:'Synthetic matter A',org_id:orgA.id,memory_enabled:false,client_name:'Synthetic client',jurisdiction:'Ontario',matter_status:'open'});
        matterB=await call(b,'/projects',{name:'Synthetic matter B',org_id:orgB.id,memory_enabled:false});
        assert.equal(matterA.client_name,'Synthetic client');assert.equal(matterA.memory_enabled,false);
        const updated=await call(a,`/projects/${matterA.id}`,{client_name:null,jurisdiction:'Ontario',matter_status:'closed'},'PATCH');
        assert.equal(updated.client_name,null);assert.equal(updated.matter_status,'closed');
        const persisted=await call(a,`/projects/${matterA.id}`);assert.equal(persisted.client_name,null);assert.equal(persisted.matter_status,'closed');
        await call(b,`/projects/${matterA.id}`,{matter_status:'open'},'PATCH',[403,404]);
        otherMatter=await call(a,'/projects',{name:'Other synthetic matter',org_id:orgA.id,memory_enabled:false});
        await call(b,`/projects/${matterA.id}`,undefined,'GET',[404]);
        await call(a,`/projects/${matterB.id}`,undefined,'GET',[404]);
    });
    const {Document,Paragraph,Packer}=require(path.join(repo,'apps/api/node_modules/docx'));
    const docx = async text => Packer.toBuffer(new Document({
        sections: [{ children: [text].flat().map(paragraph => new Paragraph(paragraph)) }],
    }));
    async function upload(who,filename,bytes,destination,purpose='document_create',terminal='completed') {
        const session=await call(who,'/upload-sessions',{purpose,destination,files:[{client_id:crypto.randomUUID(),filename,size_bytes:bytes.length}]});
        const file=session.files[0];assert(file.upload&&file.upload.url,'Upload capability missing');
        const put=await fetch(file.upload.url,{method:'PUT',headers:file.upload.headers,body:bytes});assert.equal(put.ok,true,'Direct file PUT failed');
        await call(who,`/upload-sessions/${session.session.id}/files/${file.id}/complete`,{});
        const completed=await until('upload processing '+filename,async()=>{
            const state=await call(who,`/upload-sessions/${session.session.id}`);const next=state.files[0];
            if(next.status==='completed'||next.status==='error'){assert.equal(next.status,terminal,`Unexpected ${filename} result: ${next.error_code}`);return next;}return false;
        },120000);
        return {session,file:completed};
    }
    const restartApi = async settings => {
        const exited = new Promise(resolve => api.once('exit', resolve));
        api.kill('SIGTERM');
        await exited;
        Object.assign(apiEnv, settings);
        await startApi();
    };
    if (builderOnly) {
        await startWorker();
        const contractStarter = await require('./verify-matter-agents.cjs').prepareAgents({
            a, b, orgA, matterA, otherMatter, call, check, rest, docx, upload, until, builderOnly, libraryBrowser, teamBrowser, sql,
        });
        if (libraryBrowser) await check(teamBrowser ? 'Configure, check and share a team report in Chromium' : 'LexHub installation, versioned setup and private Matter handoff in Chromium', async () => {
            await call(a, '/user/onboarding', {});
            const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
            await runConnectedMatter({ repo, work, webPort, apiUrl, until, signal:cancellation.signal,
                library:true, team:teamBrowser, production:productionWeb, fixture: {
                    matterId:matterA.id, contractStarter, owner:{email:a.email,password:a.password},
                } });
            evidence.runtime.browser = 'Chromium through the isolated Next.js gateway';
            evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
        });
        evidence.status = 'passed';
        return;
    }
    if (memoLive) {
        await restartApi({ NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID: matterA.id, NORTHWRIT_MEMO_ORG_ID: orgA.id,
            NORTHWRIT_MEMO_REVIEWER_ID: a.id, DB_JOBS_POLL_MS: '300', RATE_LIMIT_GENERAL_MAX: '1500' });
        let contractStarter;
        const { verifyMemo } = require('./verify-live-memo.cjs');
        await verifyMemo({ a, b, orgA, matterA, otherMatter, call, rest, check, until, sql, apiUrl,
            startWorker, stopWorker, restartApi, evidence, prepareAgents: async () => {
                contractStarter = await require('./verify-matter-agents.cjs').prepareAgents({
                    a, b, orgA, matterA, otherMatter, call, check, rest, docx, upload, until,
                });
            }, browser: memoBrowser ? async () => {
                await call(a, '/user/onboarding', {});
                const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
                await runConnectedMatter({ repo, work, webPort, apiUrl, until, signal: cancellation.signal,
                    memo: true, production: productionWeb, fixture: { contractStarter,
                        matterId: matterA.id, owner: { email: a.email, password: a.password },
                    } });
            } : undefined });
        evidence.status = 'passed';
        return;
    }
    if (routingLive) {
        await restartApi({ NORTHWRIT_ROUTING_MATTER_ID: matterA.id, NORTHWRIT_ROUTING_ORG_ID: orgA.id,
            NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID: matterA.id, DB_JOBS_POLL_MS: '250', RATE_LIMIT_GENERAL_MAX: '1200' });
        const { verifyRouting } = require('./verify-assistant-routing.cjs');
        await verifyRouting({ a, b, orgA, matterA, matterB, otherMatter, call, rest, check, until, sql, work,
            startWorker, stopWorker, evidence, browser: routingBrowser ? async () => {
                await call(a, '/user/onboarding', {});
                const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
                await runConnectedMatter({ repo, work, webPort, apiUrl, until, signal: cancellation.signal,
                    routing: true, production: productionWeb, fixture: {
                        matterId: matterA.id, owner: { email: a.email, password: a.password },
                    } });
            } : undefined });
        evidence.status = 'passed';
        return;
    }
    if (reportFilings) {
        // Google is replaced by a server on this machine, for these processes only. See stand-in-drive.cjs.
        const { createStandInDrive, serveStandInDrive } = require('./stand-in-drive.cjs');
        const drive = createStandInDrive('reviewer@example.test');
        const served = await serveStandInDrive(drive);
        evidence.runtime.google_drive = 'local stand-in; Google itself was not contacted';
        try {
            await restartApi({ NODE_OPTIONS: '--require ' + path.join(repo, 'apps/api/scripts/stand-in-drive.cjs'), NORTHWRIT_STAND_IN_DRIVE: served.url,
                GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'stand-in', GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'stand-in',
                DB_JOBS_POLL_MS: '300', RATE_LIMIT_GENERAL_MAX: '1500' });
            await startWorker();
            const filings = require('./verify-report-filings.cjs');
            if (filingBrowser) await check('An administrator turns on Drive filing and the reviewer files one report in Chromium', async () => {
                for (const who of [a, b]) await call(who, '/user/onboarding', {});
                const { report } = await filings.prepareReports({ a, b, orgA, matterA, call, rest, docx, upload, until, sql });
                await report('Supplier notice review');
                filings.connectDrive({ sql, secret: apiEnv.USER_API_KEYS_ENCRYPTION_SECRET, user: b.id, org: orgA.id, account: drive.account });
                drive.addFolder('Client file', { shared: true, permissions: [{ type: 'user', role: 'reader', emailAddress: 'client@example.test' }] });
                // The first upload never arrives, so the journey includes recovery.
                drive.next = 'lost_before';
                const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
                const person = ({ id, email, password }) => ({ id, email, password });
                await runConnectedMatter({ repo, work, webPort, apiUrl, until, signal: cancellation.signal, filing: true, production: productionWeb,
                    fixture: { orgId: orgA.id, matterId: matterA.id, administrator: person(a), reviewer: person(b) } });
                assert.equal(drive.reports().length, 1);
                evidence.runtime.browser = 'Chromium through the isolated Next.js gateway';
                evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
            });
            else await filings.verifyReportFilings({ a, b, orgA, matterA, call, rest, check, docx, upload, until, sql, drive,
                secret: apiEnv.USER_API_KEYS_ENCRYPTION_SECRET, startWorker, killWorker: async () => {
                    const exited = new Promise(resolve => worker.once('exit', resolve));
                    worker.kill('SIGKILL');
                    await exited;
                } });
        } finally { await served.close(); }
        evidence.status = 'passed';
        return;
    }
    if (filingChecks) {
        await restartApi({ NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID: matterA.id, NORTHWRIT_TEST_FILING_MATTER_ID: matterA.id,
            DB_JOBS_POLL_MS: '300', RATE_LIMIT_GENERAL_MAX: '1500' });
        const killWorker = async () => {
            const exited = new Promise(resolve => worker.once('exit', resolve));
            worker.kill('SIGKILL');
            await exited;
            faults.hold = null;
            faults.held = false;
        };
        const { verifyFilings } = require('./verify-research-filings.cjs');
        await verifyFilings({ a, b, orgA, matterA, otherMatter, call, rest, check, until, sql, startWorker, killWorker, faults });
        evidence.status = 'passed';
        return;
    }
    if (researchRuns) {
        await restartApi({ NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID: matterA.id, DB_JOBS_POLL_MS: '300' });
        const { verifyResearchRuns } = require('./verify-research-runs.cjs');
        await verifyResearchRuns({ a, b, orgA, matterA, otherMatter, call, rest, check, until, sql, db, startWorker, stopWorker });
        evidence.status = 'passed';
        return;
    }
    if (researchBrowser) {
        const setting = researchOntario ? 'NORTHWRIT_RESEARCH_ONTARIO_MATTER_ID' : 'NORTHWRIT_RESEARCH_FIXTURE_MATTER_ID';
        const sourceId = researchOntario ? 'on-eca-2000' : 'synthetic-electronic-agreement';
        const asOf = researchOntario ? '2026-11-27' : '2024-06-01';
        await restartApi({ [setting]: matterA.id,
            ...(!researchOntario && { NORTHWRIT_TEST_FILING_MATTER_ID: matterA.id, DB_JOBS_POLL_MS: '300' }) });
        await call(a, '/user/onboarding', {});
        await check('Connected Research UI reopens an exact passage and persists its memo', async () => {
            const query = `jurisdiction=CA-ON&source_id=${sourceId}&as_of=${asOf}`;
            await call(b, `/projects/${matterA.id}/research/sources?${query}`, undefined, 'GET', [404]);
            const { passages } = await call(a, `/projects/${matterA.id}/research/sources?${query}`);
            const [passage] = passages;
            const archiveCount = researchOntario ? 0 : 50;
            for (let index = 1; index <= archiveCount; index++) {
                await rest('/rpc/save_research_memo', {
                    p_project_id: matterA.id, p_actor_id: a.id, p_actor_email: a.email,
                    p_memo: { id: crypto.randomUUID(), question: `Archive fixture ${index}`,
                        finding: 'Historical synthetic memo.', as_of: '2024-06-01', passage },
                });
            }
            const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
            const browserEvidence = await runConnectedMatter({
                repo, work, webPort, apiUrl, until, signal: cancellation.signal,
                research: true, production: productionWeb,
                fixture: { matterId: matterA.id, unavailableMatterId: otherMatter.id, researchOntario,
                    owner: { email: a.email, password: a.password } },
            });
            if (browserEvidence) {
                const { cases, ...host } = browserEvidence;
                evidence.research_cases = cases;
                evidence.runtime.browser_host = host;
            }
            evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
            const memoPath = `/projects/${matterA.id}/research/memos`;
            const { items, next_cursor } = await call(a, memoPath);
            assert.equal(items.length, researchOntario ? 3 : 50);
            if (!researchOntario) {
                assert(next_cursor);
                const older = await call(a, `${memoPath}?before=${next_cursor}`);
                assert.deepEqual(older.items.map(item => item.question), ['Archive fixture 2', 'Archive fixture 1']);
                assert.equal(older.next_cursor, null);
            }
            await call(a, `${memoPath}?before=bad-cursor`, undefined, 'GET', [400]);
            const original = items.find(item => item.as_of === asOf);
            const memo = await call(a, `${memoPath}/${original.id}`);
            assert.equal(memo.passage.version_id, passage.version_id);
            if (researchOntario) {
                const { supporting_passages: supporting, ...primary } = memo.passage;
                assert.deepEqual([primary, ...supporting], passages);
                assert.equal(memo.as_of, asOf);
                for (const entry of passages) {
                    const pinned = await call(a, `/projects/${matterA.id}/research/sources/${entry.version_id}/${entry.section_id}`);
                    assert.deepEqual(pinned, entry);
                    assert.equal(crypto.createHash('sha256').update(entry.text).digest('hex'), entry.content_sha256);
                }
                evidence.research_memo = memo;
                const successorItem = items.find(item => item.as_of === '2026-11-26');
                const successor = await call(a, `${memoPath}/${successorItem.id}`);
                assert.equal(successor.based_on_memo_id, memo.id);
                assert.equal(successor.passage.version_id, memo.passage.version_id);
                assert.deepEqual((await call(a, `${memoPath}/${successor.id}/assessments`)).items, []);
                evidence.research_successor_memo = successor;
            }
            await call(b, `${memoPath}/${memo.id}`, undefined, 'GET', [404]);
            if (researchOntario) await call(b, `${memoPath}/${memo.id}/assessments`, undefined, 'GET', [404]);
            await rest('/org_members', { org_id: orgA.id, user_id: b.id, role: 'member' });
            await call(a, `/projects/${matterA.id}/access`, { email: b.email, role: 'viewer' });
            await call(b, `${memoPath}/${memo.id}`);
            await call(b, memoPath, {
                id: crypto.randomUUID(), as_of: memo.as_of, question: memo.question, finding: memo.finding,
                version_id: memo.passage.version_id, section_id: memo.passage.section_id,
            }, 'POST', [403]);
            if (researchOntario) {
                const assessmentsPath = `${memoPath}/${memo.id}/assessments`;
                const review = await call(b, assessmentsPath);
                assert.equal(review.items.length, 1);
                const [assessment] = review.items;
                const { claim, rationale, state, evidence: refs } = assessment;
                assert.equal(state, 'verified');
                assert.equal(assessment.claim_context, 'Section 19(2) allows the parties to agree otherwise.');
                assert.equal(refs[0].content_sha256, memo.passage.content_sha256);
                await call(b, assessmentsPath, { id: crypto.randomUUID(), claim, rationale, state, evidence: refs }, 'POST', [403]);
                await call(b, `${memoPath}/${otherMatter.id}/assessments`, undefined, 'GET', [404]);
                evidence.research_assessment = assessment;

                await check('CiteCheck rejects an in-flight assessment after editor revocation', async () => {
                    const accessPath = `/projects/${matterA.id}/access`;
                    await call(a, accessPath, { email: b.email, role: 'editor' });
                    const blocker = spawn('docker', ['exec', '-i', db, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
                        { stdio: ['pipe', 'pipe', 'pipe'] });
                    const blockerClosed = new Promise((resolve, reject) => {
                        blocker.once('error', reject);
                        blocker.once('close', resolve);
                    });
                    let output = '';
                    blocker.stdout.on('data', chunk => { output += chunk; });
                    let saveOutcome;
                    try {
                        // Pause the save inside its transaction on the immutable memo row.
                        blocker.stdin.write(`begin; select id from public.research_memos where id = '${memo.id}' for update; select 'memo_locked';\n`);
                        await until('transaction holds memo lock', () => output.includes('memo_locked'), 10000);
                        saveOutcome = call(b, assessmentsPath, { id: crypto.randomUUID(), claim, rationale, state, evidence: refs }, 'POST', [404])
                            .then(() => null, error => error);
                        await until('assessment save waiting inside database', () => docker([
                            'exec', db, 'psql', '-XqAt', '-U', 'postgres', '-c',
                            "select exists(select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%save_research_assessment%');",
                        ]).trim() === 't', 15000);
                        await call(a, `${accessPath}/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
                    } finally {
                        blocker.stdin.end('rollback;\n');
                        await blockerClosed;
                    }
                    const saveError = await saveOutcome;
                    if (saveError) throw saveError;
                    const afterRevocation = await call(a, assessmentsPath);
                    assert.deepEqual(afterRevocation.items.map(item => item.id), [assessment.id]);
                });
            }
        });
        evidence.runtime.browser = 'Chromium through the isolated Next.js gateway';
        evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
        evidence.status = 'passed';
        return;
    }
    if (shieldLive) {
        const { verifyShieldLive } = require('./verify-shield-live.cjs');
        await verifyShieldLive({
            a, b, orgId: orgA.id, matterId: matterA.id, call, upload, docx, rest, check, until, apiUrl,
            signal: cancellation.signal, evidence, revocation: shieldRevocation, largeFixture: shieldLargeFixture,
            runBrowser: shieldBrowser ? async fixture => {
                const { runConnectedMatter } = require(path.join(repo, 'tests/browser/run-isolated-matter.cjs'));
                await runConnectedMatter({
                    repo, work, webPort, apiUrl, fixture, until, signal: cancellation.signal,
                    shield: true, production: productionWeb,
                });
                evidence.runtime.browser = 'Chromium through the isolated Next.js gateway';
                evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
            } : undefined,
            configure: versions => restartApi({
                NORTHWRIT_SHIELD_ORG_ID: orgA.id,
                NORTHWRIT_SHIELD_MATTER_ID: matterA.id,
                NORTHWRIT_SHIELD_DOCUMENT_VERSIONS: versions,
            }),
        });
        evidence.status = 'passed';
        return;
    }
    await check('DOCX staged upload and actual worker processing',async()=>{
        bytes1=await docx(['northwritneedle original agreement: the notice period is 30 days.',
            'The minimum insurance coverage is set out in the Insurance Schedule.']);
        const uploaded=await upload(a,'Synthetic-Agreement.docx',bytes1,{scope:'project',project_id:matterA.id});
        source=uploaded.file.result;assert(source&&source.id,'Document result missing');
        const versions=await call(a,`/single-documents/${source.id}/versions`);version1=versions.current_version_id;assert(version1);
        evidence.processing={docx:'completed'};
    });
    await check('download admission, DOCX bytes and cross-organization denial',async()=>{
        await call(b,`/single-documents/${source.id}`,undefined,'GET',[403,404]);
        await call(b,`/single-documents/${source.id}/url`,undefined,'GET',[404]);
        const link=await call(a,`/single-documents/${source.id}/url?version_id=${version1}`);
        const response=await fetch(link.url);assert(response.ok);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes1);
        await call(b,'/upload-sessions',{purpose:'document_create',destination:{scope:'project',project_id:matterA.id},files:[{client_id:'denied',filename:'Denied.docx',size_bytes:bytes1.length}]},'POST',[404,403]);
    });
    await check('new document version preserves original version bytes',async()=>{
        const bytes2=await docx('northwritneedle executed amendment: the notice period replaces the original term and is 47 days.');
        await upload(a,'Synthetic-Agreement.docx',bytes2,{document_id:source.id},'document_version_create');
        const versions=await call(a,`/single-documents/${source.id}/versions`);version2=versions.current_version_id;assert.notEqual(versions.current_version_id,version1);assert.equal(versions.versions.length,2);
        for(const [id,bytes]of[[version1,bytes1],[versions.current_version_id,bytes2]]){
            const link=await call(a,`/single-documents/${source.id}/url?version_id=${id}`);const response=await fetch(link.url);assert(response.ok);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
        }
    });
    await check('valid PDF processing and same-organization matter binding',async()=>{
        const stream='BT /F1 12 Tf 72 720 Td (crossmatterpdfmarker synthetic PDF source) Tj ET';
        const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
        let pdf='%PDF-1.4\n'; const offsets=[0];
        for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${objects[i]}\nendobj\n`;}
        const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
        for(const offset of offsets.slice(1))pdf+=String(offset).padStart(10,'0')+' 00000 n \n';
        pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
        const bytes=Buffer.from(pdf);
        const uploaded=await upload(a,'Synthetic-Source.pdf',bytes,{scope:'project',project_id:otherMatter.id});pdfSource=uploaded.file.result;
        assert(pdfSource.id);evidence.processing.pdf='completed';
        await call(a,`/projects/${matterA.id}/documents/${pdfSource.id}`,{filename:'Wrong-matter.pdf'},'PATCH',[403,404]);
        const document=await call(a,`/single-documents/${pdfSource.id}`);assert.equal(document.filename,'Synthetic-Source.pdf');
        const link=await call(a,`/single-documents/${pdfSource.id}/url`);const response=await fetch(link.url);assert(response.ok);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
    });
    await check('real indexed source-text search and denied actor visibility',async()=>{
        const params={p_user_id:a.id,p_user_email:a.email,p_workspace:orgA.id,p_scope:'project',p_query:'northwritneedle',p_project_id:matterA.id,p_document_id:null,p_version_id:null,p_limit:10,p_offset:0};
        const found=await until('source-text index',async()=>{const result=await rest('/rpc/find_document_text',params);return result.matches?.some(item=>item.document_id===source.id)?result:false;},90000);
        assert(found.matches.every(item=>item.document_id===source.id&&item.version_id===version2));
        const historical=await rest('/rpc/find_document_text',{...params,p_scope:'document',p_document_id:source.id,p_version_id:version1});
        assert(historical.matches.some(item=>item.version_id===version1));
        const other=await rest('/rpc/find_document_text',{...params,p_query:'crossmatterpdfmarker'});assert.equal(other.matches.length,0);
        const denied=await rest('/rpc/find_document_text',{...params,p_user_id:b.id,p_user_email:b.email});assert.equal(denied.matches.length,0);
        await request(gatewayUrl+'/rest/v1','/rpc/find_document_text',a.token,params,'POST',[401,403,404]);
    });
    await check('invalid PDF remains an explicit failed upload',async()=>{
        const invalid=await upload(a,'Invalid.pdf',Buffer.from('synthetic invalid PDF bytes'),{scope:'project',project_id:matterA.id},'document_create','error');
        assert.equal(invalid.file.error_code,'invalid_pdf_file');assert.equal(invalid.file.result,null);
    });
    await check('model catalogue has no configured inference model',async()=>{
        const models=await call(a,'/models/configured');assert.equal(Array.isArray(models)?models.length:models.models.length,0);
    });
    if(workProducts) {
        let draft, firstVersion, secondDraftVersion, currentDraftVersion, initial;
        const revisedBody = 'Updated draft. The operative notice period is 30 days. The agreement requires at least $2 million in insurance coverage.';
        const base=`/projects/${matterA.id}/work-products`;
        const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
        await check('saved draft provenance, idempotency, conflicts and restoration',async()=>{
            initial={request_id:crypto.randomUUID(),expected_version_id:null,title:'Synthetic work product',body:'Original draft <text> & analysis. The notice period is 30 days.',scope:'Synthetic contract scope',assumptions:'No legal advice; synthetic data',sources:[{document_id:source.id,version_id:version1,content_sha256:hash(bytes1),locator:'Opening paragraph'}]};
            draft=await call(a,base,initial);firstVersion=draft.version.id;
            assert.equal(draft.version.revision,1);assert.equal(draft.version.created_by,a.id);assert.equal(draft.version.sources[0].filename,'Synthetic-Agreement.docx');
            const duplicate=await call(a,base,initial);assert.equal(duplicate.work_product.id,draft.work_product.id);assert.equal(duplicate.idempotent,true);
            const claimPath=`${base}/${draft.work_product.id}/versions/${firstVersion}/claim-review`;
            const claimRequest={id:crypto.randomUUID(),claim:'The notice period is 30 days',state:'verified',rationale:'The original synthetic agreement states the term.',evidence:{source_index:0,excerpt:'the notice period is 30 days.'}};
            await call(a,claimPath,{...claimRequest,evidence:{source_index:0,excerpt:'the notice period is 90 days.'}},'POST',[409]);
            const verified=await call(a,claimPath,claimRequest);
            assert.equal(verified.items[0].evidence_status,'current');
            assert.equal(verified.items[0].claim_context,'The notice period is 30 days.');
            assert.deepEqual(await call(a,claimPath,claimRequest),verified);
            await call(b,claimPath,undefined,'GET',[404]);
            await check('an unrelated upload preserves the current claim assessment', async () => {
                await upload(a, 'Unrelated-Calendar.docx', await docx('Synthetic planning calendar.'),
                    { scope: 'project', project_id: matterA.id });
                assert.deepEqual(await call(a, claimPath), verified);
            });
            const response=await fetch((await call(a,`/single-documents/${source.id}/url?version_id=${version2}`)).url);const currentBytes=Buffer.from(await response.arrayBuffer());
            const update={...initial,request_id:crypto.randomUUID(),expected_version_id:firstVersion,body:revisedBody,sources:[{document_id:source.id,version_id:version2,content_sha256:hash(currentBytes),locator:'Current opening'}]};
            const revised=await call(a,`${base}/${draft.work_product.id}/versions`,update);secondDraftVersion=revised.version.id;assert.equal(revised.version.revision,2);assert.equal(revised.version.based_on_version_id,firstVersion);
            assert.equal((await call(a,claimPath)).items[0].evidence_status,'historical');
            const successorClaimPath=`${base}/${draft.work_product.id}/versions/${secondDraftVersion}/claim-review`;
            assert.deepEqual((await call(a,successorClaimPath)).items,[]);
            await check('contract reviewer labels persist and viewer access respects Matter permissions', async () => {
                const contradicted = {
                    id: crypto.randomUUID(), claim: 'The operative notice period is 30 days.',
                    state: 'contradicted', rationale: 'The executed amendment replaces the original term.',
                    evidence: { source_index: 0, excerpt: 'the notice period replaces the original term and is 47 days.' },
                };
                const unverified = {
                    id: crypto.randomUUID(), claim: 'The agreement requires at least $2 million in insurance coverage.',
                    state: 'unverified', rationale: 'The draft cites no passage establishing the insurance amount.', evidence: null,
                };
                await call(a, successorClaimPath, { ...unverified, state: 'verified' }, 'POST', [400]);
                const contradictedResponse = await call(a, successorClaimPath, contradicted);
                assert.equal(contradictedResponse.items[0].state, 'contradicted');
                assert.equal(contradictedResponse.items[0].excerpt, contradicted.evidence.excerpt);
                const unverifiedResponse = await call(a, successorClaimPath, unverified);
                const saved = unverifiedResponse.items.find(item => item.id === unverified.id);
                assert.equal(saved.state, 'unverified');
                assert.equal(saved.excerpt, null);
                assert.equal(saved.source_index, null);

                await rest('/org_members', { org_id: orgA.id, user_id: b.id, role: 'member' });
                const accessPath = `/projects/${matterA.id}/access`;
                await call(a, accessPath, { email: b.email, role: 'viewer' });
                const viewerReview = await call(b, successorClaimPath);
                assert.equal(viewerReview.can_record, false);
                assert.deepEqual(viewerReview.items, unverifiedResponse.items);
                await call(b, successorClaimPath, { ...unverified, id: crypto.randomUUID() }, 'POST', [403]);
                await call(a, `${accessPath}/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
                await call(b, successorClaimPath, undefined, 'GET', [404]);
            });
            await check('named missing insurance schedule stays unavailable while contract evidence remains readable', async () => {
                const missing = {
                    id: crypto.randomUUID(), claim: 'The agreement requires at least $2 million in insurance coverage.',
                    state: 'unverified', rationale: 'The contract references the schedule, but it is absent from this review.',
                    evidence: null, missing_source: 'Insurance Schedule',
                };
                await call(a, successorClaimPath, { ...missing, state: 'verified' }, 'POST', [400]);
                await call(a, successorClaimPath, { ...missing, evidence: claimRequest.evidence }, 'POST', [400]);
                const result = await call(a, successorClaimPath, missing);
                const row = result.items.find(entry => entry.id === missing.id);
                assert.equal(row.evidence_status, 'unavailable');
                assert.equal(row.missing_source, missing.missing_source);
                assert.equal(row.claim, missing.claim);
                assert(!Object.hasOwn(row, 'excerpt'));
                assert(result.items.some(entry => entry.state === 'contradicted' && entry.excerpt.includes('47 days')));
                assert.deepEqual(await call(a, successorClaimPath, missing), result);
                await call(a, successorClaimPath, { ...missing, missing_source: 'Another schedule' }, 'POST', [409]);
                assert.deepEqual(await call(a, successorClaimPath), result);
                const original = await call(a, `/single-documents/${source.id}/url?version_id=${version1}`);
                const download = await fetch(original.url);
                assert.equal(download.status, 200);
                assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes1);
            });
            await check('in-flight contract assessment fails when indexed source evidence changes', async () => {
                const blocker = spawn('docker', ['exec', '-i', db, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
                    { stdio: ['pipe', 'pipe', 'pipe'] });
                const closed = new Promise((resolve, reject) => {
                    blocker.once('error', reject);
                    blocker.once('close', resolve);
                });
                let output = '';
                blocker.stdout.on('data', chunk => { output += chunk; });
                const original = await call(a, successorClaimPath);
                const request = {
                    id: crypto.randomUUID(), claim: 'The operative notice period is 30 days.', state: 'contradicted',
                    rationale: 'The amendment replaced the notice term.',
                    evidence: { source_index: 0, excerpt: 'the notice period replaces the original term and is 47 days.' },
                };
                try {
                    // Hold the index row lock so the save cannot finish passage validation.
                    blocker.stdin.write(`create temporary table prior_claim_text as select * from public.document_version_texts where version_id='${version2}';
                        begin;
                        update public.document_version_texts set status='pending', text_content=null where version_id='${version2}';
                        select 'claim_text_locked';\n`);
                    await until('transaction holds claim source lock', () => output.includes('claim_text_locked'), 10000);
                    const outcome = call(a, successorClaimPath, request, 'POST', [409]).then(() => null, error => error);
                    await until('assessment waits on an indexed source row', () => docker([
                        'exec', db, 'psql', '-XqAt', '-U', 'postgres', '-c',
                        "select exists(select 1 from pg_stat_activity where wait_event_type='Lock' and query like '%review_work_product_claims%');",
                    ]).trim() === 't', 15000);
                    blocker.stdin.write("commit; select 'claim_text_changed';\n");
                    await until('indexed evidence change commits', () => output.includes('claim_text_changed'), 10000);
                    const error = await outcome;
                    if (error) throw error;
                    const history = await call(a, successorClaimPath);
                    assert.deepEqual(history.items.map(entry => entry.id), original.items.map(entry => entry.id));
                    assert(history.items.some(entry => entry.state === 'contradicted' && entry.evidence_status === 'unavailable'));
                    blocker.stdin.write("update public.document_version_texts t set status=p.status,text_content=p.text_content from prior_claim_text p where t.version_id=p.version_id; select 'claim_text_restored';\n");
                    await until('indexed evidence fixture restored', () => output.includes('claim_text_restored'), 10000);
                    assert.deepEqual(await call(a, successorClaimPath), original);
                } finally {
                    blocker.stdin.end('rollback;\n');
                    await closed;
                }
            });
            await call(a,`${base}/${draft.work_product.id}/versions`,{...update,request_id:crypto.randomUUID()},'POST',[409]);
            const retry=await call(a,base,initial);assert.equal(retry.version.id,firstVersion);assert.equal(retry.work_product.current_version_id,secondDraftVersion);
            const history=await call(a,`${base}/${draft.work_product.id}/versions`);assert.equal(history.versions.length,2);assert.deepEqual(history.versions.map(v=>v.revision),[2,1]);
            const old=await call(a,`${base}/${draft.work_product.id}/versions/${firstVersion}`);assert.equal(old.version.body,initial.body);assert.equal(old.version.sources[0].version_id,version1);
            const reviewPath=`${base}/${draft.work_product.id}/versions/${secondDraftVersion}/source-review`;
            const beforeReview=await call(a,reviewPath);
            assert.deepEqual(beforeReview.replacements,[]);
            assert.equal(beforeReview.previous_sources[0].version_id,version1);
            assert.equal(beforeReview.replacement_sources[0].version_id,version2);
            const link={previous_index:0,replacement_index:0,rationale:'The executed amendment replaces the 30-day notice term with 47 days.'};
            await call(b,reviewPath,undefined,'GET',[404]);
            await call(a,reviewPath,{...link,replacement_index:1},'POST',[409]);
            const confirmed=await call(a,reviewPath,link);
            assert.equal(confirmed.replacements[0].rationale,link.rationale);
            const superseded=(await call(a,claimPath)).items[0];
            assert.equal(superseded.evidence_status,'superseded');
            assert.equal(superseded.state,'verified');
            assert.equal(superseded.id,claimRequest.id);
            assert.deepEqual(await call(a,reviewPath,link),confirmed);
            await call(a,reviewPath,{...link,rationale:'Do not overwrite the original decision.'},'POST',[409]);
            const restored=await call(a,`${base}/${draft.work_product.id}/versions`,{...initial,request_id:crypto.randomUUID(),expected_version_id:secondDraftVersion});currentDraftVersion=restored.version.id;assert.equal(restored.version.revision,3);assert.equal(restored.version.body,initial.body);assert.equal(restored.version.based_on_version_id,secondDraftVersion);
            const historicalReview=await call(a,reviewPath);
            assert.equal(historicalReview.can_record,false);
            assert.deepEqual(historicalReview.replacements,confirmed.replacements);
            const successorReview=await call(a,`${base}/${draft.work_product.id}/versions/${currentDraftVersion}/source-review`);
            assert.deepEqual(successorReview.replacements,[]);
            const oldAgain=await call(a,`${base}/${draft.work_product.id}/versions/${firstVersion}`);
            assert.deepEqual(oldAgain.version,old.version);
            const unchanged=await call(a,`${base}/${draft.work_product.id}/versions/${secondDraftVersion}`);assert.equal(unchanged.version.body,revisedBody);
            await call(b,base,undefined,'GET',[404]);
            await call(b,base,initial,'POST',[404]);
            await call(a,`/projects/not-a-uuid/work-products`,undefined,'GET',[400]);
            const pdf=await call(a,`/single-documents/${pdfSource.id}`);
            await call(a,base,{...initial,request_id:crypto.randomUUID(),sources:[{document_id:pdf.id,version_id:pdf.current_version_id,content_sha256:pdf.content_sha256}]},'POST',[409]);
        });
        await check('notice report evidence is atomic, private and bound to its selected inputs', async () => {
            const matter = await call(a, '/projects', { name: 'Synthetic notice report evidence', memory_enabled: false });
            const destination = { scope: 'project', project_id: matter.id };
            const originalQuote = 'The notice period is 30 days.';
            const amendmentQuote = 'Executed amendment: replace the original notice clause with 47 days.';
            const bytes = await docx(originalQuote);
            const documentId = (await upload(a, 'Notice-Agreement.docx', bytes, destination)).file.result.id;
            const agreement = await call(a, `/single-documents/${documentId}`);
            const amendmentBytes = await docx(amendmentQuote);
            await upload(a, 'Notice-Amendment.docx', amendmentBytes, { document_id: documentId }, 'document_version_create');
            const amended = await call(a, `/single-documents/${documentId}`);
            const pins = [agreement, amended].map(doc => ({
                document_id: doc.id, version_id: doc.current_version_id, content_sha256: doc.content_sha256,
            }));
            for (const pin of pins) await until('notice source text ready', async () => {
                const text = await rest('/rpc/read_document_text', {
                    p_user_id: a.id, p_user_email: a.email, p_document_id: documentId, p_version_id: pin.version_id,
                });
                return text?.status === 'ready';
            }, 90000);
            const book = await call(a, '/playbooks', { name: 'Synthetic notice approval evidence' });
            const playbookPath = `/playbooks/${book.id}`;
            const rules = [
                { id: 'notice', name: 'Notice', concept: 'Notice period ceiling', standard: { name: 'Standard', criteria: 'The notice period must not exceed 45 days.' } },
                { id: 'separate', name: 'Other issue', concept: 'A separate policy' },
            ];
            const updateRules = next => call(a, playbookPath, { content: { name: book.name, rules: next } }, 'PUT');
            await updateRules(rules);
            const drafts = `/projects/${matter.id}/work-products`;
            const origin = await call(a, drafts, { ...initial, request_id: crypto.randomUUID(), sources: pins });
            const reviewPath = `${drafts}/${origin.work_product.id}/versions/${origin.version.id}/notice-review`;
            const inputs = { playbook_id: book.id, rule_id: 'notice',
                original: { source_index: 0, excerpt: originalQuote },
                amendment: { source_index: 1, excerpt: amendmentQuote },
            };
            assert.equal((await call(a, `${drafts}/${origin.work_product.id}`)).notice_evidence_status, undefined);
            const preview = await call(a, reviewPath, inputs);
            assert.equal(preview.excess_days, 2);
            await check('private contract preparation, changed evidence, expiry, retry, stop and concurrent save', async () => {
                const runs = reviewPath.replace(/notice-review$/, 'notice-runs');
                const intake = {
                    goal: 'check_notice_ceiling', output: 'private_report', project_id: matter.id,
                    product_id: origin.work_product.id, version_id: origin.version.id, rule_sha256: preview.rule.snapshot_sha256,
                    original_version_id: pins[0].version_id, amendment_version_id: pins[1].version_id,
                };
                const direct = { request_id: crypto.randomUUID(), scope: inputs, preview_sha256: preview.preview_sha256 };
                const start = { ...direct, intake };
                for (const [change, status] of [
                    [{ project_id: crypto.randomUUID() }, 409], [{ product_id: crypto.randomUUID() }, 409],
                    [{ version_id: crypto.randomUUID() }, 409], [{ original_version_id: pins[1].version_id }, 409],
                    [{ rule_sha256: '0'.repeat(64) }, 409], [{ output: 'publish' }, 400], [{ agent: 'external' }, 400],
                ]) await call(a, runs, { ...start, intake: { ...intake, ...change } }, 'POST', [status]);
                assert.deepEqual(await call(a, runs), []);
                await call(a, runs, { ...start, scope: { ...inputs, save: {} } }, 'POST', [400]);
                await call(a, runs, { ...start, preview_sha256: '0'.repeat(64) }, 'POST', [409]);
                await stopWorker();
                const [run, duplicate] = await Promise.all([call(a, runs, start), call(a, runs, start)]);
                assert.equal(run.id, duplicate.id);
                assert.equal(run.status, 'queued');
                assert.deepEqual(run.handoff, { coordinator: 'master@1', evidence: 'evidence-review@1',
                    review: 'contract-review@1', drafting: 'work-product-drafting@1', skill: 'notice-report@1' });
                assert.equal(run.events[0].event, 'delegated');
                await call(a, runs, direct, 'POST', [409]);
                // Simulate two workers losing their leases. Only the real worker's final claim may publish.
                sql(`do $$ declare j public.db_jobs%rowtype; previous public.db_jobs%rowtype;
                    begin
                      select * into strict previous from public.claim_db_job(
                        (select job_id from public.agent_runs where id='${run.id}'));
                      if previous.payload <> '{}'::jsonb then raise exception 'unexpected notice payload'; end if;
                      update public.db_jobs set claimed_at=now()-interval '11 minutes' where id=previous.id;
                      select * into strict j from public.claim_db_job(previous.id);
                      perform public.prepare_notice_run(previous.id,previous.attempts,previous.claimed_at,
                        jsonb_build_object('request_id','${run.id}','body','late result'));
                      if (select status from public.agent_runs where id='${run.id}') <> 'running'
                        then raise exception 'late notice result was published'; end if;
                      update public.db_jobs set claimed_at=now()-interval '11 minutes' where id=j.id;
                    end; $$;`);
                await startWorker();
                assert.deepEqual((await call(a, runs)).map(r => r.id), [run.id]);
                const path = runs + '/' + run.id;
                const decide = (body, expected) => call(a, path + '/decisions', body, 'POST', expected);
                await call(a, `/projects/${matter.id}/access`, { email: b.email, role: 'editor' });
                await call(b, path, undefined, 'GET', [404]);
                assert.deepEqual(await call(b, runs), []);
                await call(b, path + '/decisions', { action: 'cancel', revision: 1 }, 'POST', [404]);
                await call(a, `/projects/${matter.id}/access/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
                const prepared = () => until('private contract report', async () => {
                    const r = await call(a, path);
                    assert(['queued','running','review'].includes(r.status), 'unexpected report state ' + r.status);
                    return r.status === 'review' && r;
                }, 30000);
                const first = await prepared();
                assert.deepEqual(first.events.filter(e => e.event === 'checking').map(e => e.attempt), [1, 2, 3]);
                assert(first.report.includes(preview.proposed_wording));
                assert.equal(first.report_id, null);
                assert.deepEqual(first.finding, preview);
                const save = r => ({ action: 'save', revision: r.revision, checkpoint: r.checkpoint });
                await decide({ ...save(first), report: 'override' }, [400]);
                await updateRules([{ ...rules[0], standard: { ...rules[0].standard, criteria: 'The notice period must not exceed 46 days.' } }]);
                const hidden = await call(a, path);
                assert.equal(hidden.current_scope, false);
                assert.equal(hidden.report, null);
                assert.equal(hidden.finding, null);
                assert.equal((await decide(save(first))).status, 'partial');
                await decide({ action: 'retry', revision: 1 }, [409]);
                await updateRules(rules);
                await decide({ action: 'retry', revision: 1 });
                const second = await prepared();
                assert.equal(second.revision, 2);
                sql(`update public.agent_runs set review_until=now()-interval '1 minute' where id='${run.id}'`);
                const expired = await call(a, path);
                assert.equal(expired.expired, true);
                assert.equal(expired.report, null);
                assert.equal(expired.finding, null);
                assert.equal(expired.checkpoint, null);
                assert.equal((await decide(save(second))).events.at(-1).event, 'expired');
                await decide({ action: 'retry', revision: 2 });
                const final = await prepared();
                await decide(save(first), [409]);
                await decide({ ...save(first), revision: 3 }, [409]);
                const [saved, replay] = await Promise.all([decide(save(final)), decide(save(final))]);
                assert.equal(saved.status, 'completed');
                assert.equal(saved.report_id, replay.report_id);
                assert.equal(replay.events.filter(e => e.event === 'saved').length, 1);
                const report = await call(a, drafts + '/' + saved.report_id);
                assert.equal(report.version.id, run.id);
                assert.equal(report.version.body, final.report);
                assert.deepEqual(replay.handoff, run.handoff);
                assert.equal(replay.events.filter(e => e.event === 'delegated').length, 1);
                const other = await call(a, runs, { ...direct, request_id: crypto.randomUUID() });
                assert.equal(other.handoff, null);
                assert.equal(other.events[0].event, 'confirmed');
                const stop = runs + '/' + other.id + '/decisions';
                assert.equal((await call(a, stop, { action: 'cancel', revision: 1 })).status, 'cancelled');
                await call(a, stop, save(first), 'POST', [409]);
            });
            const requestId = crypto.randomUUID();
            const submission = { ...inputs, save: { request_id: requestId, preview_sha256: preview.preview_sha256 } };
            const report = (await call(a, reviewPath, submission)).saved;
            assert.equal(report.idempotent, false);
            assert.equal((await call(a, reviewPath, submission)).saved.idempotent, true);
            const reportPath = `${drafts}/${report.work_product.id}`;
            assert.equal((await call(a, reportPath)).notice_evidence_status, 'current');
            const checkSnapshot = `select origin_version_id, snapshot from public.work_product_notice_evidence where version_id='${requestId}'`;
            const evidence = JSON.parse(docker(['exec',db,'psql','-XqAt','-U','postgres','-c',`select row_to_json(r) from (${checkSnapshot}) r`]));
            assert.equal(evidence.origin_version_id, origin.version.id);
            assert.equal(evidence.snapshot.rule_sha256, preview.rule.snapshot_sha256);
            assert.equal(evidence.snapshot.playbook_id, book.id);
            assert.deepEqual(evidence.snapshot.sources.map(ref => ref.version_id).sort(),pins.map(ref => ref.version_id).sort());
            assert(evidence.snapshot.sources.every(ref => ref.head_version_id === amended.current_version_id && ref.text_revision));
            await request(gatewayUrl+'/rest/v1','/work_product_notice_evidence',a.token,undefined,'GET',[401,403]);
            await call(b, reportPath, undefined, 'GET', [404]);
            await call(a, `/projects/${matter.id}/access`, { email: b.email, role: 'viewer' });
            assert.equal((await call(b, reportPath)).notice_evidence_status, 'current');
            await call(b, reviewPath, inputs, 'POST', [403]);
            const reviewerPath = `${drafts}/reviewer`;
            const revisionReview = id => `${reportPath}/versions/${id}/review`;
            const firstReviewPath = revisionReview(report.version.id);
            const transition = (action, event, reason) => ({ action, expected_event_id: event,
                request_id: crypto.randomUUID(), ...(reason ? { reason } : {}) });
            await call(b,reviewerPath,undefined,'GET',[403]);
            await call(a,reviewerPath,{email:b.email},'POST',[400]);
            await call(a,reviewerPath,{email:a.email});
            const initialReview = (await call(a,firstReviewPath)).review;
            assert.equal(initialReview.state,'draft');
            const submitted = (await call(a,firstReviewPath,transition('submit',null))).review;
            assert.equal(submitted.state,'in_review');
            await call(a,firstReviewPath,transition('approve',submitted.event_id),'POST',[403]);
            await call(a,`/projects/${matter.id}/access`,{email:b.email,role:'editor'});
            await call(b,firstReviewPath,transition('approve',submitted.event_id),'POST',[403]);
            assert.equal((await call(a,reviewerPath,{email:b.email})).reviewer.email,b.email);
            const changes = (await call(b,firstReviewPath,transition('request_changes',submitted.event_id,
                'Clarify that insurance evidence is still outstanding.'))).review;
            assert.equal(changes.state,'changes_requested');
            const next = await call(a,`${reportPath}/versions`,{
                request_id:crypto.randomUUID(),expected_version_id:report.version.id,title:report.version.title,
                body:report.version.body+'\n\nInsurance evidence remains outstanding.',
                scope:report.version.scope,assumptions:report.version.assumptions,sources:pins,
            });
            assert.equal(next.notice_evidence_status,'current');
            assert.equal((await call(a,firstReviewPath)).review.is_current,false);
            await call(b,firstReviewPath,transition('approve',changes.event_id),'POST',[409]);
            const nextReviewPath = revisionReview(next.version.id);
            assert.equal((await call(a,nextReviewPath)).review.state,'draft');
            await call(b,nextReviewPath,transition('approve',null),'POST',[409]);
            const secondSubmission = (await call(a,nextReviewPath,transition('submit',null))).review;
            await call(a,reviewerPath,undefined,'DELETE');
            await call(b,nextReviewPath,transition('approve',secondSubmission.event_id),'POST',[403]);
            await call(a,reviewerPath,{email:b.email});
            await call(a,`/projects/${matter.id}/access`,{email:b.email,role:'viewer'});
            await call(b,nextReviewPath,transition('approve',secondSubmission.event_id),'POST',[403]);
            await call(a,`/projects/${matter.id}/access`,{email:b.email,role:'editor'});
            const decision = transition('approve',secondSubmission.event_id);
            const approval = (await call(b,nextReviewPath,decision)).review;
            assert.equal(approval.state,'approved');
            assert.equal(approval.can_export,true);
            assert.deepEqual((await call(b,nextReviewPath,decision)).review,approval);
            await request(gatewayUrl+'/rest/v1','/work_product_review_events',b.token,undefined,'GET',[401,403]);
            const exportPath = (version, event) => `${reportPath}/versions/${version}/approved-export?approval_id=${event}`;
            const approveExport = (who,event) => fetch(apiUrl+exportPath(next.version.id,event),{
                method:'POST',headers:{Authorization:`Bearer ${who.token}`},signal:AbortSignal.timeout(30000),
            });
            const approvedFile = async (who,event) => {
                const response=await approveExport(who,event);
                assert.equal(response.status,200);
                assert.match(response.headers.get('content-disposition'),/approved r2\.docx/);
                assert.equal(response.headers.get('cache-control'),'private, no-store');
                return Buffer.from(await response.arrayBuffer());
            };
            const rejectedExport = async (response,status) => {
                assert.equal(response.status,status);
                assert.equal(response.headers.get('content-disposition'),null);
                assert.match(response.headers.get('content-type'),/json/);
                if(status===409) assert.equal((await response.json()).code,'approval_stale');
            };
            const exportViewer=await account('synthetic-export-viewer');
            await rejectedExport(await approveExport(exportViewer,approval.event_id),404);
            await call(a,`/projects/${matter.id}/access`,{email:exportViewer.email,role:'viewer'});
            await rejectedExport(await approveExport(a,submitted.event_id),409);
            await rejectedExport(await fetch(apiUrl+exportPath(report.version.id,approval.event_id),{
                method:'POST',headers:{Authorization:`Bearer ${a.token}`},signal:AbortSignal.timeout(30000),
            }),409);
            const bytesApproved = await approvedFile(exportViewer,approval.event_id);
            const JSZip=require(path.join(repo,'apps/api/node_modules/jszip'));
            const approvedXml=await (await JSZip.loadAsync(bytesApproved)).file('word/document.xml').async('string');
            for(const marker of ['APPROVED WORK PRODUCT','Insurance evidence remains outstanding.',approval.event_id,next.version.id,
                approval.events[0].actor_label, 'Evidence SHA-256', pins[0].version_id, pins[1].content_sha256, 'Limitations'])
                assert(approvedXml.includes(marker),`Approved DOCX missing ${marker}`);
            assert(!approvedXml.includes('DRAFT — NOT APPROVED'));
            const exportRow = JSON.parse(docker(['exec',db,'psql','-XqAt','-U','postgres','-c',
                `select row_to_json(e) from public.work_product_approved_exports e where version_id='${next.version.id}'`]));
            assert.equal(exportRow.file_sha256,hash(bytesApproved));
            assert.equal(exportRow.approval_id,approval.event_id);
            assert.equal(exportRow.exported_by,exportViewer.id);
            assert(approvedXml.includes(exportRow.evidence_sha256));
            await request(gatewayUrl+'/rest/v1','/work_product_approved_exports',exportViewer.token,undefined,'GET',[401,403]);
            await call(a,`/projects/${matter.id}/access`,{email:b.email,role:'viewer'});
            assert.equal((await call(a,nextReviewPath)).review.can_export,false);
            await rejectedExport(await approveExport(a,approval.event_id),409);
            await call(a,`/projects/${matter.id}/access`,{email:b.email,role:'editor'});
            await upload(a, 'Unrelated-Notice-Calendar.docx', await docx('Unrelated calendar.'), destination);
            await updateRules([rules[0], { ...rules[1], concept: 'Revised unrelated policy' }]);
            assert.equal((await call(b, reportPath)).notice_evidence_status, 'current');
            assert.equal((await call(a,nextReviewPath)).review.state,'approved');
            await approvedFile(a,approval.event_id);
            const changed = { ...rules[0], standard: { ...rules[0].standard, criteria: 'The notice period must not exceed 46 days.' } };
            await check('approved DOCX finalization denies in-flight evidence and access changes without delivering bytes', async () => {
                const signature='(uuid,uuid,uuid,uuid,text,uuid,text,text)';
                const countExports=()=>docker(['exec',db,'psql','-XqAt','-U','postgres','-c',
                    `select count(*) from public.work_product_approved_exports where version_id='${next.version.id}'`]).trim();
                // Test-only barrier on this disposable database. Both phases
                // still call the candidate's unmodified authorization logic.
                sql(`alter function public.authorize_work_product_approved_export${signature} rename to test_export_candidate;
                    create function public.authorize_work_product_approved_export(
                      p_project_id uuid,p_product_id uuid,p_version_id uuid,p_actor_id uuid,p_actor_email text,
                      p_approval_id uuid,p_evidence_sha256 text,p_file_sha256 text
                    ) returns jsonb language plpgsql set search_path=public,pg_temp as $$
                    begin
                      if p_file_sha256 is not null and p_version_id='${next.version.id}' then
                        perform pg_advisory_xact_lock(871117);
                      end if;
                      return public.test_export_candidate(p_project_id,p_product_id,p_version_id,p_actor_id,p_actor_email,
                        p_approval_id,p_evidence_sha256,p_file_sha256);
                    end;
                    $$;
                    revoke all on function public.authorize_work_product_approved_export${signature} from public,anon,authenticated;
                    grant execute on function public.authorize_work_product_approved_export${signature} to service_role;`);
                async function race(who, event, mutate, status) {
                    const blocker=spawn('docker',['exec','-i',db,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U','postgres'],
                        {stdio:['pipe','pipe','ignore']});
                    const closed=new Promise((resolve,reject)=>{blocker.once('close',resolve);blocker.once('error',reject);});
                    let output='';
                    blocker.stdout.on('data',chunk=>{output+=chunk;});
                    try {
                        const before=countExports();
                        blocker.stdin.write("begin; select pg_advisory_xact_lock(871117); select 'export_gate_held';\n");
                        await until('export test gate held',()=>output.includes('export_gate_held'),10000);
                        const outcome=approveExport(who,event).then(response=>({response}),error=>({error}));
                        await until('rendered export waiting at finalization',()=>docker(['exec',db,'psql','-XqAt','-U','postgres','-c',
                            "select exists(select 1 from pg_stat_activity where wait_event='advisory' and query like '%authorize_work_product_approved_export%');"]).trim()==='t',15000);
                        await mutate();
                        blocker.stdin.end('commit;\n');
                        const result=await outcome;
                        if(result.error) throw result.error;
                        await rejectedExport(result.response,status);
                        assert.equal(countExports(),before);
                    } finally {
                        if(!blocker.stdin.writableEnded) blocker.stdin.end('rollback;\n');
                        await closed;
                    }
                }
                try {
                    await race(exportViewer,approval.event_id,
                        ()=>call(a,`/projects/${matter.id}/access/${encodeURIComponent(exportViewer.email)}`,undefined,'DELETE'),404);
                    await race(a,approval.event_id,()=>updateRules([changed,rules[1]]),409);
                } finally {
                    sql(`drop function public.authorize_work_product_approved_export${signature};
                        alter function public.test_export_candidate${signature} rename to authorize_work_product_approved_export;`);
                }
            });
            assert.equal((await call(b, reportPath)).notice_evidence_status, 'changed_or_unavailable');
            const invalidated = (await call(b,nextReviewPath)).review;
            assert.equal(invalidated.state,'in_review');
            assert.equal(invalidated.evidence_current,false);
            assert.deepEqual(invalidated.events.map(event=>event.action),['invalidated_evidence','approve','submit']);
            await call(b,nextReviewPath,transition('approve',invalidated.event_id),'POST',[409]);
            await call(a, reviewPath, submission, 'POST', [409]);
            await updateRules(rules);
            assert.equal((await call(a, reportPath)).notice_evidence_status, 'current');
            assert.equal((await call(a,nextReviewPath)).review.state,'in_review');
            const reapproval=(await call(b,nextReviewPath,transition('approve',invalidated.event_id))).review;
            assert.equal(reapproval.state,'approved');
            await rejectedExport(await approveExport(a,approval.event_id),409);
            await call(a,reviewerPath,undefined,'DELETE');
            const removed=(await call(a,nextReviewPath)).review;
            assert.equal(removed.state,'in_review');
            assert.equal(removed.events[0].action,'invalidated_authority');
            await call(a,reviewerPath,{email:b.email});
            await rejectedExport(await approveExport(a,reapproval.event_id),409);
            const reassigned=(await call(b,nextReviewPath,transition('approve',removed.event_id))).review;
            assert.equal(reassigned.state,'approved');
            await approvedFile(a,reassigned.event_id);

            // A new head invalidates the report evidence even though both
            // previously cited versions remain readable at the original digest.
            await upload(a, 'Notice-Followup.docx', await docx('The notice period is 50 days.'), { document_id: documentId }, 'document_version_create');
            const stale = await call(a, reportPath);
            assert.equal(stale.evidence_status, 'current');
            assert.equal(stale.notice_evidence_status, 'changed_or_unavailable');
            assert.equal(stale.version.body, next.version.body);
            assert.equal((await call(a,nextReviewPath)).review.events[0].action,'invalidated_evidence');
            const staleRpcId = crypto.randomUUID();
            await request(gatewayUrl+'/rest/v1','/rpc/save_work_product_notice_report',service,{
                p_project_id:matter.id,p_actor_id:a.id,p_actor_email:a.email,p_origin_product_id:origin.work_product.id,
                p_origin_version_id:origin.version.id,p_snapshot:evidence.snapshot,
                p_payload:{...initial,request_id:staleRpcId,sources:pins},
            },'POST',[400]);
            assert.equal(docker(['exec',db,'psql','-XqAt','-U','postgres','-c',
                `select count(*) from public.work_product_versions where id='${staleRpcId}'`]).trim(),'0');

            const updatedPreview = await call(a, reviewPath, inputs);
            const refreshed = (await call(a, reviewPath, { ...inputs,
                save: { request_id: crypto.randomUUID(), preview_sha256: updatedPreview.preview_sha256 },
            })).saved;
            const refreshedPath = `${drafts}/${refreshed.work_product.id}`;
            assert.equal((await call(a, refreshedPath)).notice_evidence_status, 'current');
            sql(`update public.document_version_texts set status='pending',text_content=null where version_id='${pins[0].version_id}';`);
            assert.equal((await call(a, refreshedPath)).notice_evidence_status, 'changed_or_unavailable');
        });
        const exported = async (who,project,id,version,expected=200) => {
            const response=await fetch(apiUrl+`/projects/${project}/work-products/${id}/versions/${version}/export`,{method:'POST',headers:{Authorization:`Bearer ${who.token}`}});
            assert.equal(response.status,expected,'Draft export status');return response;
        };
        await check('selected draft DOCX export includes scope, assumptions and exact source version',async()=>{
            const response=await exported(a,matterA.id,draft.work_product.id,firstVersion);assert(response.headers.get('content-disposition').includes('draft'));assert.equal(response.headers.get('cache-control'),'private, no-store');
            const JSZip=require(path.join(repo,'apps/api/node_modules/jszip'));const zip=await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()));const xml=await zip.file('word/document.xml').async('string');
            for(const marker of ['DRAFT — NOT APPROVED','Synthetic contract scope','No legal advice',version1,firstVersion,'Original draft &lt;text&gt; &amp; analysis'])assert(xml.includes(marker),`DOCX missing ${marker}`);
            assert.equal((await exported(b,matterA.id,draft.work_product.id,firstVersion,404)).status,404);
        });
        await check('changed evidence blocks historical export without rewriting saved history',async()=>{
            await upload(a,'Synthetic-Agreement.docx',await docx('Replacement bytes for old source version'),{document_id:source.id,version_id:version1,expected_content_sha256:hash(bytes1),generate_pdf:false},'document_version_replace');
            const old=await call(a,`${base}/${draft.work_product.id}/versions/${firstVersion}`);assert.equal(old.evidence_status,'changed_or_unavailable');assert.equal(old.version.body,initial.body);
            const stale=(await call(a,`${base}/${draft.work_product.id}/versions/${firstVersion}/claim-review`)).items[0];
            assert.equal(stale.evidence_status,'unavailable');
            for (const field of ['claim','claim_context','rationale','excerpt','source_index']) assert(!Object.hasOwn(stale,field));
            await call(a,`${base}/${draft.work_product.id}/versions/${secondDraftVersion}/source-review`,undefined,'GET',[409]);
            await exported(a,matterA.id,draft.work_product.id,firstVersion,409);
            await exported(a,matterA.id,draft.work_product.id,secondDraftVersion);
            await call(a,`${base}/${draft.work_product.id}/versions`,{...initial,request_id:crypto.randomUUID(),expected_version_id:currentDraftVersion},'POST',[409]);
        });
        await check('viewer can read/export drafts but cannot save, and revocation stops access',async()=>{
            const personal=await call(a,'/projects',{name:'Synthetic shared draft matter',memory_enabled:false});
            await call(a,`/projects/${personal.id}/access`,{email:b.email,role:'viewer'});
            const item=await call(a,`/projects/${personal.id}/work-products`,{...initial,request_id:crypto.randomUUID(),sources:[]});
            await call(b,`/projects/${personal.id}/work-products/${item.work_product.id}`);
            await exported(b,personal.id,item.work_product.id,item.version.id);
            await call(b,`/projects/${personal.id}/work-products`,{...initial,request_id:crypto.randomUUID(),sources:[]},'POST',[403]);
            await call(b,`/projects/${personal.id}/work-products/${item.work_product.id}/versions`,{...initial,request_id:crypto.randomUUID(),expected_version_id:item.version.id,sources:[]},'POST',[403]);
            await call(a,`/projects/${personal.id}/access/${encodeURIComponent(b.email)}`,undefined,'DELETE');
            await call(b,`/projects/${personal.id}/work-products/${item.work_product.id}`,undefined,'GET',[404]);
            await exported(b,personal.id,item.work_product.id,item.version.id,404);
            await call(a,`/projects/${personal.id}`,undefined,'DELETE');
            const removed=await rest(`/work_product_versions?work_product_id=eq.${item.work_product.id}`);assert.equal(removed.length,0);
        });
        await check('removed contract source is withheld while viewer retains Matter access', async () => {
            const personal = await call(a, '/projects', { name: 'Synthetic partial evidence matter', memory_enabled: false });
            await call(a, `/projects/${personal.id}/access`, { email: b.email, role: 'viewer' });
            const destination = { scope: 'project', project_id: personal.id };
            const excerpt = 'The notice period is 30 days.';
            const sourceBytes = await docx(excerpt);
            const remainingBytes = await docx('A separate clause remains available for review.');
            const removedDocument = (await upload(a, 'Removed-Notice.docx', sourceBytes, destination)).file.result;
            const remainingDocument = (await upload(a, 'Retained-Clause.docx', remainingBytes, destination)).file.result;
            await until('removed notice fixture indexed', async () => {
                const text = await rest('/rpc/read_document_text', { p_user_id: a.id, p_user_email: a.email,
                    p_document_id: removedDocument.id, p_version_id: removedDocument.current_version_id });
                return text?.status === 'ready';
            });
            const item = await call(a, `/projects/${personal.id}/work-products`, {
                ...initial, request_id: crypto.randomUUID(), body: excerpt,
                sources: [
                    { document_id: removedDocument.id, version_id: removedDocument.current_version_id, content_sha256: hash(sourceBytes), locator: 'Notice clause' },
                    { document_id: remainingDocument.id, version_id: remainingDocument.current_version_id, content_sha256: hash(remainingBytes), locator: 'Separate clause' },
                ],
            });
            const revisionPath = `/projects/${personal.id}/work-products/${item.work_product.id}/versions/${item.version.id}`;
            const claimPath = `${revisionPath}/claim-review`;
            const review = await call(a, claimPath, {
                id: crypto.randomUUID(), claim: excerpt, state: 'verified', rationale: 'The saved clause states the notice period.',
                evidence: { source_index: 0, excerpt },
            });
            assert.equal((await call(b, claimPath)).items[0].excerpt, excerpt);
            await call(a, `/single-documents/${removedDocument.id}`, undefined, 'DELETE', [204]);
            await call(b, `/projects/${personal.id}`);
            await call(b, `/single-documents/${removedDocument.id}/file?version_id=${removedDocument.current_version_id}`, undefined, 'GET', [403,404]);
            const draftAfterRemoval = await call(b, revisionPath);
            assert.equal(draftAfterRemoval.evidence_status, 'changed_or_unavailable');
            assert.deepEqual(draftAfterRemoval.source_indices, [1]);
            assert.deepEqual(draftAfterRemoval.version.sources.map(entry => entry.document_id), [remainingDocument.id]);
            const unavailable = (await call(b, claimPath)).items[0];
            assert.equal(unavailable.id, review.items[0].id);
            assert.equal(unavailable.evidence_status, 'unavailable');
            assert.equal(unavailable.state, 'verified');
            for (const field of ['claim','claim_context','rationale','excerpt','source_index']) assert(!Object.hasOwn(unavailable,field));
        });
        await check('draft tables are backend-only and revisions cannot be directly rewritten',async()=>{
            sql(`do $$ begin
              if has_table_privilege('service_role','public.work_product_versions','UPDATE') or has_table_privilege('authenticated','public.work_product_versions','SELECT') or has_function_privilege('authenticated','public.save_work_product_version(uuid,uuid,uuid,text,jsonb)','EXECUTE') then raise exception 'Unsafe work product privileges'; end if;
              if not (select relrowsecurity from pg_class where oid='public.work_product_versions'::regclass) then raise exception 'Work product RLS disabled'; end if;
              end; $$;`);
            await rest(`/work_product_versions?id=eq.${firstVersion}`,{body:'Forbidden rewrite'},service,'PATCH').then(()=>assert.fail('Direct version mutation succeeded'),error=>assert(String(error.message).includes('403')));
            sql(fs.readFileSync(path.join(repo,'apps/api/migrations/20261117_01_work_products.sql'),'utf8'));
            const preserved=await call(a,`${base}/${draft.work_product.id}/versions/${firstVersion}`);assert.equal(preserved.version.body,initial.body);
        });
    }
    if(acceptance) {
        const submitEditorTurn = async (project, chatId, content = 'Summarize this matter.') => {
            const response = await fetch(apiUrl + `/projects/${project.id}/chat`, {
                method:'POST',
                headers:{Authorization:`Bearer ${b.token}`, 'Content-Type':'application/json'},
                body:JSON.stringify({chat_id:chatId, model:'ollama/revocation-fixture', messages:[{role:'user', content}]}),
                signal:AbortSignal.any([cancellation.signal, AbortSignal.timeout(20000)]),
            });
            assert.equal(response.status, 200);
            return response;
        };
        await check('active matter turn stops and saves no output after editor revocation', async () => {
            const project = await call(a, '/projects', {name:'Synthetic active turn access check', memory_enabled:false});
            await call(a, `/projects/${project.id}/access`, {email:b.email, role:'editor'});
            const {id} = await call(a, '/chat/create', {project_id:project.id});
            await call(a, `/chat/${id}`, {title:'Synthetic revocation fixture'}, 'PATCH');
            const response = await submitEditorTurn(project, id);
            await until('provider started an active turn', () => heldTurns === 1, 10000);
            await call(a, `/projects/${project.id}/access/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
            const frames = (await response.text()).split(/\r?\n/).filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)));
            assert(frames.some(frame => frame.type === 'error' && frame.message.includes('access to this matter or conversation changed')));
            assert(!frames.some(frame => frame.type === 'content_delta' || frame.type === 'citations'));
            await until('provider request cancelled', () => cancelledTurns === 1, 5000);
            assert.deepEqual(await rest(`/chat_messages?chat_id=eq.${id}&role=eq.assistant&select=id`), []);
            await call(b, `/chat/${id}`, undefined, 'GET', [404]);
            await call(a, `/projects/${project.id}`, undefined, 'DELETE');
        });
        const queueMatterMemory = async ({ throughOrganization = false } = {}) => {
            await stopWorker();
            const project = await call(a, '/projects', {
                name:'Synthetic matter memory access check', memory_enabled:true,
                ...(throughOrganization ? {org_id:orgA.id, visibility:'private'} : {}),
            });
            if (throughOrganization) {
                await call(b, `/projects/${project.id}`, undefined, 'GET', [404]);
                const opened = await call(a, `/projects/${project.id}`, {visibility:'organization'}, 'PATCH');
                assert.equal(opened.visibility, 'organization');
                assert.equal((await call(b, `/projects/${project.id}`)).access_role, 'editor');
                await call(b, `/projects/${project.id}`, {visibility:'private'}, 'PATCH', [403]);
            } else {
                await call(a, `/projects/${project.id}/access`, {email:b.email, role:'editor'});
            }
            const {id} = await call(a, '/chat/create', {project_id:project.id});
            await call(a, `/chat/${id}`, {title:'Synthetic queued memory fixture'}, 'PATCH');
            completeFixtureTurn = true;
            try {
                const response = await submitEditorTurn(project, id, 'The parties agreed that Ontario law governs this synthetic agreement.');
                assert((await response.text()).includes('Synthetic agreement applies.'));
            } finally {
                completeFixtureTurn = false;
            }
            const [state] = await rest(`/memory_consolidation_states?conversation_id=eq.${id}&actor_user_id=eq.${b.id}`);
            assert(state, 'Completed turn must schedule memory for the editor');
            const queued = await rest(`/db_jobs?kind=eq.memory.consolidate&payload->>stateId=eq.${state.id}&status=eq.pending`);
            assert.equal(queued.length, 1);
            assert.equal(typeof queued[0].payload.projectEpoch, 'number');
            const memory = () => rest(`/memory_files?scope=eq.project&project_id=eq.${project.id}&select=revision,content`);
            const before = await memory();
            assert.equal(before.length, 1);
            return {project, jobId:queued[0].id, memory, before};
        };
        const finishedMemoryJob = jobId => until('memory worker completes queued job', async () => {
            const [row] = await rest(`/db_jobs?id=eq.${jobId}`);
            return row && ['done','failed'].includes(row.status) ? row : false;
        }, 25000);
        const revokeEditor = project => call(a, `/projects/${project.id}/access/${encodeURIComponent(b.email)}`, undefined, 'DELETE');
        await check('queued matter memory skips a revoked editor before inference or publication', async () => {
            const {project, jobId, memory, before} = await queueMatterMemory();
            const callsBefore = heldTurns + completedFixtureTurns;
            await revokeEditor(project);
            await startWorker();
            const job = await finishedMemoryJob(jobId);
            assert.equal(job.status, 'done');
            assert.deepEqual(job.result, {skipped:'inaccessible'});
            assert.equal(heldTurns + completedFixtureTurns, callsBefore);
            assert.deepEqual(await memory(), before);
            await call(a, `/projects/${project.id}`, undefined, 'DELETE');
        });
        await check('making a Matter private removes inherited organization access before queued work', async () => {
            const {project, jobId, memory, before} = await queueMatterMemory({throughOrganization:true});
            const callsBefore = heldTurns + completedFixtureTurns;
            const closed = await call(a, `/projects/${project.id}`, {visibility:'private'}, 'PATCH');
            assert.equal(closed.visibility, 'private');
            await call(b, `/projects/${project.id}`, undefined, 'GET', [404]);
            await startWorker();
            const job = await finishedMemoryJob(jobId);
            assert.equal(job.status, 'done');
            assert.deepEqual(job.result, {skipped:'inaccessible'});
            assert.equal(heldTurns + completedFixtureTurns, callsBefore);
            assert.deepEqual(await memory(), before);
            await call(a, `/projects/${project.id}`, undefined, 'DELETE');
        });
        await check('in-flight matter memory writes only while the editor retains access', async () => {
            for (const revoke of [false, true]) {
                const {project, jobId, memory, before} = await queueMatterMemory();
                const markdown = 'Ontario law governs this synthetic agreement.';
                memoryProvider = {started:false, input:{
                    expectedRevision:before[0].revision, markdown, changeSummary:'Record governing law.',
                }};
                try {
                    await startWorker();
                    await until('curator inference starts', () => memoryProvider.started, 10000);
                    if (revoke) await revokeEditor(project);
                    memoryProvider.release();
                    const job = await finishedMemoryJob(jobId);
                    assert.equal(job.status, 'done');
                    assert.equal(job.result?.outcomes?.project, revoke ? 'access_revoked' : 'updated');
                    assert.deepEqual(await memory(), revoke ? before : [{revision:before[0].revision + 1, content:markdown}]);
                } finally {
                    memoryProvider = undefined;
                }
                await call(a, `/projects/${project.id}`, undefined, 'DELETE');
            }
        });
        evidence.runtime.ai = 'loopback provider fixtures for authorization checks; no model inference';
        await check('queued upload rechecks a revoked editor before publishing any result',async()=>{
            const project=await call(a,'/projects',{name:'Synthetic queued access check',memory_enabled:false});
            await call(a,`/projects/${project.id}/access`,{email:b.email,role:'editor'});
            await stopWorker();
            const bytes=await docx('Never publish this revoked queued source');
            const session=await call(b,'/upload-sessions',{purpose:'document_create',destination:{scope:'project',project_id:project.id},files:[{client_id:crypto.randomUUID(),filename:'Revoked-Queued.docx',size_bytes:bytes.length}]});
            const file=session.files[0]; const put=await fetch(file.upload.url,{method:'PUT',headers:file.upload.headers,body:bytes}); assert(put.ok);
            await call(b,`/upload-sessions/${session.session.id}/files/${file.id}/complete`,{});
            const jobs=await rest(`/upload_processing_jobs?file_id=eq.${file.id}`);
            assert.equal(jobs.length,1); assert.equal(jobs[0].status,'queued');
            await call(a,`/projects/${project.id}/access/${encodeURIComponent(b.email)}`,undefined,'DELETE');
            await startWorker();
            const ended=await until('revoked queued upload terminal result',async()=>{
                const state=await call(b,`/upload-sessions/${session.session.id}`); const next=state.files[0];
                return ['completed','error'].includes(next.status)?next:false;
            },120000);
            assert.equal(ended.status,'error'); assert.equal(ended.error_code,'upload_access_revoked'); assert.equal(ended.result,null);
            const visible=await call(a,`/projects/${project.id}`); assert.equal(visible.documents.length,0);
            const persisted=await rest(`/documents?project_id=eq.${project.id}`); assert.equal(persisted.length,0);
            evidence.queued_revocation={terminal_status:ended.status,error_code:ended.error_code,result_published:false};
        });
        await check('database publication guards deny revoked and downgraded actors during version and result writes',async()=>{
            await stopWorker();
            assert.equal(await rest('/rpc/document_lifecycle_version',{}),3);
            for(const role of ['viewer','revoked']) {
                const project=await call(a,'/projects',{name:'Synthetic publication boundary '+role,memory_enabled:false});
                await call(a,`/projects/${project.id}/access`,{email:b.email,role:'editor'});
                const manifest={purpose:'document_create',destination:{scope:'project',project_id:project.id},files:[{client_id:crypto.randomUUID(),filename:'Boundary.pdf',size_bytes:100}]};
                const initial=await call(b,'/upload-sessions',manifest); const file=initial.files[0];
                await rest(`/upload_session_files?id=eq.${file.id}`,{status:'processing'},service,'PATCH');
                await rest('/documents',{id:file.resource_id,user_id:b.id,project_id:project.id,status:'processing'});
                const metadata={id:file.id,filename:'Boundary.pdf',storage_path:'synthetic/previous-source.pdf',file_type:'pdf',content_sha256:'a'.repeat(64),source:'upload',version_number:1};
                await rest('/rpc/create_document_version',{p_document_id:file.resource_id,p_version:metadata,p_activate:true});
                const pending=[];
                for(const purpose of ['document_version_create','document_version_replace']) {
                    const request=await call(b,'/upload-sessions',{...manifest,purpose,destination:{document_id:file.resource_id,...(purpose==='document_version_replace'?{version_id:file.id,expected_content_sha256:'a'.repeat(64)}:{})}});
                    pending.push(request.files[0]);
                    await rest(`/upload_session_files?id=eq.${request.files[0].id}`,{status:'processing'},service,'PATCH');
                }
                if(role==='viewer') await call(a,`/projects/${project.id}/access`,{email:b.email,role:'viewer'});
                else await call(a,`/projects/${project.id}/access/${encodeURIComponent(b.email)}`,undefined,'DELETE');
                const [addition,replacement]=pending;
                await request(gatewayUrl+'/rest/v1','/rpc/create_document_version',service,{p_document_id:file.resource_id,p_version:{...metadata,id:addition.resource_id,version_number:2},p_activate:true},'POST',[403]);
                await request(gatewayUrl+'/rest/v1',`/document_versions?id=eq.${file.id}`,service,{storage_path:`documents/${b.id}/${file.resource_id}/versions/${replacement.resource_id.replace(/-/g,'')}.pdf`,content_sha256:'b'.repeat(64)},'PATCH',[403]);
                await request(gatewayUrl+'/rest/v1',`/documents?id=eq.${file.resource_id}`,service,{status:'ready'},'PATCH',[403]);
                await request(gatewayUrl+'/rest/v1',`/upload_session_files?id=eq.${file.id}`,service,{status:'completed',result:{id:file.resource_id}},'PATCH',[403]);
                const persisted=await rest(`/document_versions?document_id=eq.${file.resource_id}`);
                assert.equal(persisted.length,1); assert.equal(persisted[0].content_sha256,'a'.repeat(64));
                assert.equal(persisted[0].storage_path,'synthetic/previous-source.pdf');
                await call(a,`/projects/${project.id}`,undefined,'DELETE');
            }
            await startWorker();
        });
        sql('begin;\n'+fs.readFileSync(path.join(repo,'apps/api/migrations/20261117_02_upload_publication_access.sql'),'utf8')+'\ncommit;');
        await check('private recovery checkpoints isolate actors and reject stale discarded and expired copies',async()=>{
            const project=await call(a,'/projects',{name:'Synthetic private recovery',memory_enabled:false});
            await call(a,`/projects/${project.id}/access`,{email:b.email,role:'editor'});
            const base=`/projects/${project.id}/work-products/recoveries`;
            const id=crypto.randomUUID();
            const value={expected_user_id:a.id,sequence:1,work_product_id:null,base_version_id:null,fields:{title:'Private recovery',body:'Uncommitted private words',scope:'',assumptions:'',sources:[]}};
            await call(a,`${base}/${id}`,value);
            assert.equal((await call(a,base)).items.length,1); assert.equal((await call(b,base)).items.length,0);
            await call(b,`${base}/${id}`,undefined,'GET',[404]);
            await call(b,`${base}/${id}`,{...value,expected_user_id:b.id},'POST',[404]);
            await call(a,`${base}/${id}`,{...value,expected_user_id:b.id,sequence:2},'POST',[403]);
            await call(a,`${base}/${id}`,{...value,sequence:2,fields:{...value.fields,body:'Latest private words'}});
            await call(a,`${base}/${id}`,value,'POST',[409]);
            assert.equal((await call(a,`${base}/${id}`)).fields.body,'Latest private words');
            await call(a,`${base}/${id}`,{expected_user_id:a.id},'DELETE');
            await call(a,`${base}/${id}`,{...value,sequence:3},'POST',[409]);
            await call(a,`${base}/${id}`,undefined,'GET',[404]);
            const missing=crypto.randomUUID();await call(a,`${base}/${missing}`,{expected_user_id:a.id},'DELETE');
            await call(a,`${base}/${missing}`,value,'POST',[409]);
            const privateB=crypto.randomUUID(); await call(b,`${base}/${privateB}`,{...value,expected_user_id:b.id});
            await call(a,`${base}/${privateB}`,undefined,'GET',[404]);
            await call(a,`/projects/${project.id}/access`,{email:b.email,role:'viewer'});
            await call(b,`${base}/${privateB}`,undefined,'GET',[403]);
            await call(b,`${base}/${privateB}`,{...value,expected_user_id:b.id,sequence:2},'POST',[403]);
            sql(`update public.work_product_recoveries set expires_at=now()-interval '1 second' where id='${privateB}';`);
            const expired=crypto.randomUUID();await call(a,`${base}/${expired}`,value);
            sql(`update public.work_product_recoveries set expires_at=now()-interval '1 second' where id='${expired}';`);
            await call(a,`${base}/${expired}`,undefined,'GET',[404]);
            const pruned=await rest('/rpc/prune_work_product_recoveries',{p_limit:500});assert(pruned>=1);
            assert.equal((await rest(`/work_product_recoveries?id=eq.${privateB}`)).length,0);
            await request(gatewayUrl+'/rest/v1','/work_product_recoveries',a.token,undefined,'GET',[401,403,404]);
            sql(`do $$ begin if has_table_privilege('authenticated','public.work_product_recoveries','SELECT') or has_table_privilege('service_role','public.work_product_recoveries','UPDATE') then raise exception 'Unsafe recovery privileges'; end if; end; $$;`);
            await call(a,`/projects/${project.id}`,undefined,'DELETE');
        });
        const connected=await call(a,'/projects',{name:'Connected acceptance matter',memory_enabled:false});
        await call(a,`/projects/${connected.id}/access`,{email:b.email,role:'viewer'});
        const reviewer=await account('synthetic-reviewer');
        await call(a,`/projects/${connected.id}/access`,{email:reviewer.email,role:'editor'});
        await call(a,'/user/onboarding',{}); await call(b,'/user/onboarding',{});
        await call(reviewer,'/user/onboarding',{});
        const sourceFile=path.join(work,'Connected-Source.docx'); fs.writeFileSync(sourceFile,await docx([
            'connectedjourneyneedle original Ontario contract. The notice period is 30 days.',
            'The minimum insurance coverage is set out in the Insurance Schedule.',
            'The customer may audit the supplier once per calendar year.',
        ]));
        const playbook=await call(a,'/playbooks',{name:'Synthetic Ontario supplier playbook'});
        await call(a,`/playbooks/${playbook.id}`,{content:{
            name:playbook.name,
            rules:[{id:'notice-ceiling',name:'Notice ceiling',concept:'Limit the notice period.',
                standard:{name:'Standard',criteria:'The notice period must not exceed 45 days.'}}],
        }},'PUT');
        const amendment=await upload(a,'Connected-Amendment.docx',await docx('Executed amendment: replace the original notice clause with 47 days.'),{scope:'project',project_id:connected.id});
        await until('connected amendment evidence indexed', async()=>{
            const indexed=await rest('/rpc/find_document_text',{p_user_id:a.id,p_user_email:a.email,p_workspace:'personal',p_scope:'document',p_query:'47 days',p_document_id:amendment.file.result.id});
            return indexed.matches.length>0;
        },90000);
        await check('connected Chromium owner/viewer source draft history DOCX and revocation journey',async()=>{
            const { runConnectedMatter }=require(path.join(repo,'tests/browser/run-isolated-matter.cjs'));
            const { contract, ...host } = await runConnectedMatter({repo,work,webPort,apiUrl,until,signal:cancellation.signal,production:productionWeb,fixture:{
                matterId:connected.id,foreignMatterId:matterB.id,foreignSourceId:pdfSource.id,sourceFile,amendmentId:amendment.file.result.id,playbookId:playbook.id,
                retainReviewArtifacts: Boolean(reviewArtifacts),
                owner:{email:a.email,password:a.password},viewer:{email:b.email,password:b.password},
                reviewer:{email:reviewer.email,password:reviewer.password},
            }});
            evidence.runtime.browser_host = host;
            if (contract) evidence.contract_review = contract;
        });
        await check('revoked actor is excluded from indexed source search',async()=>{
            const params={p_user_id:a.id,p_user_email:a.email,p_workspace:'personal',p_scope:'project',p_query:'connectedjourneyneedle',p_project_id:connected.id,p_document_id:null,p_version_id:null,p_limit:10,p_offset:0};
            await until('connected source text positive control',async()=>{
                const found=await rest('/rpc/find_document_text',params); return found.matches.length>0;
            });
            const result=await rest('/rpc/find_document_text',{...params,p_user_id:b.id,p_user_email:b.email});
            assert.equal(result.matches.length,0);
        });
        evidence.runtime.browser='Chromium connected through candidate Next.js gateway; no mocked API responses';
        evidence.runtime.web = productionWeb ? 'production build and next start' : 'next dev';
        evidence.runtime.workers = 'separate disposable worker with controlled restarts for claim recovery and revocation';
        evidence.download_limit='New source URLs recheck the issuing account and exact source identity at redemption; original links are denied after revocation. Legacy object-store URLs retain their original expiry.';
    }
    if (reviewArtifacts) {
        assert(evidence.contract_review, 'The browser must complete the approved report workflow before retaining reviewer copies');
        for (const filename of reviewFiles)
            fs.copyFileSync(path.join(work, filename), path.join(reviewArtifacts, filename), fs.constants.COPYFILE_EXCL);
    }
    evidence.status='passed';
}
main().catch(error=>{evidence.status='failed';evidence.error=clean(String(error.message));console.error(evidence.error);process.exitCode=1;}).finally(async()=>{
    await cleanup();
    fs.writeFileSync(evidenceFile,JSON.stringify(evidence,null,2)+'\n',{mode:0o600});
    console.log('Evidence written; cleanup outcome recorded');
});
