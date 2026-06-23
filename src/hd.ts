/**
 * Home Depot Canada HTTP transport.
 *
 * homedepot.ca/api/* sits behind Akamai Bot Manager, which gates requests on
 * both the HTTP version and the client's TLS (JA3) fingerprint. Node's native
 * HTTP stack (fetch/undici, node:http2) is rejected with 403; only curl's
 * fingerprint over HTTP/2 is allowlisted. So every request shells out to
 * `curl --http2`. No cookies are required for the public search APIs.
 */
import { execFile } from "node:child_process";

export const BASE = "https://www.homedepot.ca";

/** Browser-like headers that Akamai accepts (Firefox profile). */
const HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-GB,en;q=0.5",
  Referer: "https://www.homedepot.ca/en/home.html",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

export class HDError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "HDError";
  }
}

/** GET a homedepot.ca path (relative, starting with "/") and parse JSON. */
export async function hdGet<T = unknown>(
  path: string,
  { timeoutMs = 25_000 }: { timeoutMs?: number } = {},
): Promise<T> {
  const url = path.startsWith("http") ? path : BASE + path;

  const args = [
    "--http2",
    "--compressed",
    "--silent",
    "--show-error",
    "--max-time",
    String(Math.ceil(timeoutMs / 1000)),
    // Write the HTTP status code on its own trailing line after the body.
    "--write-out",
    "\n%{http_code}",
  ];
  for (const [k, v] of Object.entries(HEADERS)) {
    args.push("-H", `${k}: ${v}`);
  }
  args.push(url);

  const { stdout } = await execFileAsync("curl", args, {
    timeoutMs: timeoutMs + 5_000,
    maxBuffer: 32 * 1024 * 1024,
  });

  // Split off the status code we appended via --write-out.
  const nl = stdout.lastIndexOf("\n");
  const body = nl >= 0 ? stdout.slice(0, nl) : stdout;
  const status = parseInt(nl >= 0 ? stdout.slice(nl + 1).trim() : "0", 10);

  if (status < 200 || status >= 300) {
    const snippet = body.slice(0, 200).replace(/\s+/g, " ").trim();
    throw new HDError(
      `Home Depot API returned HTTP ${status}${snippet ? `: ${snippet}` : ""}`,
      status,
    );
  }

  try {
    return JSON.parse(body) as T;
  } catch {
    throw new HDError(
      `Failed to parse JSON from ${url} (HTTP ${status}, ${body.length} bytes)`,
      status,
    );
  }
}

function execFileAsync(
  cmd: string,
  args: string[],
  opts: { timeoutMs: number; maxBuffer: number },
): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: opts.timeoutMs, maxBuffer: opts.maxBuffer, encoding: "utf8" },
      (err, stdout) => {
        if (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") {
            reject(new HDError("`curl` not found on PATH — it is required to reach the Home Depot API."));
          } else {
            reject(new HDError(`curl failed: ${err.message}`));
          }
          return;
        }
        resolve({ stdout });
      },
    );
  });
}

/** Build a query string from a params object, skipping undefined values. */
export function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") sp.set(k, String(v));
  }
  return sp.toString();
}
