
import {
    useState,
    useEffect,
    useCallback,
    useRef
} from 'react';

import type { FormEvent, ReactNode } from 'react';

import {
    sessionApi as api,
    ApiError,
    statuses
} from './api';

import type {
    AuthSession,
    Stats,
    EventRecord,
    Destination,
    Delivery,
    Status
} from './api';

import AuthGate from './AuthGate';
import ApiKeys from './ApiKeys';
import DemoScenarios from './DemoScenarios';
import type { Scenario } from './DemoScenarios';


// ========================================
// Types and constants
// ========================================

type Page =
    | 'Overview'
    | 'Events'
    | 'Destinations'
    | 'Deliveries'
    | 'API Keys';

const pages: Page[] = [
    'Overview',
    'Events',
    'Destinations',
    'Deliveries',
    'API Keys'
];

const pageIcons: Record<Page, string> = {
    Overview: '◫',
    Events: '≋',
    Destinations: '◎',
    Deliveries: '⇄',
    'API Keys': '⚿'
};

const pageDescriptions: Record<Page, string> = {
    Overview: 'Monitor your webhook delivery pipeline.',
    Events: 'Inspect ingested events or submit a new one.',
    Destinations: 'Manage registered webhook endpoints.',
    Deliveries: 'Inspect delivery outcomes, retries and dead letters.',
    'API Keys': 'Manage programmatic access to your workspace.'
};

interface DashboardProps {
    session: AuthSession;
    logout: () => Promise<void>;
    expire: () => void;
}

const TEST_RECEIVER =
    'http://127.0.0.1:4000/webhook';


// ========================================
// Utility functions
// ========================================

function date(value: string | null): string {
    return value
        ? new Date(value).toLocaleString()
        : '—';
}

function statusLabel(status: string): string {
    return status.replaceAll('_', ' ');
}

function errorText(error: unknown): string {
    return error instanceof Error
        ? error.message
        : String(error);
}


// ========================================
// Reusable components
// ========================================

function Badge({ status }: { status: string }) {
    return (
        <span className={`badge ${status.toLowerCase()}`}>
            <i />
            {statusLabel(status)}
        </span>
    );
}

interface PanelProps {
    title: string;
    sub?: string;
    children: ReactNode;
    action?: ReactNode;
}

function Panel({
    title,
    sub,
    children,
    action
}: PanelProps) {
    return (
        <section className="panel">
            <div className="panel-head">
                <div>
                    <h2>{title}</h2>
                    {sub && <p>{sub}</p>}
                </div>

                {action}
            </div>

            {children}
        </section>
    );
}

function Empty({
    text = 'No records yet.'
}: {
    text?: string;
}) {
    return (
        <div className="empty">
            {text}
        </div>
    );
}


// ========================================
// Delivery table
// ========================================

interface DeliveryTableProps {
    rows: Delivery[];
    open: (id: string) => void;
}

