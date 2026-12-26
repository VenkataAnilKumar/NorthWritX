import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Keep the experimental dependency tree outside the product workspace.
export const trial = createRequire(resolve(process.argv[2], "package.json"));
export const api = createRequire(new URL("../../apps/api/package.json", import.meta.url));
const { Pool } = trial("pg");
const { PostgrestClient } = api("@supabase/postgrest-js");

export function connect(config) {
    const pool = new Pool(config.database);
    const rest = new PostgrestClient(config.rest);
    return { pool, rest };
}

function docker(args, env = {}) {
    return execFileSync("docker", args, {
        env: { ...process.env, ...env },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 30000,
    }).trim();
}

async function ready(probe) {
    for (let i = 0; i < 80; i++) {
        if (await probe().catch(() => false)) return;
        await delay(250);
    }
    throw new Error("Trial service did not become ready");
}

async function setup(pool) {
    const schema = readFileSync(new URL("../../apps/api/schema.sql", import.meta.url), "utf8");
    const [table] = schema.match(/create table if not exists public\.db_jobs \([\s\S]*?alter table public.db_jobs enable row level security;/);
    const [claim] = schema.match(/create or replace function public\.claim_db_jobs\([\s\S]*?\$\$;/);
    await pool.query(table + claim);
    await pool.query(`
        create role bench_queue nologin;
        grant select, update on public.db_jobs to bench_queue;
        create policy bench_update on public.db_jobs for all to bench_queue using (true);
        create schema pilot;
        create table pilot.runs (
            id uuid primary key,
            workspace uuid not null default gen_random_uuid(),
            matter uuid not null default gen_random_uuid(),
            actor uuid not null default gen_random_uuid(),
            engine text not null,
            state text not null default 'new' check (state in
                ('new','review','approved','dispatching','partial','done','denied','cancelled')),
            payload text,
            recipient text not null default 'reviewer',
            destination text not null default 'test-only',
            revision int not null default 1,
            allowed boolean not null default true,
            cancelled boolean not null default false,
            decision text,
            expires timestamptz,
            intent jsonb,
            receipt uuid,
            generations int not null default 0,
            completed int not null default 0,
            tokens int
        );
        create table pilot.context (
            run_id uuid primary key references pilot.runs,
            workspace uuid not null, matter uuid not null, actor uuid not null,
            prompt text not null
        );
        create schema destination;
        create table destination.filings (
            id uuid primary key, body jsonb not null, receipt uuid not null default gen_random_uuid()
        );
        notify pgrst, 'reload schema';
    `);
    const { PostgresSaver } = trial("@langchain/langgraph-checkpoint-postgres");
    await new PostgresSaver(pool, undefined, { schema: "graphs" }).setup();
}

export async function withFixture(test) {
    const name = "northwrit-trial-" + randomBytes(6).toString("hex");
    const password = randomBytes(24).toString("hex");
    const containers = [];
    let pool;
    try {
        const pg = docker(["run", "--rm", "-d", "--pull=never", "--name", name,
            "--tmpfs", "/var/lib/postgresql/data:rw,size=384m", "-e", "POSTGRES_PASSWORD",
            "-p", "127.0.0.1::5432", "-p", "127.0.0.1::3000", "postgres:17-alpine"],
            { POSTGRES_PASSWORD: password });
        containers.push(pg);
        const port = number => Number(docker(["port", pg, String(number)]).split(":").pop());
        const config = {
            database: { host: "127.0.0.1", port: port(5432), user: "postgres", password, database: "postgres" },
            rest: "http://127.0.0.1:" + port(3000),
        };
        const db = connect(config);
        pool = db.pool;
        await ready(() => pool.query("select 1"));
        await setup(pool);
        containers.push(docker(["run", "--rm", "-d", "--pull=never", "--network", "container:" + pg,
            "-e", "PGRST_DB_URI", "-e", "PGRST_DB_ANON_ROLE=bench_queue", "postgrest/postgrest:v14.12"],
            { PGRST_DB_URI: "postgres://postgres:" + password + "@127.0.0.1:5432/postgres" }));
        await ready(async () => (await fetch(config.rest + "/db_jobs")).ok);
        await test(db, config);
    } finally {
        await pool?.end();
        if (containers.length) docker(["stop", ...containers.reverse()]);
    }
}
