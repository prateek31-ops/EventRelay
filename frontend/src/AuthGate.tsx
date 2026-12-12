
import {
    useState,
    useEffect,
    useCallback
} from "react";

import type {
    FormEvent,
    ReactNode
} from "react";

import {
    sessionApi,
    ApiError
} from "./api";

import type {
    AuthSession
} from "./api";

interface AuthGateProps {
    children: (
        session: AuthSession,
        logout: () => Promise<void>,
        expire: () => void
    ) => ReactNode;
}

export default function AuthGate({
    children
}: AuthGateProps) {

    const [session, setSession] =
        useState<AuthSession | null>(null);

    const [loading, setLoading] =
        useState(true);

    const [busy, setBusy] =
        useState(false);

    const [mode, setMode] =
        useState<"login" | "register">("login");

    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");

    // Restore session after browser refresh
    useEffect(() => {

        let active = true;

        async function restoreSession() {
            try {
                const result =
                    await sessionApi<AuthSession>(
                        "/api/auth/me"
                    );

                if (active) {
                    setSession(result);
                }
            }
            catch (err) {
                if (
                    active &&
                    !(err instanceof ApiError &&
                        err.status === 401)
                ) {
                    setError(
                        "Could not connect to EventRelay."
                    );
                }
            }
            finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        void restoreSession();

        return () => {
            active = false;
        };

    }, []);

    // Login or register
    async function handleSubmit(
        event: FormEvent
    ) {
        event.preventDefault();

        setBusy(true);
        setError("");

        try {
            const isRegister =
                mode === "register";

            const result =
                await sessionApi<AuthSession>(
                    isRegister
                        ? "/api/auth/register"
                        : "/api/auth/login",
                    {
                        method: "POST",
                        body: JSON.stringify(
                            isRegister
                                ? {
                                    name,
                                    email,
                                    password
                                }
                                : {
                                    email,
                                    password
                                }
                        )
                    }
                );

            setPassword("");
            setSession(result);
        }
        catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Authentication failed"
            );
        }
        finally {
            setBusy(false);
        }
    }

    // Create a temporary demo workspace
    async function startDemo() {

        setBusy(true);
        setError("");

        try {
            const result =
                await sessionApi<AuthSession>(
                    "/api/auth/demo",
                    {
                        method: "POST"
                    }
                );

            setPassword("");
            setSession(result);
        }
        catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not start demo"
            );
        }
        finally {
            setBusy(false);
        }
    }

    // Revoke current session
    const logout = useCallback(async () => {

        await sessionApi(
            "/api/auth/logout",
            {
                method: "POST"
            }
        );

        setSession(null);
        setPassword("");
        setError("");

    }, []);

    // Handle expired sessions
    const expire = useCallback(() => {

        setSession(null);
        setPassword("");

        setError(
            "Your session has expired. Please sign in again."
        );

    }, []);

    function switchMode() {
        setMode(
            mode === "login"
                ? "register"
                : "login"
        );

        setPassword("");
        setError("");
    }

    // Loading screen
    if (loading) {
        return (
            <main className="login">
                <div className="login-card">
                    <h1>EventRelay</h1>
                    <p>Restoring your session...</p>
                </div>
            </main>
        );
    }

    // Authenticated dashboard
    if (session) {
        return children(
            session,
            logout,
            expire
        );
    }

    // Login and signup screen
    return (
        <main className="login">
            <div className="login-card">

                <div className="brand">
                    <span className="logo">
                        ↗
                    </span>

                    <span>
                        EventRelay

                        <small>
                            DELIVERY CONSOLE
                        </small>
                    </span>
                </div>

                <h1>
                    {mode === "login"
                        ? "Welcome back"
                        : "Create your account"}
                </h1>

                <p>
                    {mode === "login"
                        ? "Sign in to your personal workspace."
                        : "Start building reliable webhook integrations."}
                </p>

                <form onSubmit={handleSubmit}>

                    {mode === "register" && (
                        <>
                            <label htmlFor="name">
                                Full name
                            </label>

                            <input
                                id="name"
                                value={name}
                                onChange={e =>
                                    setName(e.target.value)
                                }
                                minLength={2}
                                maxLength={80}
                                autoComplete="name"
                                placeholder="Your name"
                                required
                            />
                        </>
                    )}

                    <label htmlFor="email">
                        Email address
                    </label>

                    <input
                        id="email"
                        type="email"
                        value={email}
                        onChange={e =>
                            setEmail(e.target.value)
                        }
                        autoComplete="email"
                        maxLength={254}
                        placeholder="you@example.com"
                        required
                    />

                    <label htmlFor="password">
                        Password
                    </label>

                    <input
                        id="password"
                        type="password"
                        value={password}
                        onChange={e =>
                            setPassword(e.target.value)
                        }
                        minLength={
                            mode === "register"
                                ? 12
                                : undefined
                        }
                        maxLength={128}
                        autoComplete={
                            mode === "login"
                                ? "current-password"
                                : "new-password"
                        }
                        placeholder={
                            mode === "register"
                                ? "At least 12 characters"
                                : "Enter your password"
                        }
                        required
                    />

                    {error && (
                        <div
                            className="alert error"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}

                    <button
                        className="primary full"
                        disabled={busy}
                    >
                        {busy
                            ? "Please wait..."
                            : mode === "login"
                                ? "Sign in →"
                                : "Create account →"}
                    </button>

                </form>

                <p style={{
                    textAlign: "center",
                    marginTop: 18
                }}>
                    {mode === "login"
                        ? "New to EventRelay?"
                        : "Already have an account?"}

                    <button
                        type="button"
                        className="subtle"
                        onClick={switchMode}
                        disabled={busy}
                    >
                        {mode === "login"
                            ? "Sign up"
                            : "Sign in"}
                    </button>
                </p>

                <div style={{
                    borderTop:
                        "1px solid var(--border)",
                    paddingTop: 20
                }}>

                    <button
                        type="button"
                        className="full"
                        onClick={() =>
                            void startDemo()
                        }
                        disabled={busy}
                    >
                        ▶ Try live demo
                    </button>

                    <div
                        className="hint"
                        style={{
                            textAlign: "center"
                        }}
                    >
                        Explore EventRelay without
                        registration. Demo workspaces
                        expire after one hour.
                    </div>

                </div>

            </div>
        </main>
    );
}
