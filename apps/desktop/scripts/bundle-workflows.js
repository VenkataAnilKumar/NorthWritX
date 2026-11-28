// Release-time network access only. The backend's existing importer validates
// the source archive; package its result and asset bytes for offline startup.
const fs = require("node:fs/promises");
const path = require("node:path");
const { writeBundledWorkflows } = require("../src/local/workflows");

async function main() {
  const backend = path.resolve(__dirname, "../../api");
  const { prepareWorkflowCatalog, removePreparedWorkflowCatalog, validateWorkflowCatalogDocument } =
    require(path.join(backend, "dist/lib/workflowCatalogSource.js"));
  const destination = path.join(backend, "dist/workflow-catalog");
  if (process.env.NORTHWRIT_DESKTOP_TEST_CATALOG === "1") {
    if (process.env.GITHUB_ACTIONS !== "true") {
      throw new Error("The desktop test catalog is for the GitHub packaging smoke test.");
    }
    const fixturePath = path.join(__dirname, "../e2e/fixtures/workflow-catalog.json");
    const fixture = JSON.parse(await fs.readFile(fixturePath, "utf8"));
    const document = validateWorkflowCatalogDocument({
      ...fixture,
      source_commit: process.env.GITHUB_SHA,
    });
    await writeBundledWorkflows(document, destination);
    console.log("Bundled the synthetic desktop acceptance catalog");
    return;
  }
  const prepared = await prepareWorkflowCatalog();
  try {
    const document = validateWorkflowCatalogDocument(JSON.parse(await fs.readFile(prepared.catalogPath, "utf8")));
    await writeBundledWorkflows(document, destination);
    console.log(`Bundled ${document.workflows.length} workflows at ${document.source_commit}`);
  } finally {
    await removePreparedWorkflowCatalog(prepared);
  }
}

main().catch((error) => {
  console.error("Could not bundle offline workflows:", error.message);
  process.exitCode = 1;
});
