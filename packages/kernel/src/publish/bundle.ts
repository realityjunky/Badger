import { promises as fs } from "node:fs";
import path from "node:path";
import { deflateRawSync, gunzipSync } from "node:zlib";
import { sha256, canonicalHash, canonicalJson } from "../util.js";
import { readState } from "../factory/state.js";
import { hashPackageFiles } from "../workflow-kernel/hash.js";
import {
  createPackageSnapshot,
  publishedRuntimePin,
  verifyPackageSnapshot,
  type PackageSnapshot,
} from "./package-snapshot.js";
import { assertWorkflowRuntimeStart } from "../workflow-runtime/compatibility.js";
import type { GeneratedPackageFile } from "../types.js";

export interface WorkflowBundleFile {
  path: string;
  sha256: string;
  size: number;
}

export interface WorkflowBundleRuntime {
  protocol: 1 | 2;
  pin: string;
}

export interface WorkflowBundleManifest {
  schema: 1;
  workflow: { name: string };
  packageHash: string;
  runtime: WorkflowBundleRuntime | null;
  entry: "SKILL.md";
  files: WorkflowBundleFile[];
}

export interface WorkflowBundle {
  bundleHash: string;
  manifest: WorkflowBundleManifest;
  snapshot: PackageSnapshot;
}

export interface CreateWorkflowBundleResult {
  bytes: Uint8Array;
  bundle: WorkflowBundle;
}

export interface BundleWorkflowOptions {
  projectRoot: string;
  name: string;
  out: string;
  confirmed?: boolean;
}

export interface BundleWorkflowResult {
  schemaVersion: 1;
  name: string;
  path: string;
  packageHash: string;
  bundleHash: string;
  runtime: WorkflowBundleRuntime | null;
  files: number;
}

const BUNDLE_MANIFEST = "bundle.json";
const BUNDLE_PACKAGE_PREFIX = "package/";
const MAX_BUNDLE_BYTES = 128 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const hexHash = /^[a-f0-9]{64}$/u;
const identifierPattern = /^[A-Za-z0-9_-]{1,200}$/u;

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
) {
  const actual = Object.keys(value).sort(compareText);
  const expected = [...keys].sort(compareText);
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new Error(
      `Bundle manifest ${label} has unexpected fields: ${BUNDLE_MANIFEST}`,
    );
}

function validateManifest(value: unknown): WorkflowBundleManifest {
  if (!isRecord(value))
    throw new Error(`Bundle manifest must be an object: ${BUNDLE_MANIFEST}`);
  exactKeys(
    value,
    ["schema", "workflow", "packageHash", "runtime", "entry", "files"],
    "root",
  );
  if (value.schema !== 1)
    throw new Error(
      `Bundle manifest schema is unsupported: ${BUNDLE_MANIFEST} schema`,
    );
  if (!isRecord(value.workflow))
    throw new Error(
      `Bundle manifest workflow is invalid: ${BUNDLE_MANIFEST} workflow.name`,
    );
  exactKeys(value.workflow, ["name"], "workflow");
  if (
    typeof value.workflow.name !== "string" ||
    !identifierPattern.test(value.workflow.name)
  )
    throw new Error(
      `Bundle manifest workflow name is invalid: ${BUNDLE_MANIFEST} workflow.name`,
    );
  if (typeof value.packageHash !== "string" || !hexHash.test(value.packageHash))
    throw new Error(
      `Bundle manifest packageHash is invalid: ${BUNDLE_MANIFEST} packageHash`,
    );
  if (value.runtime !== null) {
    if (!isRecord(value.runtime))
      throw new Error(
        `Bundle manifest runtime is invalid: ${BUNDLE_MANIFEST} runtime`,
      );
    exactKeys(value.runtime, ["protocol", "pin"], "runtime");
    if (
      (value.runtime.protocol !== 1 && value.runtime.protocol !== 2) ||
      typeof value.runtime.pin !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,199}$/u.test(value.runtime.pin)
    )
      throw new Error(
        `Bundle manifest runtime is invalid: ${BUNDLE_MANIFEST} runtime`,
      );
  }
  if (value.entry !== "SKILL.md")
    throw new Error(
      `Bundle manifest entry must be SKILL.md: ${BUNDLE_MANIFEST} entry`,
    );
  if (!Array.isArray(value.files))
    throw new Error(
      `Bundle manifest files are invalid: ${BUNDLE_MANIFEST} files`,
    );
  let previous: string | undefined;
  for (const entry of value.files) {
    if (!isRecord(entry))
      throw new Error(
        `Bundle manifest file entry is invalid: ${BUNDLE_MANIFEST} files`,
      );
    exactKeys(entry, ["path", "sha256", "size"], "file");
    if (typeof entry.path !== "string" || !entry.path)
      throw new Error(
        `Bundle manifest file path is invalid: ${BUNDLE_MANIFEST} files`,
      );
    if (previous !== undefined) {
      const order = compareText(previous, entry.path);
      if (order === 0)
        throw new Error(
          `Bundle manifest repeats a package file: ${entry.path}`,
        );
      if (order > 0)
        throw new Error(
          `Bundle manifest file list is out of order: ${entry.path}`,
        );
    }
    previous = entry.path;
    if (typeof entry.sha256 !== "string" || !hexHash.test(entry.sha256))
      throw new Error(`Bundle manifest file hash is invalid: ${entry.path}`);
    if (
      typeof entry.size !== "number" ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0
    )
      throw new Error(`Bundle manifest file size is invalid: ${entry.path}`);
  }
  if (
    !(value.files as WorkflowBundleFile[]).some(
      (file) => file.path === "SKILL.md",
    )
  )
    throw new Error(
      `Bundle manifest file list is missing SKILL.md: ${BUNDLE_MANIFEST} files`,
    );
  return value as unknown as WorkflowBundleManifest;
}

