/** Browser-safe MCP option helpers shared by descriptors and the dashboard. */
export type McpProfile = "auto" | "engineer" | "expert" | "operator";
export type CommandShell = "posix" | "powershell";

export function parseMcpProfiles(value: string): McpProfile[] {
  const profiles = value.split(",").map((entry) => entry.trim());
  if (
    profiles.length === 0 ||
    profiles.some(
      (profile) =>
        !["auto", "engineer", "expert", "operator"].includes(profile),
    ) ||
    new Set(profiles).size !== profiles.length ||
    (profiles.includes("auto") && profiles.length !== 1)
  )
    throw new Error("Select one or more supported MCP profiles");
  return profiles as McpProfile[];
}

export function profileTokenField(profiles: readonly McpProfile[]) {
  return profiles.length === 1 && profiles[0] !== "auto"
    ? `BADGER_${profiles[0]!.toUpperCase()}_TOKEN`
    : "BADGER_MCP_TOKEN";
}

export function deploymentUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Set an absolute Badger deployment URL");
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error(
      "Use an HTTPS deployment URL or loopback HTTP without credentials, query, or fragment",
    );
  return url.href.replace(/\/+$/u, "");
}

export function shellArgument(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function shellCommand(
  args: readonly string[],
  shell: CommandShell = "posix",
): string {
  return shell === "powershell"
    ? `& ${args.map((arg) => `'${arg.replaceAll("'", "''")}'`).join(" ")}`
    : args.map(shellArgument).join(" ");
}
