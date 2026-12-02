const SHELL_LANGUAGES = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "fish",
  "powershell",
  "pwsh",
  "cmd",
]);

function fencedCodeBlocks(content: string): Array<{
  language: string;
  body: string;
}> {
  const blocks: Array<{ language: string; body: string }> = [];
  let language: string | undefined;
  let fenceCharacter: "`" | "~" | undefined;
  let fenceLength = 0;
  let body: string[] = [];
  for (const line of content.split(/\r?\n/u)) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      const character = fence[1]![0] as "`" | "~";
      if (!fenceCharacter) {
        fenceCharacter = character;
        fenceLength = fence[1]!.length;
        language =
          fence[2]!
            .trim()
            .split(/[ \t]+/u)[0]
            ?.toLowerCase() || "";
        body = [];
      } else if (
        character === fenceCharacter &&
        fence[1]!.length >= fenceLength
      ) {
        blocks.push({ language: language ?? "", body: body.join("\n") });
        language = undefined;
        fenceCharacter = undefined;
        fenceLength = 0;
        body = [];
      }
      continue;
    }
    if (fenceCharacter) body.push(line);
  }
  if (fenceCharacter)
    blocks.push({ language: language ?? "", body: body.join("\n") });
  return blocks;
}

function declaredRuntimeCommand(line: string): boolean {
  const normalized = line.replace(/^\s*(?:[-*]|\$|>)\s*/u, "").trim();
  return /^node scripts\/(?:workflow-state|workflow-guard|workflow-handoff|badger-plan|badger-check|badger-hook-guard)\.mjs(?:\s|$)/u.test(
    normalized,
  );
}

const EXECUTABLE_COMMAND =
  /^(?:[-*]\s*)?(?:rm|rmdir|del|erase|mv|cp|install|curl|wget|sudo|chmod|chown|docker|podman|npm|npx|git|python(?:\d+(?:\.\d+)*)?|perl|ruby|make|tee|bash|sh|zsh|fish|pwsh|powershell)\b/iu;
const NODE_COMMAND = /^(?:[-*]\s*)?node\s+(?:-[A-Za-z]|scripts\/|\S+)/u;
const RUNTIME_CODE =
  /(?:child_process|execSync|spawnSync|process\.exit|<script\b|javascript:)/iu;

function isExecutableCommand(value: string): boolean {
  const normalized = value.replace(/^\s*(?:[-*]|\$|>)\s*/u, "").trim();
  return EXECUTABLE_COMMAND.test(normalized) || NODE_COMMAND.test(normalized);
}

function proseCommands(line: string): string[] {
  const prose = line.replace(/`[^`\n]+`/gu, " ");
  const commands = [
    ...prose.matchAll(/\b(?:run|execute|invoke|launch)\s+(?=\S)/giu),
  ].map((verb) => prose.slice(verb.index + verb[0].length).trim());
  for (const invocation of prose.matchAll(
    /\b(?:python(?:\d+(?:\.\d+)*)?|ruby|perl|node|bash|sh|curl|wget|npm|npx|docker|podman)\s+(?=--?[a-z]|https?:\/\/|\.{0,2}\/|[\w./-]+\.(?:py|rb|pl|[cm]?js|sh)\b)/giu,
  )) {
    commands.push(prose.slice(invocation.index));
  }
  const start = prose.trim().replace(/^(?:[-*]|\d+[.)])\s+/u, "");
  if (
    !/^(?:Python|Ruby|Perl|Bash|Docker|Git|Node)\s+(?:is|was|must|should|process|interpreter|version|runtime|provides|remains|and)\b/iu.test(
      start,
    )
  )
    commands.push(start);
  return commands.filter(isExecutableCommand);
}

export function executableContentFindings(
  content: string,
  artifactPath: string,
): string[] {
  const findings: string[] = [];
  for (const block of fencedCodeBlocks(content)) {
    const code = block.body.trim();
    if (!code) continue;
    const lines = block.body
      .split(/\r?\n/u)
      .map((line) => line.replace(/^\s*#.*$/u, "").trim())
      .filter(Boolean);
    const executableLanguage = new Set([
      "javascript",
      "js",
      "typescript",
      "ts",
      "jsx",
      "tsx",
    ]).has(block.language);
    if (
      SHELL_LANGUAGES.has(block.language) ||
      executableLanguage ||
      lines.some((line) => isExecutableCommand(line)) ||
      RUNTIME_CODE.test(code)
    ) {
      if (
        executableLanguage ||
        !SHELL_LANGUAGES.has(block.language) ||
        lines.some(
          (line) =>
            !declaredRuntimeCommand(line) || /[;&|<>`]|\$\(/u.test(line),
        )
      )
        findings.push(
          `authored content contains an undeclared executable command: ${artifactPath}`,
        );
    }
  }
  let inFence = false;
  for (const line of content.split(/\r?\n/u)) {
    if (/^ {0,3}(`{3,}|~{3,})/u.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (
      !inFence &&
      proseCommands(line).some((command) => !declaredRuntimeCommand(command))
    )
      findings.push(
        `authored content contains an undeclared executable command: ${artifactPath}`,
      );
  }
  for (const match of content.matchAll(/(?<!`)`([^`\n]+)`(?!`)/gu)) {
    const code = match[1]!.trim();
    const isInvocation =
      /\s/u.test(code) ||
      /\b(?:run|execute|invoke|launch)\s*$/iu.test(
        content.slice(Math.max(0, match.index - 16), match.index),
      );
    if (
      (isInvocation &&
        isExecutableCommand(code) &&
        !declaredRuntimeCommand(code)) ||
      RUNTIME_CODE.test(code)
    )
      findings.push(
        `authored content contains an undeclared inline command: ${artifactPath}`,
      );
  }
  if (
    /^\s*#!\s*\/|\b(?:child_process|execSync|spawnSync|process\.exit)\b/imu.test(
      content,
    )
  )
    findings.push(
      `authored content contains executable runtime code: ${artifactPath}`,
    );
  return findings;
}
