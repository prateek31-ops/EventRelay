export const statuses = ['PENDING', 'PROCESSING', 'RETRYING', 'SUCCEEDED', 'DEAD_LETTER'] as const;
export type Status = typeof statuses[number];
export interface Stats { totalEvents: number; totalDestinations: number; enabledDestinations: number; totalDeliveries: number; totalAttempts: number; successRate: number; deliveries: Record<Status, number> }
export interface EventRecord { id: string; sourceEventId: string; event: string; data: unknown; createdAt: string; _count?: { deliveries: number } }
export interface Destination { id: string; name: string; url: string; enabled: boolean; createdAt: string; updatedAt: string }
export interface Attempt { id: string; attemptNumber: number; success: boolean; statusCode: number | null; error: string | null; durationMs: number; createdAt: string }
export interface Delivery { id: string; event: EventRecord; destination: Destination; status: Status; attemptCount: number; maxAttempts: number; replayCount: number; cycleStartAttempt: number; lastError: string | null; nextAttemptAt: string | null; deliveredAt: string | null; createdAt: string; attempts?: Attempt[] }
export class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }
export async function api<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers); headers.set('x-api-key', key); if (init.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(path, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(15000) });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new ApiError(response.status, body?.message ?? `HTTP ${response.status}`);
    if (body === null) throw new Error('Unexpected response from backend');
    return body as T;
}

export interface AuthUser {
    id: string;
    name: string;
    email: string;
}

export interface Workspace {
    id: string;
    name: string;
    isDemo: boolean;
    expiresAt: string | null;
    createdAt: string;
}

export interface AuthSession {
    user: AuthUser | null;
    workspace: Workspace;
}

export interface ApiKeyRecord {
    id: string;
    name: string;
    prefix: string;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
}

// Session-based API client
export async function sessionApi<T>(
    path: string,
    init: RequestInit = {}
): Promise<T> {

    const headers = new Headers(init.headers);

    if (init.body) {
        headers.set(
            "Content-Type",
            "application/json"
        );
    }

    const response = await fetch(path, {
        ...init,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        signal:
            init.signal ??
            AbortSignal.timeout(15000)
    });

    const body = await response
        .json()
        .catch(() => null);

    if (!response.ok) {
        throw new ApiError(
            response.status,
            body?.message ??
            `HTTP ${response.status}`
        );
    }

    if (body === null) {
        throw new Error(
            "Unexpected response from backend"
        );
    }

    return body as T;
}
