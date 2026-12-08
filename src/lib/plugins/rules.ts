/**
 * Plugin validation rules shared by the server (the authority) and the
 * client (a UX pre-check). Isomorphic and dependency-free: no `server-only`,
 * no Node APIs, nothing but the standard `URL` and `TextEncoder` globals, so
 * the same code runs in route handlers and in the browser bundle and both
 * sides always give the same verdict for the same input.
 */

// --- Credentials and custom MCP servers ------------------------------------

/** Longest secret (token, API key, header value) a connection may store. */
export const MAX_SECRET_LENGTH = 4096;
/** Longest URL (custom MCP url, integration baseUrl) a connection may store. */
export const MAX_URL_LENGTH = 2048;
/** Longest display name of a custom MCP server. */
export const MAX_SERVER_NAME_LENGTH = 80;
/** Maximum custom MCP servers per user. */
export const MAX_CUSTOM_MCP_CONNECTIONS = 20;
/** Header a custom MCP secret is sent in: letters, digits and dashes. */
export const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
/** Catalog id of a custom MCP connection (`custom-<uuid>`). */
export const CUSTOM_MCP_ID = /^custom-[0-9a-f-]{36}$/;
/** Connector tokens: printable ASCII without spaces. */
export const CONNECTOR_TOKEN = /^[\x21-\x7E]+$/;
/** Control and format characters (refused in names). Not global: test only. */
export const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

export function isCustomMcpId(id: string): boolean {
  return CUSTOM_MCP_ID.test(id);
}

// --- Environment variables -------------------------------------------------

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const MAX_ENV_NAME_LENGTH = 128;
export const MAX_ENV_VALUE_LENGTH = 8192;
export const MAX_ENV_VARS = 100;
/** The variables the "npm" row of the catalog manages (case-sensitive). */
export const RESERVED_NPM_NAMES = ["NPM_TOKEN", "NPM_RC"] as const;

// --- Skills ----------------------------------------------------------------

export const MAX_SKILLS = 50;
/** Content limit in UTF-8 bytes. */
export const MAX_SKILL_CONTENT_BYTES = 102_400;
export const MAX_SKILL_NAME_LENGTH = 160;
export const MAX_SKILL_DESCRIPTION_LENGTH = 1000;
/** Skill ZIP import: compressed size, entry count and declared expanded size. */
export const MAX_ZIP_BYTES = 1_048_576;
export const MAX_ZIP_ENTRIES = 200;
export const MAX_ZIP_EXPANDED_BYTES = 5 * 1_048_576;

const encoder = new TextEncoder();

/** Length of a string in UTF-8 bytes. */
export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

// --- Public https URLs -----------------------------------------------------

// Private-host rule (custom MCP url and integration baseUrl). These URLs are
// only stored today, but later features may fetch them, so hosts that point
// into the server's own network are refused up front. This is a syntactic
// check only: whoever fetches such a URL later must resolve the name and
// re-check the address (DNS can point a public name at a private address),
// and refuse redirects to private hosts.

/** [network, prefix length] for IPv4 ranges that are not public unicast. */
const PRIVATE_IPV4_CIDRS: readonly [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (cloud metadata)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, includes 255.255.255.255
];

const DOTTED_QUAD = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** A dotted-quad IPv4 address as an unsigned 32-bit number, or null. */
function ipv4ToNumber(text: string): number | null {
  const match = DOTTED_QUAD.exec(text);
  if (!match) {
    return null;
  }
  let value = 0;
  for (const part of match.slice(1)) {
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    value = value * 256 + octet;
  }
  return value;
}

const PRIVATE_IPV4_RANGES = PRIVATE_IPV4_CIDRS.map(([network, bits]) => {
  const size = 2 ** (32 - bits);
  return { start: ipv4ToNumber(network) ?? 0, size };
});

function isPrivateIpv4(value: number): boolean {
  return PRIVATE_IPV4_RANGES.some(
    ({ start, size }) => value >= start && value < start + size,
  );
}

const HEXTET = /^[0-9a-f]{1,4}$/;

function parseHextets(text: string): number[] | null {
  if (text === "") {
    return [];
  }
  const out: number[] = [];
  for (const part of text.split(":")) {
    if (!HEXTET.test(part)) {
      return null;
    }
    out.push(Number.parseInt(part, 16));
  }
  return out;
}