function protocolNameOf(snapshot: PackageSnapshot): string | undefined {
  const file = snapshot.files.find(
    (entry) => entry.path === "reference/workflow-protocol.json",
  );
  if (!file) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
  } catch {
    throw new Error(
      "Bundle workflow protocol is invalid: reference/workflow-protocol.json",
    );
  }
  if (!isRecord(value) || typeof value.name !== "string")
    throw new Error(
      "Bundle workflow protocol is invalid: reference/workflow-protocol.json",
    );
  return value.name;
}

function expectedRuntime(snapshot: PackageSnapshot): {
  runtime: WorkflowBundleRuntime | null;
  pin: ReturnType<typeof publishedRuntimePin>;
} {
  const pin = publishedRuntimePin(snapshot);
  assertWorkflowRuntimeStart(pin);
  return {
    pin,
    runtime: pin
      ? { protocol: pin.protocolSchemaVersion, pin: pin.runtimeBuildId }
      : null,
  };
}

function manifestFiles(snapshot: PackageSnapshot): WorkflowBundleFile[] {
  return [...snapshot.files]
    .sort((left, right) => compareText(left.path, right.path))
    .map((file) => {
      const bytes = Buffer.from(file.content, "base64");
      return {
        path: file.path,
        sha256: sha256(bytes),
        size: bytes.byteLength,
      };
    });
}

function matchesManifestFiles(
  snapshot: PackageSnapshot,
  manifest: WorkflowBundleManifest,
) {
  const files = new Map(snapshot.files.map((file) => [file.path, file]));
  const listed = new Set<string>();
  for (const entry of manifest.files) {
    const file = files.get(entry.path);
    if (!file)
      throw new Error(`Bundle package is missing a listed file: ${entry.path}`);
    const bytes = Buffer.from(file.content, "base64");
    if (bytes.byteLength !== entry.size)
      throw new Error(
        `Bundle file size does not match bundle.json: ${entry.path}`,
      );
    if (sha256(bytes) !== entry.sha256)
      throw new Error(
        `Bundle file hash does not match bundle.json: ${entry.path}`,
      );
    listed.add(entry.path);
  }
  const extra = snapshot.files
    .map((file) => file.path)
    .filter((file) => !listed.has(file))
    .sort(compareText);
  if (extra.length)
    throw new Error(`Bundle package has an unlisted file: ${extra[0]}`);
}

