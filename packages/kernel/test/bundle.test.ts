import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
import {
  bundleWorkflow,
  createPackageSnapshot,
  createWorkflowBundle,
  createWorkflowKernel,
  hashDirectory,
  inventoryPackage,
  readWorkflowBundle,
  verifyWorkflowBundle,
  workflowRuntimePin,
  type CreatorState,
} from "../src/index.js";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
});

const skillText =
  "---\nname: example\ndescription: A bundled example.\n---\n\n# Example\n";

async function writeFixture(directory: string) {
  await fs.mkdir(path.join(directory, "reference"), { recursive: true });
  await fs.writeFile(path.join(directory, "SKILL.md"), skillText);
  await fs.writeFile(
    path.join(directory, "reference", "eval-manifest.json"),
    JSON.stringify({ runtimeCompatibility: workflowRuntimePin(2) }),
  );
  await fs.writeFile(
    path.join(directory, "reference", "workflow-protocol.json"),
    JSON.stringify({
      schemaVersion: 2,
      kind: "workflow-kernel",
      name: "example",
    }),
  );
}

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-bundle-test-"));
  folders.push(root);
  const published = path.join(root, "package");
  await writeFixture(published);
  const snapshot = await createPackageSnapshot(
    published,
    await inventoryPackage(published),
  );
  return { root, published, snapshot };
}

interface TarEntry {
  name: string;
  type: string;
  mode: number;
  uid: number;
  gid: number;
  mtime: number;
  content: Buffer;
  contentOffset: number;
  endOffset: number;
}

function parseTar(tar: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start: number, end: number) =>
      header.subarray(start, end).toString("utf8").replace(/\0.*$/su, "");
    const name = field(0, 100);
    const prefix = field(345, 500);
    const size = Number.parseInt(field(124, 136).trim() || "0", 8);
    const contentOffset = offset + 512;
    const content = Buffer.from(
      tar.subarray(contentOffset, contentOffset + size),
    );
    const endOffset = contentOffset + Math.ceil(size / 512) * 512;
    entries.push({
      name: prefix ? `${prefix}/${name}` : name,
      type: String.fromCharCode(header[156]!),
      mode: Number.parseInt(field(100, 108).trim() || "0", 8),
      uid: Number.parseInt(field(108, 116).trim() || "0", 8),
      gid: Number.parseInt(field(116, 124).trim() || "0", 8),
      mtime: Number.parseInt(field(136, 148).trim() || "0", 8),
      content,
      contentOffset,
      endOffset,
    });
    offset = endOffset;
  }
  return entries;
}