/** An IPv6 address (no brackets, lower case) as 8 hextets, or null. */
function parseIpv6(text: string): number[] | null {
  let address = text;
  // An embedded dotted quad at the end (e.g. `::ffff:127.0.0.1`).
  const lastColon = address.lastIndexOf(":");
  const tail = address.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = ipv4ToNumber(tail);
    if (v4 === null) {
      return null;
    }
    address = `${address.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = address.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = parseHextets(halves[0] ?? "");
  const rest = halves.length === 2 ? parseHextets(halves[1] ?? "") : [];
  if (head === null || rest === null) {
    return null;
  }
  if (halves.length === 1) {
    return head.length === 8 ? head : null;
  }
  const missing = 8 - head.length - rest.length;
  if (missing < 1) {
    return null;
  }
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

function isPrivateIpv6(h: number[]): boolean {
  const [h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0] = h;
  const firstFiveZero = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0;
  return (
    // ::/96: unspecified `::`, loopback `::1` and IPv4-compatible `::a.b.c.d`
    (firstFiveZero && h4 === 0 && h5 === 0) ||
    // ::ffff:0:0/96: IPv4-mapped
    (firstFiveZero && h4 === 0 && h5 === 0xffff) ||
    // 64:ff9b::/96 (NAT64) and 64:ff9b:1::/48 (local-use NAT64)
    (h0 === 0x64 &&
      h1 === 0xff9b &&
      h2 === 0 &&
      h3 === 0 &&
      h4 === 0 &&
      h5 === 0) ||
    (h0 === 0x64 && h1 === 0xff9b && h2 === 1) ||
    // ::ffff:0:0:0/96 (IPv4-translated), 2002::/16 (6to4) and 2001::/32
    // (Teredo): each can carry a private IPv4 address inside.
    (firstFiveZero && h4 === 0xffff && h5 === 0) ||
    h0 === 0x2002 ||
    (h0 === 0x2001 && h1 === 0) ||
    // fc00::/7 unique local
    (h0 & 0xfe00) === 0xfc00 ||
    // fe80::/10 link-local and fec0::/10 site-local (deprecated)
    (h0 & 0xffc0) === 0xfe80 ||
    (h0 & 0xffc0) === 0xfec0 ||
    // ff00::/8 multicast
    (h0 & 0xff00) === 0xff00
  );
}

/**
 * Whether a URL hostname (as `new URL(...).hostname` gives it) points into a
 * private, loopback, link-local or otherwise non-public network: `localhost`
 * and `*.localhost`, `*.local`, `*.internal`, single-label names (no dot),
 * the IPv4 ranges listed above and IPv6 `::/96` (unspecified, loopback,
 * IPv4-compatible), IPv4-mapped `::ffff:0:0/96`, NAT64 `64:ff9b::/96` and
 * `64:ff9b:1::/48`, `::ffff:0:0:0/96`, 6to4 `2002::/16`, Teredo `2001::/32`,
 * `fc00::/7`, `fe80::/10`, `fec0::/10` and `ff00::/8`.
 * Trailing dots are ignored (`localhost..` is `localhost`).
 */
export function isPrivateHost(hostname: string): boolean {
  let host = hostname.toLowerCase();
  const stripped = host.replace(/\.+$/, "");
  if (stripped !== host) {
    // Re-normalize what is left (e.g. `127.0.0.1..` or `0x7f.1..`) the way
    // the URL parser would; a name it refuses is not a public host either.
    if (stripped === "") {
      return true;
    }
    try {
      host = new URL(`https://${stripped}/`).hostname;
    } catch {
      return true;
    }
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    const hextets = parseIpv6(host.slice(1, -1));
    return hextets === null || isPrivateIpv6(hextets);
  }
  const v4 = ipv4ToNumber(host);
  if (v4 !== null) {
    return isPrivateIpv4(v4);
  }
  return (
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  );
}

export type HttpsUrlProblem =
  | "missing"
  | "invalid"
  | "not-https"
  | "credentials"
  | "fragment"
  | "private";

/**
 * Why a URL cannot be stored, or null when it is a public https URL. The
 * value is trimmed first. `allowPrivate` skips the private-host rule only.
 */
export function httpsUrlProblem(
  value: string,
  { allowPrivate = false }: { allowPrivate?: boolean } = {},
): HttpsUrlProblem | null {
  const raw = value.trim();
  if (raw === "") {
    return "missing";
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "https:") {
    return "not-https";
  }
  if (url.username || url.password) {
    return "credentials";
  }
  if (raw.includes("#")) {
    return "fragment";
  }
  if (!allowPrivate && isPrivateHost(url.hostname)) {
    return "private";
  }
  return null;
}

/** What each problem means, worded to follow "The URL" or a field name. */
export const HTTPS_URL_PROBLEM_TEXT: Record<HttpsUrlProblem, string> = {
  missing: "is required",
  invalid: "must be a valid URL",
  "not-https": "must start with https://",
  credentials: "must not contain credentials",
  fragment: "must not contain a fragment",
  private: "must be a public https address (not a private or local one)",
};