/** Check the manifest, snapshot, file hashes, and runtime metadata agree. */
export function verifyWorkflowBundle(bundle: WorkflowBundle): WorkflowBundle {
  if (
    !isRecord(bundle) ||
    typeof bundle.bundleHash !== "string" ||
    !hexHash.test(bundle.bundleHash)
  )
    throw new Error(`Bundle hash is invalid: ${BUNDLE_MANIFEST}`);
  const manifest = validateManifest(bundle.manifest);
  const expectedBundleHash = sha256(canonicalJson(manifest));
  if (bundle.bundleHash !== expectedBundleHash)
    throw new Error(
      `Bundle hash does not match bundle.json: ${BUNDLE_MANIFEST}`,
    );
  if (
    !isRecord(bundle.snapshot) ||
    !Array.isArray(bundle.snapshot.files) ||
    !Array.isArray(bundle.snapshot.inventory)
  )
    throw new Error("Package snapshot is invalid");
  for (const file of bundle.snapshot.files)
    if (
      !isRecord(file) ||
      typeof file.path !== "string" ||
      typeof file.content !== "string"
    )
      throw new Error("Package file is invalid");
  matchesManifestFiles(bundle.snapshot, manifest);
  const snapshot = verifyPackageSnapshot(bundle.snapshot);
  const files = manifest.files.map((entry) => {
    const file = snapshot.files.find((item) => item.path === entry.path)!;
    return {
      path: entry.path,
      content: Buffer.from(file.content, "base64"),
    };
  });
  const actualPackageHash = hashPackageFiles(files);
  if (
    actualPackageHash !== manifest.packageHash ||
    manifest.packageHash !== snapshot.packageHash
  )
    throw new Error(
      `Bundle packageHash does not match the package files: ${BUNDLE_MANIFEST} packageHash`,
    );
  const { runtime } = expectedRuntime(snapshot);
  if (canonicalHash(runtime) !== canonicalHash(manifest.runtime))
    throw new Error(
      `Bundle runtime does not match the package: ${BUNDLE_MANIFEST} runtime`,
    );
  const protocolName = protocolNameOf(snapshot);
  if (protocolName !== undefined && protocolName !== manifest.workflow.name)
    throw new Error(
      `Bundle manifest workflow name does not match reference/workflow-protocol.json: ${BUNDLE_MANIFEST} workflow.name`,
    );
  return bundle;
}

function writeOctal(
  buffer: Buffer,
  offset: number,
  length: number,
  value: number,
) {
  buffer.write(
    value.toString(8).padStart(length - 1, "0") + "\0",
    offset,
    length,
    "ascii",
  );
}

function tarHeader(name: string, type: "0" | "5", size: number): Buffer {
  const header = Buffer.alloc(512);
  const encoded = Buffer.from(name, "utf8");
  let prefix = "";
  let base = name;
  if (encoded.byteLength > 100) {
    let split = -1;
    for (let index = name.length - 1; index >= 0; index--)
      if (name[index] === "/") {
        const candidatePrefix = name.slice(0, index);
        const candidateBase = name.slice(index + 1);
        if (
          Buffer.byteLength(candidatePrefix) <= 155 &&
          Buffer.byteLength(candidateBase) <= 100 &&
          candidateBase.length > 0
        ) {
          split = index;
          prefix = candidatePrefix;
          base = candidateBase;
          break;
        }
      }
    if (split < 0) throw new Error(`Bundle archive path is too long: ${name}`);
  }
  header.write(base, 0, 100, "utf8");
  writeOctal(header, 100, 8, type === "5" ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  header.write("ustar\0", 257, "ascii");
  header.write("00", 263, "ascii");
  if (prefix) header.write(prefix, 345, 155, "utf8");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  return header;
}

function tarArchive(
  files: readonly { name: string; content: Buffer }[],
  directories: readonly string[],
): Buffer {
  const entries: { name: string; type: "0" | "5"; content: Buffer }[] = [
    ...files.map((file) => ({
      name: file.name,
      type: "0" as const,
      content: file.content,
    })),
    ...directories.map((name) => ({
      name,
      type: "5" as const,
      content: Buffer.alloc(0),
    })),
  ].sort((left, right) => compareText(left.name, right.name));
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    chunks.push(tarHeader(entry.name, entry.type, entry.content.length));
    if (entry.content.length) {
      const padded = Buffer.alloc(Math.ceil(entry.content.length / 512) * 512);
      entry.content.copy(padded);
      chunks.push(padded);
    }
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array): number {
  crcTable ??= (() => {
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index++) {
      let value = index;
      for (let bit = 0; bit < 8; bit++)
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[index] = value >>> 0;
    }
    return table;
  })();
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function deterministicGzip(data: Buffer): Buffer {
  const header = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff]);
  const body = deflateRawSync(data, { level: 9 });
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc32(data), 0);
  trailer.writeUInt32LE(data.length >>> 0, 4);
  return Buffer.concat([header, body, trailer]);
}

