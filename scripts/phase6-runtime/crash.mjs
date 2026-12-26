import { connect } from "./fixture.mjs";
import { claim, execute } from "./worker.mjs";

process.once("message", async ({ config, stage, id }) => {
    const db = connect(config);
    const job = await claim(db);
    if (job?.payload.id !== id) throw new Error("Unexpected queue delivery");
    await execute(db, job, {
        point(name) {
            if (name === stage) process.kill(process.pid, "SIGKILL");
        },
    });
    throw new Error("Fault point was never reached");
});
