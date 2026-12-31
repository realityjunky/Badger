import { antigravityHost } from "./antigravity.js";
import { claudeHost } from "./claude.js";
import { codexHost } from "./codex.js";
import { genericHost } from "./generic.js";
import { workbuddyHost } from "./workbuddy.js";
import type { HostDescriptor } from "./types.js";

/** Registered host descriptors. Tests may add a descriptor with registerHost. */
export const hosts: HostDescriptor[] = [
  claudeHost,
  codexHost,
  workbuddyHost,
  antigravityHost,
  genericHost,
];

export function listHosts(): HostDescriptor[] {
  return [...hosts];
}

export function resolveHost(id: string): HostDescriptor {
  const host = hosts.find((descriptor) => descriptor.id === id);
  if (!host) throw new Error("Select a supported Agent host");
  return host;
}

/** Register a descriptor for one test scope; returns an unregister function. */
export function registerHost(descriptor: HostDescriptor): () => void {
  if (hosts.some((host) => host.id === descriptor.id))
    throw new Error(`Agent host ${descriptor.id} is already registered`);
  hosts.push(descriptor);
  return () => {
    const index = hosts.indexOf(descriptor);
    if (index >= 0) hosts.splice(index, 1);
  };
}

export type {
  AgentHost,
  HostDescriptor,
  HostMcpEntry,
  HostRoots,
  InstallScope,
  McpEntryOptions,
} from "./types.js";