/** Build a deterministic, self-verifying `.badgerpkg` archive from a snapshot. */
export function createWorkflowBundle(
  snapshot: PackageSnapshot,
  workflowName: string,
): CreateWorkflowBundleResult {
  const verified = verifyPackageSnapshot(snapshot);
  if (typeof workflowName !== "string" || !identifierPattern.test(workflowName))
    throw new Error("Bundle workflow name is invalid");
  const protocolName = protocolNameOf(verified);
  if (protocolName !== undefined && protocolName !== workflowName)
    throw new Error(
      "Bundle workflow name does not match reference/workflow-protocol.json",
    );
  if (!verified.files.some((file) => file.path === "SKILL.md"))
    throw new Error("A bundled Skill package must contain SKILL.md");
  const { runtime } = expectedRuntime(verified);
  const manifest: WorkflowBundleManifest = {
    schema: 1,
    workflow: { name: workflowName },
    packageHash: verified.packageHash,
    runtime,
    entry: "SKILL.md",
    files: manifestFiles(verified),
  };
  const manifestBytes = Buffer.from(canonicalJson(manifest), "utf8");
  const bundleHash = sha256(manifestBytes);
  const directories = new Set<string>();
  for (const file of manifest.files) {
    const parts = `${BUNDLE_PACKAGE_PREFIX}${file.path}`.split("/");
    let prefix = "";
    for (let index = 0; index < parts.length - 1; index++) {
      prefix += `${parts[index]}/`;
      directories.add(prefix);
    }
  }
  const contents = new Map(
    verified.files.map((file) => [
      file.path,
      Buffer.from(file.content, "base64"),
    ]),
  );
  const tar = tarArchive(
    [
      { name: BUNDLE_MANIFEST, content: manifestBytes },
      ...manifest.files.map((file) => ({
        name: `${BUNDLE_PACKAGE_PREFIX}${file.path}`,
        content: contents.get(file.path)!,
      })),
    ],
    [...directories],
  );
  return {
    bytes: deterministicGzip(tar),
    bundle: { bundleHash, manifest, snapshot: verified },
  };
}

interface ParsedEntry {
  name: string;
  type: "file" | "directory";
  content: Buffer;
}

