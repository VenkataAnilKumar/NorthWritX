import { failure } from "../../lib/serviceResult";

/** SQLSTATE raised by require_agents. */
export const AGENT_WITHDRAWN = "NW403";
export const agentWithdrawn = () => failure("forbidden",
    "An administrator has withdrawn an agent, specialist or tool that this uses.", "agent_withdrawn");
/** SQLSTATE raised when a suspended or retired version would start or continue work. */
export const VERSION_UNAVAILABLE = "NW423";
export const versionUnavailable = () => failure("conflict",
    "This version is suspended, retired or withdrawn. Choose another version in Agent Builder.", "version_unavailable");
