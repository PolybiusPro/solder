// SPDX-License-Identifier: GPL-3.0-or-later
// Patched module source is evaluated, so script-src needs 'unsafe-eval'. Nothing else changes.

const HEADER = "content-security-policy";

export function allowEval(policy: string): string {
    return policy.replace(/(^|;)(\s*script-src\s[^;]*)/, (match, separator: string, directive: string) =>
        directive.includes("'unsafe-eval'") ? match : `${separator}${directive} 'unsafe-eval'`,
    );
}

type Handler = (request: Request) => Response | Promise<Response>;

export function relaxHandler(handler: Handler): (request: Request) => Promise<Response> {
    return async request => {
        const response = await handler(request);
        const policy = response.headers.get(HEADER);
        if (!policy) return response;
        const headers = new Headers(response.headers);
        headers.set(HEADER, allowEval(policy));
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    };
}
