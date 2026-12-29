import {
  authenticateMcpRequest,
  type VerifiedPrincipal,
} from "@/lib/api/v1/executor";
import {
  apiProblem,
  createApiRequestId,
  problemResponse,
} from "@/lib/api/v1/problems";
import { handleMcpPayload } from "@/lib/mcp/server";
import { mcpSiteOrigin } from "@/lib/mcp/oauth";

const MAX_BODY_BYTES = 1_048_576;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, X-Request-Id, WWW-Authenticate",
};

function responseHeaders(
  requestId: string,
  principal?: VerifiedPrincipal,
): Headers {
  const headers = new Headers({
    ...CORS_HEADERS,
    "Cache-Control": "private, no-store",
    "X-Request-Id": requestId,
    "X-Content-Type-Options": "nosniff",
  });
  if (principal?.rateLimitMax !== null && principal?.rateLimitMax !== undefined) {
    headers.set("X-RateLimit-Limit", String(principal.rateLimitMax));
  }
  if (
    principal?.rateLimitResetAt !== null &&
    principal?.rateLimitResetAt !== undefined
  ) {
    headers.set(
      "X-RateLimit-Reset",
      String(Math.ceil(principal.rateLimitResetAt / 1_000)),
    );
  }
  return headers;
}

async function readJsonBody(request: Request): Promise<string> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    ?.trim();
  if (contentType !== "application/json") {
    apiProblem({
      status: 415,
      code: "unsupported_media_type",
      title: "Unsupported media type",
      detail: "Set Content-Type to application/json.",
    });
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength) {
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length < 0) {
      apiProblem({
        status: 400,
        code: "invalid_content_length",
        title: "Invalid Content-Length",
        detail: "The Content-Length header is invalid.",
      });
    }
    if (length > MAX_BODY_BYTES) {
      apiProblem({
        status: 413,
        code: "request_too_large",
        title: "Request body too large",
        detail: "JSON-RPC request bodies may not exceed 1 MB.",
      });
    }
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      apiProblem({
        status: 413,
        code: "request_too_large",
        title: "Request body too large",
        detail: "JSON-RPC request bodies may not exceed 1 MB.",
      });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    apiProblem({
      status: 400,
      code: "invalid_json_encoding",
      title: "Invalid JSON encoding",
      detail: "JSON-RPC request bodies must use UTF-8.",
    });
  }
}

export async function POST(request: Request) {
  const requestId = createApiRequestId();
  try {
    const { client, principal } = await authenticateMcpRequest(
      request,
      requestId,
    );
    const rawBody = await readJsonBody(request);
    const result = await handleMcpPayload(rawBody, client);
    const headers = responseHeaders(requestId, principal);
    if (result.body === null) {
      return new Response(null, { status: result.status, headers });
    }
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers,
    });
  } catch (error) {
    const response = problemResponse({
      error,
      requestId,
      instance: new URL(request.url).pathname,
    });
    for (const [key, value] of Object.entries(CORS_HEADERS)) {
      response.headers.set(key, value);
    }
    if (response.status === 401) {
      // Points MCP clients to the OAuth login (RFC 9728).
      const challenge = response.headers.get("WWW-Authenticate") ?? "Bearer";
      const metadataUrl = new URL(
        "/.well-known/oauth-protected-resource/api/mcp",
        mcpSiteOrigin(request),
      );
      response.headers.set(
        "WWW-Authenticate",
        `${challenge}, resource_metadata="${metadataUrl}"`.replace(
          /^Bearer, /,
          "Bearer ",
        ),
      );
    }
    return response;
  }
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "private, no-store",
    },
  });
}

export function GET() {
  return new Response(null, {
    status: 405,
    headers: {
      ...CORS_HEADERS,
      Allow: "POST, DELETE, OPTIONS",
      "Cache-Control": "private, no-store",
    },
  });
}

export function DELETE() {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "private, no-store",
    },
  });
}