function parseTar(archive: Buffer): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  const seen = new Set<string>();
  let offset = 0;
  while (offset < archive.length) {
    if (offset + 512 > archive.length)
      throw new Error("Bundle archive is truncated");
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      if (archive.subarray(offset).some((byte) => byte !== 0))
        throw new Error("Bundle archive has unexpected trailing data");
      break;
    }
    const field = (start: number, end: number) =>
      header.subarray(start, end).toString("utf8").replace(/\0.*$/su, "");
    const name = field(0, 100);
    const prefix = field(345, 500);
    const fullName = prefix ? `${prefix}/${name}` : name;
    if (header.subarray(257, 263).toString("ascii") !== "ustar\0")
      throw new Error(`Bundle archive has an unsupported header: ${fullName}`);
    const storedChecksum = Number.parseInt(field(148, 156).trim(), 8);
    const checksumHeader = Buffer.from(header);
    checksumHeader.fill(0x20, 148, 156);
    const checksum = checksumHeader.reduce((sum, byte) => sum + byte, 0);
    if (!Number.isFinite(storedChecksum) || storedChecksum !== checksum)
      throw new Error(`Bundle archive header checksum is invalid: ${fullName}`);
    const rawSize = field(124, 136).trim();
    const size = Number.parseInt(rawSize || "0", 8);
    if (!Number.isFinite(size) || size < 0)
      throw new Error(`Bundle archive entry size is invalid: ${fullName}`);
    const typeflag = String.fromCharCode(header[156]!);
    if (typeflag !== "0" && typeflag !== "5")
      throw new Error(
        `Bundle archive contains an unsupported entry: ${fullName}`,
      );
    if (fullName.includes("\\") || fullName.includes("\0"))
      throw new Error(`Bundle archive entry path is unsafe: ${fullName}`);
    if (fullName.startsWith("/") || fullName.split("/").includes(".."))
      throw new Error(`Bundle archive entry path is unsafe: ${fullName}`);
    if (seen.has(fullName))
      throw new Error(`Bundle archive repeats an entry: ${fullName}`);
    seen.add(fullName);
    const contentOffset = offset + 512;
    if (contentOffset + size > archive.length)
      throw new Error(`Bundle archive entry is truncated: ${fullName}`);
    const content = Buffer.from(
      archive.subarray(contentOffset, contentOffset + size),
    );
    offset = contentOffset + Math.ceil(size / 512) * 512;
    if (typeflag === "5") {
      if (size !== 0 || !fullName.endsWith("/"))
        throw new Error(
          `Bundle archive directory entry is invalid: ${fullName}`,
        );
      entries.push({ name: fullName, type: "directory", content });
    } else {
      if (fullName.endsWith("/"))
        throw new Error(`Bundle archive file entry is invalid: ${fullName}`);
      entries.push({ name: fullName, type: "file", content });
    }
  }
  return entries;
}

function ownersOf(
  files: Map<string, Buffer>,
): Map<string, GeneratedPackageFile["owner"]> {
  const raw = files.get("reference/package-inventory.json");
  const owners = new Map<string, GeneratedPackageFile["owner"]>();
  if (!raw) return owners;
  try {
    const doc = JSON.parse(raw.toString("utf8")) as unknown;
    if (!isRecord(doc) || !Array.isArray(doc.files)) return owners;
    for (const entry of doc.files) {
      if (
        isRecord(entry) &&
        typeof entry.path === "string" &&
        (entry.owner === "auto" ||
          entry.owner === "authored" ||
          entry.owner === "source")
      )
        owners.set(entry.path, entry.owner);
    }
  } catch {
    return owners;
  }
  return owners;
}