function DeliveryTable({
    rows,
    open
}: DeliveryTableProps) {

    if (rows.length === 0) {
        return <Empty text="No matching deliveries." />;
    }

    return (
        <div className="table-scroll">
            <table>
                <thead>
                    <tr>
                        <th>Event / source ID</th>
                        <th>Destination</th>
                        <th>Status</th>
                        <th>Attempts</th>
                        <th>Created</th>
                        <th />
                    </tr>
                </thead>

                <tbody>
                    {rows.map(delivery => (
                        <tr key={delivery.id}>
                            <td>
                                <strong>
                                    {delivery.event.event}
                                </strong>

                                <small>
                                    {delivery.event.sourceEventId}
                                </small>
                            </td>

                            <td>
                                {delivery.destination.name}
                            </td>

                            <td>
                                <Badge status={delivery.status} />
                            </td>

                            <td>
                                {delivery.attemptCount}
                            </td>

                            <td>
                                {date(delivery.createdAt)}
                            </td>

                            <td>
                                <button
                                    className="subtle"
                                    onClick={() => open(delivery.id)}
                                >
                                    Inspect →
                                </button>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}


// ========================================
// Main authenticated dashboard
// ========================================

function Dashboard({
    session,
    logout,
    expire
}: DashboardProps) {

    // Navigation
    const [page, setPage] =
        useState<Page>('Overview');

    // Server data
    const [stats, setStats] =
        useState<Stats | null>(null);

    const [events, setEvents] =
        useState<EventRecord[]>([]);

    const [destinations, setDestinations] =
        useState<Destination[]>([]);

    const [deliveries, setDeliveries] =
        useState<Delivery[]>([]);

    // Delivery details
    const [filter, setFilter] =
        useState<Status | ''>('');

    const [selected, setSelected] =
        useState('');

    const [detail, setDetail] =
        useState<Delivery | null>(null);

    const [eventDetail, setEventDetail] =
        useState<EventRecord | null>(null);

    // UI state
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [connectionError, setConnectionError] =
        useState('');

    const [notice, setNotice] = useState('');
    const [updated, setUpdated] = useState('');
    const [auto, setAuto] = useState(true);

    const [refreshVersion, setRefreshVersion] =
        useState(0);

    // Event form
    const [sourceId, setSourceId] = useState(
        () => `evt_${crypto.randomUUID()}`
    );

    const [eventName, setEventName] =
        useState('order.created');

    const [payload, setPayload] = useState(
        JSON.stringify(
            {
                orderId: 'ORD_101',
                amount: 2500
            },
            null,
            2
        )
    );

    // Destination form
    const [destName, setDestName] =
        useState('Test receiver');

    const [destUrl, setDestUrl] =
        useState(TEST_RECEIVER);

    // Ignore outdated API responses
    const refreshToken = useRef(0);


    // ========================================
    // Refresh dashboard data
    // ========================================

    const refresh = useCallback(async () => {

        const token = ++refreshToken.current;

        try {
            const [
                nextStats,
                nextEvents,
                nextDestinations,
                nextDeliveries
            ] = await Promise.all([

                api<Stats>('/api/stats'),

                api<{ events: EventRecord[] }>(
                    '/api/events'
                ),

                api<{ destinations: Destination[] }>(
                    '/api/destinations'
                ),

                api<{ deliveries: Delivery[] }>(
                    '/api/deliveries' +
                    (
                        filter
                            ? '?status=' + encodeURIComponent(filter)
                            : ''
                    )
                )
            ]);

            const nextDetail = selected
                ? await api<Delivery>(
                    '/api/deliveries/' +
                    encodeURIComponent(selected)
                )
                : null;

            if (token !== refreshToken.current) {
                return;
            }

            setStats(nextStats);
            setEvents(nextEvents.events);
            setDestinations(nextDestinations.destinations);
            setDeliveries(nextDeliveries.deliveries);
            setDetail(nextDetail);

            setUpdated(
                new Date().toLocaleTimeString()
            );

            setConnectionError('');

        } catch (err) {

            if (token !== refreshToken.current) {
                return;
            }

            if (
                err instanceof ApiError &&
                err.status === 401
            ) {
                expire();
                return;
            }

            setConnectionError(errorText(err));
        }

    }, [filter, selected, expire]);


    // ========================================
    // Automatic refresh
    // ========================================

    useEffect(() => {

        void refresh();

        const timer = auto
            ? window.setInterval(
                () => void refresh(),
                6000
            )
            : undefined;

        return () => {
            ++refreshToken.current;

            if (timer !== undefined) {
                window.clearInterval(timer);
            }
        };

    }, [refresh, auto, refreshVersion]);


    // ========================================
    // Logout
    // ========================================

    async function disconnect() {

        setBusy(true);
        setError('');

        try {
            await logout();

        } catch (err) {
            setError(errorText(err));

        } finally {
            setBusy(false);
        }
    }


    // ========================================
    // Shared mutation handler
    // ========================================

    async function mutate(
        operation: () => Promise<string>
    ) {

        setBusy(true);
        setNotice('');
        setError('');

        try {
            const message = await operation();

            setNotice(message);

            // Refresh using the latest state
            setRefreshVersion(version => version + 1);

        } catch (err) {

            if (
                err instanceof ApiError &&
                err.status === 401
            ) {
                expire();

            } else {
                setError(errorText(err));
            }

        } finally {
            setBusy(false);
        }
    }


    // ========================================
    // Submit an event
    // ========================================

    function submitEvent(event: FormEvent) {

        event.preventDefault();

        void mutate(async () => {

            const data: unknown = JSON.parse(payload);

            if (
                !data ||
                typeof data !== 'object' ||
                Array.isArray(data)
            ) {
                throw new Error(
                    'Payload must be a JSON object.'
                );
            }

            const result = await api<{
                message: string;
                deliveryCount: number;
            }>('/api/events', {
                method: 'POST',

                body: JSON.stringify({
                    id: sourceId.trim(),
                    event: eventName.trim(),
                    data
                })
            });

            return `${result.message} · ${result.deliveryCount} delivery record(s). Keep the same ID to test idempotency.`;
        });
    }


    // ========================================
    // Register a destination
    // ========================================

    function submitDestination(event: FormEvent) {

        event.preventDefault();

        void mutate(async () => {

            const result = await api<{
                message: string;
            }>('/api/destinations', {
                method: 'POST',

                body: JSON.stringify({
                    name: destName.trim(),
                    url: destUrl.trim()
                })
            });

            return result.message;
        });
    }


    // ========================================
    // Enable or disable a destination
    // ========================================

    function toggleDestination(
        destination: Destination
    ) {

        void mutate(async () => {

            const result = await api<{
                message: string;
            }>(
                `/api/destinations/${encodeURIComponent(destination.id)}`,
                {
                    method: 'PATCH',

                    body: JSON.stringify({
                        enabled: !destination.enabled
                    })
                }
            );

            return result.message;
        });
    }


    // ========================================
    // Open delivery details
    // ========================================

    function openDelivery(id: string) {
        setDetail(null);
        setSelected(id);
        setPage('Deliveries');
    }


    // ========================================
    // Manual delivery replay
    // ========================================

    function replayDelivery(id: string) {

        void mutate(async () => {

            const result = await api<{
                message: string;
            }>(
                `/api/deliveries/${encodeURIComponent(id)}/replay`,
                {
                    method: 'POST'
                }
            );

            return result.message;
        });
    }


    // ========================================
    // Run a one-click demonstration
    // ========================================

    function runScenario(scenario: Scenario) {

        void mutate(async () => {

            const sourceEventId =
                `demo_${crypto.randomUUID()}`;

            const result = await api<{
                message: string;
                deliveryCount: number;
                event: {
                    deliveries: { id: string }[];
                };
            }>('/api/events', {
                method: 'POST',

                body: JSON.stringify({
                    id: sourceEventId,
                    event: scenario,

                    data: {
                        orderId: `ORD-${Date.now()}`,
                        amount: 2499,
                        currency: 'INR',
                        scenario,
                        demonstration: true
                    }
                })
            });

            // Show the new delivery immediately
            setFilter('');
            setSelected('');
            setDetail(null);
            setPage('Deliveries');

            const deliveryId =
                result.event.deliveries[0]?.id;

            if (deliveryId) {
                openDelivery(deliveryId);
            }

            if (result.deliveryCount === 0) {
                return 'Event stored, but no enabled destination was available.';
            }

            return `${scenario} submitted successfully. ${result.deliveryCount} delivery record(s) created.`;
        });
    }


    // ========================================
    // Dashboard values
    // ========================================

    const totalDeliveries =
        stats?.totalDeliveries ?? 0;

    const metrics = [
        {
            label: 'Events received',
            value: stats?.totalEvents
        },
        {
            label: 'Total deliveries',
            value: stats?.totalDeliveries
        },
        {
            label: 'Delivery attempts',
            value: stats?.totalAttempts
        },
        {
            label: 'Success rate',
            value: stats
                ? `${stats.successRate}%`
                : undefined
        }
    ];


    // ========================================
    // Dashboard layout
    // ========================================

    return (
        <div className="shell">

            {/* Sidebar */}

            <aside className="sidebar">

                <div className="brand">
                    <span className="logo">↗</span>

                    <span>
                        EventRelay
                        <small>DELIVERY CONSOLE</small>
                    </span>
                </div>

                <div className="nav-label">
                    WORKSPACE
                </div>

                <nav>
                    {pages.map(item => (
                        <button
                            key={item}

                            className={
                                page === item
                                    ? 'active'
                                    : ''
                            }

                            onClick={() => {
                                setPage(item);
                                setNotice('');

                                if (item === 'Overview') {
                                    setFilter('');
                                }
                            }}
                        >
                            <span>
                                {pageIcons[item]}
                            </span>

                            {item}
                        </button>
                    ))}
                </nav>

                <div className="sidebar-bottom">

                    <span className="local-dot" />

                    {session.workspace.name}

                    <small>
                        {session.workspace.isDemo
                            ? 'Temporary demo workspace'
                            : session.user?.email}
                    </small>

                    <button
                        className="subtle"
                        disabled={busy}
                        onClick={() => void disconnect()}
                    >
                        Sign out
                    </button>

                </div>

            </aside>


            {/* Main workspace */}

            <main className="workspace">

                {/* Header */}

                <header className="top">

                    <div>
                        <div className="eyebrow">
                            WORKSPACE / {page.toUpperCase()}
                        </div>

                        <h1>{page}</h1>

                        <p>
                            {pageDescriptions[page]}
                        </p>
                    </div>

                    <div className="controls">

                        <label className="toggle">
                            <input
                                type="checkbox"
                                checked={auto}
                                onChange={event =>
                                    setAuto(event.target.checked)
                                }
                            />

                            Auto-refresh
                        </label>

                        <button
                            onClick={() => void refresh()}
                        >
                            ↻ Refresh
                        </button>

                    </div>

                </header>


                {/* Connection status */}

                <div className="connection">

                    <span
                        className={`local-dot ${connectionError ? 'offline' : ''
                            }`}
                    />

                    {connectionError
                        ? 'Check connection'
                        : updated
                            ? 'API connected'
                            : 'Connecting'}

                    <span className="muted">
                        {updated
                            ? `Last synced ${updated}`
                            : 'Synchronizing…'}
                    </span>

                </div>


                {/* Error messages */}

                {connectionError && (
                    <div
                        role="alert"
                        className="alert error"
                    >
                        {connectionError}
                    </div>
                )}

                {error && (
                    <div
                        role="alert"
                        className="alert error"
                    >
                        {error}

                        <button
                            className="subtle"
                            onClick={() => setError('')}
                        >
                            Dismiss
                        </button>
                    </div>
                )}


                {/* Success messages */}

                {notice && (
                    <div
                        role="status"
                        className="alert success"
                    >
                        {notice}

                        <button
                            className="subtle"
                            onClick={() => setNotice('')}
                        >
                            Dismiss
                        </button>
                    </div>
                )}


                {/* ========================================
                    OVERVIEW PAGE
                ======================================== */}

                {page === 'Overview' && (
                    <>

                        <DemoScenarios
                            busy={busy}

                            hasDestination={
                                destinations.some(
                                    destination =>
                                        destination.enabled
                                )
                            }

                            onRun={runScenario}

                            onConfigure={() =>
                                setPage('Destinations')
                            }
                        />


                        {/* Statistics */}

                        <div className="metrics">

                            {metrics.map(metric => (
                                <div
                                    className="metric"
                                    key={metric.label}
                                >
                                    <span>
                                        {metric.label}
                                    </span>

                                    <strong>
                                        {metric.value ?? '—'}
                                    </strong>

                                    <small>
                                        {metric.label === 'Success rate'
                                            ? 'Of completed deliveries'
                                            : 'All-time total'}
                                    </small>

                                </div>
                            ))}

                        </div>


                        <div className="overview-grid">

                            {/* Delivery distribution */}

                            <Panel
                                title="Delivery distribution"
                                sub="All delivery records by current state"
                            >

                                <div className="distribution">

                                    {statuses.map(status => (
                                        <div
                                            key={status}

                                            className={
                                                `bar-segment ${status.toLowerCase()}`
                                            }

                                            style={{
                                                width: `${totalDeliveries
                                                        ? (stats?.deliveries[status] ?? 0) /
                                                        totalDeliveries * 100
                                                        : 0
                                                    }%`
                                            }}
                                        />
                                    ))}

                                </div>

                                {statuses.map(status => (
                                    <div
                                        className="legend"
                                        key={status}
                                    >
                                        <Badge status={status} />

                                        <strong>
                                            {stats?.deliveries[status] ?? '—'}
                                        </strong>
                                    </div>
                                ))}

                            </Panel>


                            {/* Destination statistics */}

                            <Panel
                                title="Destinations"
                                sub="Endpoint availability"
                            >

                                <div className="big-number">

                                    {stats?.enabledDestinations ?? '—'}

                                    <span>
                                        {' / '}
                                        {stats?.totalDestinations ?? '—'}
                                        {' enabled'}
                                    </span>

                                </div>

                                <p className="muted">
                                    New events are routed to
                                    enabled destinations.
                                </p>

                                <button
                                    onClick={() =>
                                        setPage('Destinations')
                                    }
                                >
                                    Manage destinations →
                                </button>

                                <div className="hint">
                                    Outbound delivery is restricted
                                    to the controlled test receiver.
                                </div>

                            </Panel>

                        </div>


                        {/* Recent deliveries */}

                        <Panel
                            title="Recent deliveries"
                            sub="Most recent delivery activity"

                            action={
                                <button
                                    onClick={() => {
                                        setFilter('');
                                        setPage('Deliveries');
                                    }}
                                >
                                    View all →
                                </button>
                            }
                        >

                            <DeliveryTable
                                rows={deliveries.slice(0, 6)}
                                open={openDelivery}
                            />

                        </Panel>

                    </>
                )}


                {/* ========================================
                    EVENTS PAGE
                ======================================== */}

                {page === 'Events' && (
                    <>

                        <Panel
                            title="Submit an event"
                            sub="Send a JSON event through the ingestion API"
                        >

                            <form
                                className="form-grid"
                                onSubmit={submitEvent}
                            >

                                <div>

                                    <label htmlFor="source">
                                        Source event ID
                                    </label>

                                    <div className="input-row">

                                        <input
                                            id="source"
                                            required
                                            maxLength={200}
                                            value={sourceId}

                                            onChange={event =>
                                                setSourceId(
                                                    event.target.value
                                                )
                                            }
                                        />

                                        <button
                                            type="button"

                                            onClick={() =>
                                                setSourceId(
                                                    `evt_${crypto.randomUUID()}`
                                                )
                                            }
                                        >
                                            New ID
                                        </button>

                                    </div>

                                </div>


                                <div>

                                    <label htmlFor="event-name">
                                        Event name
                                    </label>

                                    <input
                                        id="event-name"
                                        required
                                        maxLength={200}
                                        value={eventName}

                                        onChange={event =>
                                            setEventName(
                                                event.target.value
                                            )
                                        }
                                    />

                                    <div className="quick">

                                        {[
                                            'order.created',
                                            'test.flaky',
                                            'test.fail'
                                        ].map(name => (
                                            <button
                                                type="button"
                                                className="subtle"
                                                key={name}

                                                onClick={() =>
                                                    setEventName(name)
                                                }
                                            >
                                                {name}
                                            </button>
                                        ))}

                                    </div>

                                </div>


                                <div className="wide">

                                    <label htmlFor="payload">
                                        JSON payload
                                    </label>

                                    <textarea
                                        id="payload"
                                        rows={6}
                                        value={payload}
                                        required

                                        onChange={event =>
                                            setPayload(
                                                event.target.value
                                            )
                                        }
                                    />

                                </div>


                                <div className="wide">

                                    <button
                                        className="primary"
                                        disabled={busy}
                                    >
                                        Submit event ↗
                                    </button>

                                </div>

                            </form>

                        </Panel>


                        {/* Event history */}

                        <Panel
                            title="Event history"
                            sub="Latest 100 events"
                        >

                            {events.length > 0 ? (

                                <div className="table-scroll">
                                    <table>

                                        <thead>
                                            <tr>
                                                <th>Source ID</th>
                                                <th>Event</th>
                                                <th>Deliveries</th>
                                                <th>Created</th>
                                                <th />
                                            </tr>
                                        </thead>

                                        <tbody>

                                            {events.map(event => (
                                                <tr key={event.id}>

                                                    <td className="mono">
                                                        {event.sourceEventId}
                                                    </td>

                                                    <td>
                                                        {event.event}
                                                    </td>

                                                    <td>
                                                        {event._count?.deliveries ?? '—'}
                                                    </td>

                                                    <td>
                                                        {date(event.createdAt)}
                                                    </td>

                                                    <td>
                                                        <button
                                                            className="subtle"

                                                            onClick={() =>
                                                                setEventDetail(event)
                                                            }
                                                        >
                                                            Payload →
                                                        </button>
                                                    </td>

                                                </tr>
                                            ))}

                                        </tbody>

                                    </table>
                                </div>

                            ) : (
                                <Empty />
                            )}

                        </Panel>


                        {/* Selected event payload */}

                        {eventDetail && (

                            <Panel
                                title={eventDetail.event}
                                sub={eventDetail.sourceEventId}

                                action={
                                    <button
                                        onClick={() =>
                                            setEventDetail(null)
                                        }
                                    >
                                        Close
                                    </button>
                                }
                            >

                                <pre>
                                    {JSON.stringify(
                                        eventDetail.data,
                                        null,
                                        2
                                    )}
                                </pre>

                            </Panel>

                        )}

                    </>
                )}


                {/* ========================================
                    DESTINATIONS PAGE
                ======================================== */}

                {page === 'Destinations' && (
                    <>

                        <Panel
                            title="Register destination"
                            sub={`Supported receiver: ${TEST_RECEIVER}`}
                        >

                            <form
                                className="form-grid"
                                onSubmit={submitDestination}
                            >

                                <div>

                                    <label htmlFor="dest-name">
                                        Name
                                    </label>

                                    <input
                                        id="dest-name"
                                        required
                                        maxLength={100}
                                        value={destName}

                                        onChange={event =>
                                            setDestName(
                                                event.target.value
                                            )
                                        }
                                    />

                                </div>


                                <div>

                                    <label htmlFor="dest-url">
                                        Webhook URL
                                    </label>

                                    <input
                                        id="dest-url"
                                        type="url"
                                        required
                                        value={destUrl}

                                        onChange={event =>
                                            setDestUrl(
                                                event.target.value
                                            )
                                        }
                                    />

                                </div>


                                <div className="wide">

                                    <button
                                        className="primary"
                                        disabled={busy}
                                    >
                                        Register destination
                                    </button>

                                </div>

                            </form>

                        </Panel>


                        {/* Registered destinations */}

                        <Panel
                            title="Registered destinations"
                            sub="Latest 100 endpoints"
                        >

                            {destinations.length > 0 ? (

                                <div className="table-scroll">

                                    <table>

                                        <thead>
                                            <tr>
                                                <th>Name</th>
                                                <th>URL</th>
                                                <th>Status</th>
                                                <th>Action</th>
                                            </tr>
                                        </thead>

                                        <tbody>

                                            {destinations.map(destination => (
                                                <tr key={destination.id}>

                                                    <td>
                                                        <strong>
                                                            {destination.name}
                                                        </strong>
                                                    </td>

                                                    <td className="mono">
                                                        {destination.url}
                                                    </td>

                                                    <td>
                                                        <Badge
                                                            status={
                                                                destination.enabled
                                                                    ? 'ENABLED'
                                                                    : 'DISABLED'
                                                            }
                                                        />
                                                    </td>

                                                    <td>
                                                        <button
                                                            disabled={busy}

                                                            onClick={() =>
                                                                toggleDestination(
                                                                    destination
                                                                )
                                                            }
                                                        >
                                                            {destination.enabled
                                                                ? 'Disable'
                                                                : 'Enable'}
                                                        </button>
                                                    </td>

                                                </tr>
                                            ))}

                                        </tbody>

                                    </table>

                                </div>

                            ) : (
                                <Empty />
                            )}

                        </Panel>

                    </>
                )}


                {/* ========================================
                    DELIVERIES PAGE
                ======================================== */}

                {page === 'Deliveries' && (
                    <>

                        <Panel
                            title="Delivery history"
                            sub="Latest 100 matching records"

                            action={
                                <select
                                    aria-label="Filter by status"
                                    value={filter}

                                    onChange={event =>
                                        setFilter(
                                            event.target.value as Status | ''
                                        )
                                    }
                                >

                                    <option value="">
                                        All statuses
                                    </option>

                                    {statuses.map(status => (
                                        <option
                                            key={status}
                                            value={status}
                                        >
                                            {statusLabel(status)}
                                        </option>
                                    ))}

                                </select>
                            }
                        >

                            <DeliveryTable
                                rows={deliveries}
                                open={openDelivery}
                            />

                        </Panel>


                        {/* Delivery details */}

                        {selected && (

                            <Panel
                                title="Delivery details"
                                sub={selected}

                                action={
                                    <button
                                        onClick={() => {
                                            setSelected('');
                                            setDetail(null);
                                        }}
                                    >
                                        Close
                                    </button>
                                }
                            >

                                {detail ? (
                                    <>

                                        <div className="detail-grid">

                                            <div>
                                                <label>Status</label>
                                                <Badge status={detail.status} />
                                            </div>

                                            <div>
                                                <label>Event</label>
                                                {detail.event.event}
                                            </div>

                                            <div>
                                                <label>Destination</label>
                                                {detail.destination.name}
                                            </div>

                                            <div>
                                                <label>Total attempts</label>
                                                {detail.attemptCount}
                                            </div>

                                            <div>
                                                <label>Replay cycles</label>
                                                {detail.replayCount}
                                            </div>

                                            <div>
                                                <label>Next retry</label>
                                                {date(detail.nextAttemptAt)}
                                            </div>

                                            <div>
                                                <label>Delivered at</label>
                                                {date(detail.deliveredAt)}
                                            </div>

                                            <div>
                                                <label>Last error</label>
                                                {detail.lastError ?? '—'}
                                            </div>

                                        </div>


                                        {/* Replay button */}

                                        {detail.status === 'DEAD_LETTER' && (

                                            <button
                                                className="primary"

                                                disabled={
                                                    busy ||
                                                    !detail.destination.enabled
                                                }

                                                onClick={() =>
                                                    replayDelivery(detail.id)
                                                }
                                            >
                                                ↻ Replay delivery
                                            </button>

                                        )}


                                        {/* Attempt history */}

                                        <h3>Attempt history</h3>

                                        {detail.attempts?.length ? (

                                            <div className="table-scroll">

                                                <table>

                                                    <thead>
                                                        <tr>
                                                            <th>#</th>
                                                            <th>Result</th>
                                                            <th>HTTP</th>
                                                            <th>Duration</th>
                                                            <th>Error</th>
                                                            <th>Time</th>
                                                        </tr>
                                                    </thead>

                                                    <tbody>

                                                        {detail.attempts.map(attempt => (
                                                            <tr key={attempt.id}>

                                                                <td>
                                                                    {attempt.attemptNumber}
                                                                </td>

                                                                <td>
                                                                    <Badge
                                                                        status={
                                                                            attempt.success
                                                                                ? 'SUCCEEDED'
                                                                                : 'FAILED'
                                                                        }
                                                                    />
                                                                </td>

                                                                <td>
                                                                    {attempt.statusCode ?? '—'}
                                                                </td>

                                                                <td>
                                                                    {attempt.durationMs} ms
                                                                </td>

                                                                <td>
                                                                    {attempt.error ?? '—'}
                                                                </td>

                                                                <td>
                                                                    {date(attempt.createdAt)}
                                                                </td>

                                                            </tr>
                                                        ))}

                                                    </tbody>

                                                </table>

                                            </div>

                                        ) : (
                                            <Empty text="No completed attempts yet." />
                                        )}


                                        {/* Original event payload */}

                                        <h3>Event payload</h3>

                                        <pre>
                                            {JSON.stringify(
                                                detail.event.data,
                                                null,
                                                2
                                            )}
                                        </pre>

                                    </>

                                ) : (

                                    <Empty text="Loading delivery details…" />

                                )}

                            </Panel>

                        )}

                    </>
                )}


                {/* ========================================
                    API KEYS PAGE
                ======================================== */}

                {page === 'API Keys' && (

                    <ApiKeys
                        isDemo={session.workspace.isDemo}
                        expire={expire}
                    />

                )}


                {/* Footer */}

                <footer>
                    EventRelay · Workspace delivery console ·
                    At-least-once delivery
                </footer>

            </main>

        </div>
    );
}


// ========================================
// Root application
// ========================================

export default function App() {

    return (
        <AuthGate>

            {(session, logout, expire) => (

                <Dashboard
                    key={session.workspace.id}
                    session={session}
                    logout={logout}
                    expire={expire}
                />

            )}

        </AuthGate>
    );
}
