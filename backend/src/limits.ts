export const LIMITS = {
    MAX_PAYLOAD_BYTES: 16 * 1024,

    DEMO: {
        MAX_EVENTS: 30,
        MAX_REPLAYS: 2,
        MAX_API_KEYS: 0
    },

    REGISTERED: {
        MAX_EVENTS: 500,
        MAX_REPLAYS: 5,
        MAX_API_KEYS: 5
    }
} as const;

export function getWorkspaceLimits(isDemo: boolean) {
    return isDemo
        ? LIMITS.DEMO
        : LIMITS.REGISTERED;
}

export class WorkspaceLimitError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "WorkspaceLimitError";
    }
}