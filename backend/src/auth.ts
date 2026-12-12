
import {
    randomBytes,
    scrypt,
    timingSafeEqual,
    createHash
} from "node:crypto";

const KEY_LENGTH = 64;

const SCRYPT_OPTIONS = {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 256 * 1024 * 1024
};

export const SESSION_COOKIE = "eventrelay_session";

export const SESSION_DURATION_MS =
    7 * 24 * 60 * 60 * 1000;

export const DEMO_DURATION_MS =
    60 * 60 * 1000;

// Derive a secure password hash
function deriveKey(
    password: string,
    salt: string
): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(
            password,
            salt,
            KEY_LENGTH,
            SCRYPT_OPTIONS,
            (error, derivedKey) => {
                if (error) {
                    reject(error);
                    return;
                }

                resolve(derivedKey);
            }
        );
    });
}

// Hash password before storing it
export async function hashPassword(
    password: string
): Promise<string> {
    const salt = randomBytes(16).toString("hex");

    const hash = await deriveKey(password, salt);

    return `scrypt$${salt}$${hash.toString("hex")}`;
}

// Verify password during login
export async function verifyPassword(
    password: string,
    storedHash: string
): Promise<boolean> {
    const parts = storedHash.split("$");

    if (parts.length !== 3) {
        return false;
    }

    const [algorithm, salt, hash] = parts;

    if (
        algorithm !== "scrypt" ||
        !salt ||
        !hash ||
        !/^[a-f0-9]{32}$/.test(salt) ||
        !/^[a-f0-9]{128}$/.test(hash)
    ) {
        return false;
    }

    const storedKey = Buffer.from(hash, "hex");

    const derivedKey = await deriveKey(password, salt);

    return timingSafeEqual(storedKey, derivedKey);
}

// Generate a random login session token
export function generateSessionToken(): string {
    return randomBytes(32).toString("hex");
}

// Generate a personal API key
export function generateApiKey(): string {
    return `er_live_${randomBytes(32).toString("hex")}`;
}

// Hash tokens before storing them
export function hashToken(token: string): string {
    return createHash("sha256")
        .update(token)
        .digest("hex");
}

// Normalize email addresses
export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}
