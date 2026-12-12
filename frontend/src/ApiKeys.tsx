
import {
    useState,
    useEffect,
    useCallback
} from "react";

import type { FormEvent } from "react";

import {
    sessionApi,
    ApiError
} from "./api";

import type { ApiKeyRecord } from "./api";

interface Props {
    isDemo: boolean;
    expire: () => void;
}

export default function ApiKeys({
    isDemo,
    expire
}: Props) {

    const [keys, setKeys] =
        useState<ApiKeyRecord[]>([]);

    const [name, setName] =
        useState("");

    const [newKey, setNewKey] =
        useState("");

    const [busy, setBusy] =
        useState(false);

    const [error, setError] =
        useState("");

    const [notice, setNotice] =
        useState("");

    const handleError = useCallback(
        (err: unknown) => {

            if (
                err instanceof ApiError &&
                err.status === 401
            ) {
                expire();
                return;
            }

            setError(
                err instanceof Error
                    ? err.message
                    : "Something went wrong"
            );

        }, [expire]
    );

    // Load personal API keys
    const loadKeys = useCallback(async () => {

        if (isDemo) return;

        try {
            const result =
                await sessionApi<{
                    keys: ApiKeyRecord[]
                }>("/api/keys");

            setKeys(result.keys);
        }
        catch (err) {
            handleError(err);
        }

    }, [isDemo, handleError]);

    useEffect(() => {
        void loadKeys();
    }, [loadKeys]);

    // Generate a new API key
    async function createKey(e: FormEvent) {

        e.preventDefault();

        setBusy(true);
        setError("");
        setNotice("");
        setNewKey("");

        try {
            const result =
                await sessionApi<{
                    apiKey: string;
                    record: ApiKeyRecord;
                }>("/api/keys", {
                    method: "POST",
                    body: JSON.stringify({
                        name: name.trim()
                    })
                });

            setNewKey(result.apiKey);
            setName("");

            setNotice(
                "API key created successfully."
            );

            await loadKeys();
        }
        catch (err) {
            handleError(err);
        }
        finally {
            setBusy(false);
        }
    }

    // Copy newly generated key
    async function copyKey() {
        try {
            await navigator.clipboard.writeText(
                newKey
            );

            setNotice("API key copied.");
        }
        catch {
            setNotice(
                "Select and copy the key manually."
            );
        }
    }

    // Revoke an existing key
    async function revokeKey(id: string) {

        const confirmed = window.confirm(
            "Revoke this API key? Applications using it will lose access."
        );

        if (!confirmed) return;

        setBusy(true);
        setError("");
        setNotice("");

        try {
            await sessionApi(
                `/api/keys/${encodeURIComponent(id)}`,
                {
                    method: "DELETE"
                }
            );

            setNewKey("");
            setNotice(
                "API key revoked successfully."
            );

            await loadKeys();
        }
        catch (err) {
            handleError(err);
        }
        finally {
            setBusy(false);
        }
    }

    // Demo users cannot create API keys
    if (isDemo) {
        return (
            <section className="panel">
                <h2>API Keys</h2>

                <p className="muted">
                    API key management is available
                    only to registered users.
                </p>

                <p>
                    Sign out and create a free account
                    to generate your own API keys.
                </p>
            </section>
        );
    }

    return (
        <>

            {error && (
                <div className="alert error"
                    role="alert">
                    {error}
                </div>
            )}

            {notice && (
                <div className="alert success"
                    role="status">
                    {notice}
                </div>
            )}

            <section className="panel">

                <div className="panel-head">
                    <div>
                        <h2>Create API key</h2>

                        <p>
                            Connect external applications
                            to your EventRelay workspace.
                        </p>
                    </div>
                </div>

                <form
                    className="form-grid"
                    onSubmit={createKey}
                >
                    <div className="wide">

                        <label htmlFor="key-name">
                            Key name
                        </label>

                        <input
                            id="key-name"
                            value={name}
                            onChange={e =>
                                setName(e.target.value)
                            }
                            placeholder="Development key"
                            maxLength={80}
                            required
                        />

                    </div>

                    <div className="wide">
                        <button
                            className="primary"
                            disabled={
                                busy || !name.trim()
                            }
                        >
                            + Generate API key
                        </button>
                    </div>
                </form>

            </section>

            {newKey && (
                <section className="panel">

                    <h2>Your new API key</h2>

                    <div className="alert success">
                        Copy this key now. It will not
                        be displayed again after closing
                        this section.
                    </div>

                    <div className="input-row">
                        <input
                            value={newKey}
                            readOnly
                            aria-label="New API key"
                            className="mono"
                            onFocus={e =>
                                e.target.select()
                            }
                        />

                        <button
                            onClick={() =>
                                void copyKey()
                            }
                        >
                            Copy
                        </button>
                    </div>

                    <button
                        className="subtle"
                        onClick={() =>
                            setNewKey("")
                        }
                    >
                        Close
                    </button>

                </section>
            )}

            <section className="panel">

                <div className="panel-head">
                    <div>
                        <h2>Your API keys</h2>

                        <p>
                            Manage programmatic access
                            to your workspace.
                        </p>
                    </div>
                </div>

                {keys.length === 0 ? (
                    <div className="empty">
                        No API keys created yet.
                    </div>
                ) : (
                    <div className="table-scroll">
                        <table>

                            <thead>
                                <tr>
                                    <th>Name</th>
                                    <th>Key prefix</th>
                                    <th>Created</th>
                                    <th>Status</th>
                                    <th>Action</th>
                                </tr>
                            </thead>

                            <tbody>
                                {keys.map(key => (
                                    <tr key={key.id}>

                                        <td>
                                            <strong>
                                                {key.name}
                                            </strong>
                                        </td>

                                        <td className="mono">
                                            {key.prefix}••••••
                                        </td>

                                        <td>
                                            {new Date(
                                                key.createdAt
                                            ).toLocaleDateString()}
                                        </td>

                                        <td>
                                            <span className={
                                                `badge ${key.revokedAt
                                                    ? "disabled"
                                                    : "enabled"
                                                }`
                                            }>
                                                {key.revokedAt
                                                    ? "Revoked"
                                                    : "Active"}
                                            </span>
                                        </td>

                                        <td>
                                            {!key.revokedAt && (
                                                <button
                                                    disabled={busy}
                                                    onClick={() =>
                                                        void revokeKey(
                                                            key.id
                                                        )
                                                    }
                                                >
                                                    Revoke
                                                </button>
                                            )}
                                        </td>

                                    </tr>
                                ))}
                            </tbody>

                        </table>
                    </div>
                )}

            </section>

            <section className="panel">

                <h2>Using your API key</h2>

                <p className="muted">
                    Include your personal API key in
                    the x-api-key request header.
                </p>

                <pre>{`curl -X POST ${window.location.origin}/api/events \\
  -H "x-api-key: YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "id": "order_001",
    "event": "order.created",
    "data": {
      "orderId": "ORD-101",
      "amount": 2500
    }
  }'`}</pre>

                <div className="hint">
                    Register and enable a destination
                    before sending events. Never expose
                    your API key in public frontend code
                    or GitHub repositories.
                </div>

            </section>

        </>
    );
}