/** Read and verify a `.badgerpkg` archive before any destination is touched. */
export function readWorkflowBundle(bytes: Uint8Array): WorkflowBundle {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)
    throw new Error("Bundle file is empty or invalid");
  if (bytes.byteLength > MAX_BUNDLE_BYTES)
    throw new Error("Bundle file is too large");
  let archive: Buffer;
  try {
    archive = gunzipSync(bytes, { maxOutputLength: MAX_ARCHIVE_BYTES });
  } catch {
    throw new Error("Bundle archive is not a valid compressed tar file");
  }
  const entries = parseTar(archive);
  let manifestBytes: Buffer | undefined;
  const packageFiles = new Map<string, Buffer>();
  const directories: string[] = [];
  for (const entry of entries) {
    if (entry.type === "directory") {
      if (!entry.name.startsWith(BUNDLE_PACKAGE_PREFIX))
        throw new Error(
          `Bundle archive contains an unexpected directory: ${entry.name}`,
        );
      directories.push(entry.name);
      continue;
    }
    if (entry.name === BUNDLE_MANIFEST) {
      if (manifestBytes)
        throw new Error(`Bundle archive repeats ${BUNDLE_MANIFEST}`);
      manifestBytes = entry.content;
      continue;
    }
    if (!entry.name.startsWith(BUNDLE_PACKAGE_PREFIX))
      throw new Error(
        `Bundle archive contains an unexpected entry: ${entry.name}`,
      );
    const relative = entry.name.slice(BUNDLE_PACKAGE_PREFIX.length);
    if (!relative)
      throw new Error(`Bundle archive entry path is invalid: ${entry.name}`);
    packageFiles.set(relative, entry.content);
  }
  if (!manifestBytes)
    throw new Error(`Bundle archive is missing ${BUNDLE_MANIFEST}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    throw new Error(`Bundle manifest is not valid JSON: ${BUNDLE_MANIFEST}`);
  }
  const manifest = validateManifest(parsed);
  if (!Buffer.from(canonicalJson(manifest), "utf8").equals(manifestBytes))
    throw new Error(
      `Bundle manifest is not canonical JSON: ${BUNDLE_MANIFEST}`,
    );
  const bundleHash = sha256(manifestBytes);
  const listed = new Set<string>();
  for (const entry of manifest.files) {
    if (!packageFiles.has(entry.path))
      throw new Error(
        `Bundle archive is missing package/${entry.path}: ${entry.path}`,
      );
    listed.add(entry.path);
  }
  const extra = [...packageFiles.keys()]
    .filter((file) => !listed.has(file))
    .sort(compareText);
  if (extra.length)
    throw new Error(
      `Bundle archive contains an unexpected file: package/${extra[0]}`,
    );
  const filePrefixes = new Set<string>();
  for (const file of manifest.files) {
    const parts = file.path.split("/");
    let prefix = `${BUNDLE_PACKAGE_PREFIX}`;
    filePrefixes.add(prefix);
    for (let index = 0; index < parts.length - 1; index++) {
      prefix += `${parts[index]}/`;
      filePrefixes.add(prefix);
    }
  }
  for (const directory of directories)
    if (!filePrefixes.has(directory))
      throw new Error(
        `Bundle archive contains an unexpected directory: ${directory}`,
      );
  const fileBytes = manifest.files.map((entry) => {
    const content = packageFiles.get(entry.path)!;
    if (content.byteLength !== entry.size)
      throw new Error(
        `Bundle file size does not match bundle.json: ${entry.path}`,
      );
    if (sha256(content) !== entry.sha256)
      throw new Error(
        `Bundle file hash does not match bundle.json: ${entry.path}`,
      );
    return { path: entry.path, content };
  });
  const packageHash = hashPackageFiles(fileBytes);
  if (packageHash !== manifest.packageHash)
    throw new Error(
      `Bundle packageHash does not match the package files: ${BUNDLE_MANIFEST} packageHash`,
    );
  const owners = ownersOf(packageFiles);
  const snapshot = verifyPackageSnapshot({
    packageHash,
    inventory: manifest.files.map((entry) => ({
      path: entry.path,
      bytes: entry.size,
      sha256: entry.sha256,
      owner: owners.get(entry.path) ?? "auto",
    })),
    files: manifest.files.map((entry) => ({
      path: entry.path,
      content: packageFiles.get(entry.path)!.toString("base64"),
    })),
  });
  return verifyWorkflowBundle({ bundleHash, manifest, snapshot });
}

export async function bundleWorkflow(
  options: BundleWorkflowOptions,
): Promise<BundleWorkflowResult> {
  if (options.confirmed !== true)
    throw new Error("Bundling requires explicit confirmation");
  const root = path.resolve(options.projectRoot);
  const state = await readState(root, options.name);
  if (!state.published)
    throw new Error(
      "The package has not been published; publish the approved package before bundling",
    );
  if (!state.generated?.inventory)
    throw new Error("Published package inventory is missing");
  const publishedPath = path.isAbsolute(state.published.path)
    ? state.published.path
    : path.resolve(root, state.published.path);
  const snapshot = await createPackageSnapshot(
    publishedPath,
    state.generated.inventory,
  );
  if (snapshot.packageHash !== state.published.hash)
    throw new Error(
      "Published package snapshot does not match its recorded publication hash",
    );
  const { bytes, bundle } = createWorkflowBundle(snapshot, state.name);
  const out = path.resolve(options.out);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(out, bytes);
  return {
    schemaVersion: 1,
    name: state.name,
    path: out,
    packageHash: bundle.snapshot.packageHash,
    bundleHash: bundle.bundleHash,
    runtime: bundle.manifest.runtime,
    files: bundle.manifest.files.length,
  };
}