function tarEntry(name: string, content: Buffer) {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write("0000644\0", 100, "ascii");
  header.write("0000000\0", 108, "ascii");
  header.write("0000000\0", 116, "ascii");
  header.write(content.length.toString(8).padStart(11, "0") + "\0", 124);
  header.write("00000000000\0", 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write("ustar\0", 257, "ascii");
  header.write("00", 263, "ascii");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  content.copy(padded);
  return Buffer.concat([header, padded]);
}

function openArchive(bytes: Uint8Array) {
  const tar = Buffer.from(gunzipSync(bytes));
  const entries = parseTar(tar);
  return { tar, entries };
}

function replaceAt(
  tar: Buffer,
  entry: TarEntry,
  find: string,
  replacement: string,
) {
  if (find.length !== replacement.length)
    throw new Error("Replacement must keep the archive length");
  const index = entry.content.indexOf(find);
  if (index < 0) throw new Error(`Missing ${find}`);
  tar.write(replacement, entry.contentOffset + index, "utf8");
}

it("creates a deterministic bundle, verifies its manifest and hashes, and reads it back", async () => {
  const { snapshot } = await fixture();
  const first = createWorkflowBundle(snapshot, "example");
  const second = createWorkflowBundle(snapshot, "example");

  expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
  expect(first.bundle.bundleHash).toBe(second.bundle.bundleHash);
  expect(first.bundle.manifest).toMatchObject({
    schema: 1,
    workflow: { name: "example" },
    packageHash: snapshot.packageHash,
    runtime: { protocol: 2, pin: workflowRuntimePin(2).runtimeBuildId },
    entry: "SKILL.md",
  });
  expect(first.bundle.manifest.files.map((file) => file.path)).toEqual([
    "SKILL.md",
    "reference/eval-manifest.json",
    "reference/workflow-protocol.json",
  ]);

  const { entries } = openArchive(first.bytes);
  expect(entries.map((entry) => entry.name)).toEqual([
    "bundle.json",
    "package/",
    "package/SKILL.md",
    "package/reference/",
    "package/reference/eval-manifest.json",
    "package/reference/workflow-protocol.json",
  ]);
  for (const entry of entries) {
    expect(entry.uid).toBe(0);
    expect(entry.gid).toBe(0);
    expect(entry.mtime).toBe(0);
    expect(entry.mode).toBe(entry.type === "5" ? 0o755 : 0o644);
  }
  const manifestEntry = entries.find((entry) => entry.name === "bundle.json")!;
  expect(first.bundle.bundleHash).toBe(
    (await import("node:crypto"))
      .createHash("sha256")
      .update(manifestEntry.content)
      .digest("hex"),
  );

  const read = readWorkflowBundle(first.bytes);
  expect(read.bundleHash).toBe(first.bundle.bundleHash);
  expect(read.manifest).toEqual(first.bundle.manifest);
  const sortSnapshot = (value: typeof snapshot) => ({
    ...value,
    inventory: [...value.inventory].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    ),
    files: [...value.files].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    ),
  });
  expect(sortSnapshot(read.snapshot)).toEqual(sortSnapshot(snapshot));
  expect(verifyWorkflowBundle(read)).toEqual(read);
});

it("requires SKILL.md and a workflow name that matches the package protocol", async () => {
  const { snapshot } = await fixture();
  expect(() => createWorkflowBundle(snapshot, "other")).toThrow(/name/iu);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-bundle-test-"));
  folders.push(root);
  await fs.writeFile(path.join(root, "notes.txt"), "No skill here");
  const noSkill = await createPackageSnapshot(
    root,
    await inventoryPackage(root),
  );
  expect(() => createWorkflowBundle(noSkill, "example")).toThrow(/SKILL\.md/u);
});

it("refuses a modified package file and names its path", async () => {
  const { snapshot } = await fixture();
  const { bytes } = createWorkflowBundle(snapshot, "example");
  const { tar, entries } = openArchive(bytes);
  const skill = entries.find((entry) => entry.name === "package/SKILL.md")!;
  replaceAt(tar, skill, "A bundled example.", "A bundled exampl3.");
  expect(() => readWorkflowBundle(gzipSync(tar))).toThrow(/SKILL\.md/u);
});

it("refuses modified manifest fields and names the field", async () => {
  const { snapshot } = await fixture();
  const { bytes } = createWorkflowBundle(snapshot, "example");

  const nameTar = openArchive(bytes);
  const manifest = nameTar.entries.find(
    (entry) => entry.name === "bundle.json",
  )!;
  replaceAt(nameTar.tar, manifest, '"name":"example"', '"name":"examplx"');
  expect(() => readWorkflowBundle(gzipSync(nameTar.tar))).toThrow(
    /workflow[^]*name|name[^]*workflow/iu,
  );

  const runtimeTar = openArchive(bytes);
  const runtimeManifest = runtimeTar.entries.find(
    (entry) => entry.name === "bundle.json",
  )!;
  const pin = workflowRuntimePin(2).runtimeBuildId;
  replaceAt(
    runtimeTar.tar,
    runtimeManifest,
    `"pin":"${pin}"`,
    `"pin":"${pin.slice(0, -1)}x"`,
  );
  expect(() => readWorkflowBundle(gzipSync(runtimeTar.tar))).toThrow(
    /runtime/iu,
  );

  const hashTar = openArchive(bytes);
  const hashManifest = hashTar.entries.find(
    (entry) => entry.name === "bundle.json",
  )!;
  const packageHash = snapshot.packageHash;
  replaceAt(
    hashTar.tar,
    hashManifest,
    `"packageHash":"${packageHash}"`,
    `"packageHash":"${"0".repeat(64)}"`,
  );
  expect(() => readWorkflowBundle(gzipSync(hashTar.tar))).toThrow(
    /packageHash/iu,
  );
});

