
import type {
    FastifyInstance,
    FastifyReply,
    FastifyRequest
} from "fastify";

import { prisma } from "../db.js";

import {
    hashPassword,
    verifyPassword,
    generateSessionToken,
    hashToken,
    normalizeEmail,
    SESSION_COOKIE,
    SESSION_DURATION_MS
} from "../auth.js";

const cookieOptions = {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true",
    sameSite: "strict" as const,
    path: "/"
};

const authRateLimit = {
    config: {
        rateLimit: {
            max: 5,
            timeWindow: "1 minute"
        }
    }
};

function setSessionCookie(
    reply: FastifyReply,
    token: string
) {
    reply.setCookie(SESSION_COOKIE, token, {
        ...cookieOptions,
        maxAge: SESSION_DURATION_MS / 1000
    });
}

function validEmail(email: string): boolean {
    return (
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    );
}

function validPassword(password: string): boolean {
    return password.length >= 12 &&
        password.length <= 128;
}

// Retrieve the authenticated session
export async function findSession(
    request: FastifyRequest
) {
    const token = request.cookies[SESSION_COOKIE];

    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
        return null;
    }

    const session = await prisma.session.findUnique({
        where: {
            tokenHash: hashToken(token)
        },
        include: {
            workspace: {
                include: {
                    user: {
                        select: {
                            id: true,
                            name: true,
                            email: true
                        }
                    }
                }
            }
        }
    });

    if (
        !session ||
        session.expiresAt <= new Date()
    ) {
        return null;
    }

    if (
        session.workspace.expiresAt &&
        session.workspace.expiresAt <= new Date()
    ) {
        return null;
    }

    return session;
}

export default async function authRoutes(
    app: FastifyInstance
) {
    // Protect authentication responses and
    // reject cross-origin browser mutations
    app.addHook("onRequest", async (req, reply) => {
        reply.header("Cache-Control", "no-store");

        if (req.method === "GET") return;

        const allowedOrigins = new Set([
            "http://localhost:8080",
            "http://127.0.0.1:8080",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            process.env.APP_ORIGIN
        ]);

        const origin = req.headers.origin;

        if (
            req.headers["sec-fetch-site"] === "cross-site" ||
            (origin && !allowedOrigins.has(origin))
        ) {
            return reply.code(403).send({
                message: "Origin not allowed"
            });
        }
    });

    // ==========================
    // REGISTER
    // ==========================

    app.post<{
        Body: {
            name: string;
            email: string;
            password: string;
        };
    }>(
        "/api/auth/register",
        authRateLimit,
        async (req, reply) => {
            const { name, email, password } =
                req.body ?? {};

            if (
                typeof name !== "string" ||
                typeof email !== "string" ||
                typeof password !== "string" ||
                name.trim().length < 2 ||
                name.trim().length > 80 ||
                !validEmail(normalizeEmail(email)) ||
                !validPassword(password)
            ) {
                return reply.code(400).send({
                    message:
                        "Enter a valid name, email and password of 12–128 characters."
                });
            }

            const normalizedEmail =
                normalizeEmail(email);

            const existing = await prisma.user.findUnique({
                where: { email: normalizedEmail },
                select: { id: true }
            });

            if (existing) {
                return reply.code(409).send({
                    message: "Account already exists"
                });
            }

            const passwordHash =
                await hashPassword(password);

            const token = generateSessionToken();

            try {
                const result = await prisma.$transaction(
                    async (tx) => {
                        const workspace =
                            await tx.workspace.create({
                                data: {
                                    name: `${name.trim()}'s Workspace`
                                }
                            });

                        const user = await tx.user.create({
                            data: {
                                name: name.trim(),
                                email: normalizedEmail,
                                passwordHash,
                                workspaceId: workspace.id
                            },
                            select: {
                                id: true,
                                name: true,
                                email: true
                            }
                        });

                        await tx.session.create({
                            data: {
                                workspaceId: workspace.id,
                                tokenHash: hashToken(token),
                                expiresAt: new Date(
                                    Date.now() +
                                    SESSION_DURATION_MS
                                )
                            }
                        });

                        return { user, workspace };
                    }
                );

                setSessionCookie(reply, token);

                return reply.code(201).send({
                    message: "Account created successfully",
                    ...result
                });
            }
            catch (error) {
                if (
                    typeof error === "object" &&
                    error !== null &&
                    "code" in error &&
                    error.code === "P2002"
                ) {
                    return reply.code(409).send({
                        message: "Account already exists"
                    });
                }

                throw error;
            }
        }
    );

    // ==========================
    // LOGIN
    // ==========================

    app.post<{
        Body: {
            email: string;
            password: string;
        };
    }>(
        "/api/auth/login",
        authRateLimit,
        async (req, reply) => {
            const { email, password } =
                req.body ?? {};

            if (
                typeof email !== "string" ||
                typeof password !== "string" ||
                !validEmail(normalizeEmail(email)) ||
                !validPassword(password)
            ) {
                return reply.code(400).send({
                    message: "Invalid login details"
                });
            }

            const user = await prisma.user.findUnique({
                where: {
                    email: normalizeEmail(email)
                },
                include: {
                    workspace: true
                }
            });

            // Perform password hashing even for an unknown email
            const dummyHash =
                `scrypt$${"0".repeat(32)}$${"0".repeat(128)}`;

            const passwordMatches =
                await verifyPassword(
                    password,
                    user?.passwordHash ?? dummyHash
                );

            if (!user || !passwordMatches) {
                return reply.code(401).send({
                    message: "Invalid email or password"
                });
            }

            const token = generateSessionToken();

            await prisma.session.create({
                data: {
                    workspaceId: user.workspaceId,
                    tokenHash: hashToken(token),
                    expiresAt: new Date(
                        Date.now() + SESSION_DURATION_MS
                    )
                }
            });

            setSessionCookie(reply, token);

            return {
                message: "Login successful",
                user: {
                    id: user.id,
                    name: user.name,
                    email: user.email
                },
                workspace: user.workspace
            };
        }
    );

    // ==========================
    // CURRENT SESSION
    // ==========================

    app.get("/api/auth/me", async (req, reply) => {
        const session = await findSession(req);

        if (!session) {
            return reply.code(401).send({
                message: "Not authenticated"
            });
        }

        const { user, ...workspace } =
            session.workspace;

        return {
            user,
            workspace
        };
    });

    // ==========================
    // LOGOUT
    // ==========================

    app.post("/api/auth/logout", async (req, reply) => {
        const token = req.cookies[SESSION_COOKIE];

        if (token) {
            await prisma.session.deleteMany({
                where: {
                    tokenHash: hashToken(token)
                }
            });
        }

        reply.clearCookie(
            SESSION_COOKIE,
            cookieOptions
        );

        return {
            message: "Logged out successfully"
        };
    });
}
