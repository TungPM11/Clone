import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import { BlockedAddressError, safeFetch } from "../safe-fetch";

const init = { method: "POST" as const, headers: {}, body: "{}" };

const resolvesTo =
  (...addresses: string[]) =>
  (_: string, callback: (e: Error | null, a: LookupAddress[]) => void) =>
    callback(
      null,
      addresses.map((address) => ({
        address,
        family: address.includes(":") ? 6 : 4,
      })),
    );

describe("safeFetch", () => {
  it.each([
    "http://example.com/mcp",
    "https://127.0.0.1/mcp",
    "https://[::1]/mcp",
    "https://localhost/mcp",
  ])("refuses %s", async (url) => {
    await expect(safeFetch(url, init)).rejects.toThrow(BlockedAddressError);
  });

  it.each([
    [["127.0.0.1"]],
    [["169.254.169.254"]],
    [["fd00::1"]],
    [["::ffff:10.0.0.1"]],
    // One private answer among public ones is enough.
    [["93.184.216.34", "192.168.1.1"]],
    [[]],
  ])("refuses a name that resolves to %j", async (addresses) => {
    await expect(
      safeFetch("https://mcp.example.com/", init, resolvesTo(...addresses)),
    ).rejects.toThrow(BlockedAddressError);
  });
});
