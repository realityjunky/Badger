import { promises as fs } from "node:fs";
import { deploymentUrl } from "./configuration.js";

export async function operatorCredential(deployment: string) {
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
