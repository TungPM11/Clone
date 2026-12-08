import "server-only";

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { httpsUrlProblem, isPrivateHost } from "@/lib/plugins/rules";

/** The URL, or an address its name resolves to, is not on the public internet. */
export class BlockedAddressError extends Error {
  constructor() {
    super("The address is not a public https address");
    this.name = "BlockedAddressError";
  }
}

export interface SafeRequestInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}

export type SafeFetch = (
  url: string,
  init: SafeRequestInit,
) => Promise<Response>;

type Resolve = (
  hostname: string,
  callback: (error: Error | null, addresses: LookupAddress[]) => void,
) => void;

const resolveAll: Resolve = (hostname, callback) =>
  dnsLookup(hostname, { all: true }, callback);

const isPrivateAddress = ({ address, family }: LookupAddress) =>
  isPrivateHost(family === 6 ? `[${address}]` : address);

/**
 * The lookup the socket itself uses, so the checked address is the one that is
 * connected to (a second DNS answer cannot slip in between). One private
 * address among the answers refuses the whole name.
 */
export function guardedLookup(resolve: Resolve = resolveAll): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, (error, addresses) => {
      const [first] = addresses ?? [];
      if (error || !first || addresses.some(isPrivateAddress)) {
        callback(error ?? new BlockedAddressError(), "", 4);
      } else if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };
}

const NO_BODY = new Set([204, 205, 304]);

function toResponse(res: IncomingMessage): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (typeof value === "string") {
      headers.set(name, value);
    }
  }
  const status = res.statusCode ?? 0;
  if (NO_BODY.has(status)) {
    res.resume();
    return new Response(null, { status, headers });
  }
  return new Response(Readable.toWeb(res) as ReadableStream, {
    status,
    headers,
  });
}

/**
 * One POST to a user-supplied URL: public https only, never following a
 * redirect (the 3xx is returned as it is). The caller caps what it reads.
 */
export function safeFetch(
  url: string,
  init: SafeRequestInit,
  resolve?: Resolve,
): Promise<Response> {
  // IP literals never reach the lookup, so they are refused here.
  if (httpsUrlProblem(url) !== null) {
    return Promise.reject(new BlockedAddressError());
  }
  return new Promise((done, fail) => {
    const req = request(
      url,
      {
        method: init.method,
        headers: init.headers,
        signal: init.signal,
        lookup: guardedLookup(resolve),
        // A fresh connection every time: no reused socket skips the lookup.
        agent: false,
      },
      (res) => {
        try {
          done(toResponse(res));
        } catch (error) {
          res.destroy();
          fail(error);
        }
      },
    );
    req.on("error", fail);
    req.end(init.body);
  });
}
