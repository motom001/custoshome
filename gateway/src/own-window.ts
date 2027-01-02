import type { Handler } from "@basis-app/server";

const ANCESTORS = "frame-ancestors";

/** Every page of CustosHome opens only in a tab or window of its own, never as a part of another page. */
export const inOwnWindow =
  (handler: Handler): Handler =>
  async (request, info) => {
    const response = await handler(request, info);
    if (!response?.headers.get("content-type")?.startsWith("text/html")) return response;
    const headers = new Headers(response.headers);
    const policy = headers.get("content-security-policy");
    if (!policy?.includes(ANCESTORS))
      headers.set(
        "content-security-policy",
        [...(policy ? [policy] : []), `${ANCESTORS} 'none'`].join("; "),
      );
    headers.set("x-frame-options", "DENY");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
