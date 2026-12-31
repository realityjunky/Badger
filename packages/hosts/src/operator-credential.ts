import { promises as fs } from "node:fs";
import { deploymentUrl } from "./configuration.js";
import { resolveHost } from "./hosts/index.js";

export async function operatorCredential(deployment: string, host?: string) {
  if (host !== undefined && resolveHost(host).tokenForwarding === "none")
    throw new Error("This Agent host does not use the system credential store");
  const url = deploymentUrl(deployment);
  if (
    process.platform === "linux" &&
    !process.env["DBUS_SESSION_BUS_ADDRESS"]
  ) {
    const bus = `/run/user/${process.getuid!()}/bus`;
    if ((await fs.stat(bus).catch(() => null))?.isSocket())
      process.env["DBUS_SESSION_BUS_ADDRESS"] = `unix:path=${bus}`;
  }
  const { AsyncEntry } = await import("@napi-rs/keyring");
  return new AsyncEntry("Badger Operator", url, {
    linux: { store: "secret-service" },
  });
}

export async function readOperatorToken(deployment: string): Promise<string> {
  const credential = await operatorCredential(deployment);
  return (await credential.getPassword()) ?? "";
}