it("refuses extra and unsafe archive entries before any consumer reads them", async () => {
  const { snapshot } = await fixture();
  const { bytes } = createWorkflowBundle(snapshot, "example");
  const { tar, entries } = openArchive(bytes);
  const insertion = entries.at(-1)!.endOffset;
  const extra = tarEntry("package/extra.txt", Buffer.from("unexpected\n"));
  const withExtra = Buffer.concat([
    tar.subarray(0, insertion),
    extra,
    tar.subarray(insertion),
  ]);
  expect(() => readWorkflowBundle(gzipSync(withExtra))).toThrow(/extra\.txt/u);

  const withRootFile = Buffer.concat([
    tar.subarray(0, insertion),
    tarEntry("unlisted.txt", Buffer.from("unexpected\n")),
    tar.subarray(insertion),
  ]);
  expect(() => readWorkflowBundle(gzipSync(withRootFile))).toThrow(
    /unlisted\.txt/u,
  );

  const withUnsafe = Buffer.concat([
    tar.subarray(0, insertion),
    tarEntry("package/../escape.txt", Buffer.from("unexpected\n")),
    tar.subarray(insertion),
  ]);
  expect(() => readWorkflowBundle(gzipSync(withUnsafe))).toThrow(
    /escape\.txt/u,
  );
});

it("bundles the published package from kernel state deterministically", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-bundle-"));
  folders.push(root);
  const project = path.join(root, "project");
  const published = path.join(project, ".badger", "published", "example");
  await writeFixture(published);
  const inventory = await inventoryPackage(published);
  const hash = await hashDirectory(published);
  const state: CreatorState = {
    schemaVersion: 1,
    name: "example",
    status: "published",
    projectRoot: project,
    planPath: path.join(project, "plan.json"),
    planHash: "0".repeat(64),
    draftPath: path.join(project, "draft.json"),
    currentHash: null,
    candidates: [],
    generated: {
      packageRoot: published,
      protocolPath: path.join(published, "reference", "workflow-protocol.json"),
      evalPath: path.join(published, "eval.yaml"),
      inventory,
    },
    published: {
      hash,
      path: published,
      at: "2026-12-31T00:00:00.000Z",
    },
  };
  await createWorkflowKernel({ projectRoot: project }).writeState(state);
  const firstOut = path.join(root, "first.badgerpkg");
  const secondOut = path.join(root, "second.badgerpkg");
  const first = await bundleWorkflow({
    projectRoot: project,
    name: "example",
    out: firstOut,
    confirmed: true,
  });
  const second = await bundleWorkflow({
    projectRoot: project,
    name: "example",
    out: secondOut,
    confirmed: true,
  });
  expect(first.bundleHash).toBe(second.bundleHash);
  expect(first.packageHash).toBe(hash);
  expect(first.files).toBe(3);
  expect(await fs.readFile(firstOut)).toEqual(await fs.readFile(secondOut));
  const read = readWorkflowBundle(await fs.readFile(firstOut));
  expect(read.bundleHash).toBe(first.bundleHash);
});

it("requires confirmation and a published package before writing a bundle", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-bundle-"));
  folders.push(root);
  const project = path.join(root, "project");
  const state: CreatorState = {
    schemaVersion: 1,
    name: "example",
    status: "draft",
    projectRoot: project,
    planPath: path.join(project, "plan.json"),
    planHash: "0".repeat(64),
    draftPath: path.join(project, "draft.json"),
    currentHash: null,
    candidates: [],
  };
  await createWorkflowKernel({ projectRoot: project }).writeState(state);
  const out = path.join(root, "example.badgerpkg");
  await expect(
    bundleWorkflow({ projectRoot: project, name: "example", out }),
  ).rejects.toThrow(/confirmation/iu);
  await expect(
    bundleWorkflow({
      projectRoot: project,
      name: "example",
      out,
      confirmed: true,
    }),
  ).rejects.toThrow(/published/iu);
  await expect(fs.access(out)).rejects.toMatchObject({ code: "ENOENT" });
});
