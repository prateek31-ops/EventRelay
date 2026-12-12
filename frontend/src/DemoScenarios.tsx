
export type Scenario =
    | "order.created"
    | "test.flaky"
    | "test.fail";

interface Props {
    busy: boolean;
    hasDestination: boolean;
    onRun: (scenario: Scenario) => void;
    onConfigure: () => void;
}

const scenarios: {
    event: Scenario;
    icon: string;
    title: string;
    description: string;
    expected: string;
    button: string;
    color: string;
}[] = [
        {
            event: "order.created",
            icon: "✓",
            title: "Successful delivery",
            description:
                "Send an order event and deliver it successfully on the first attempt.",
            expected: "1 attempt · HTTP 200",
            button: "Run success scenario",
            color: "#4ade80"
        },
        {
            event: "test.flaky",
            icon: "↻",
            title: "Automatic retry",
            description:
                "Simulate temporary failures and observe automatic exponential backoff.",
            expected: "2 failures → Successful third attempt",
            button: "Run retry scenario",
            color: "#fbbf24"
        },
        {
            event: "test.fail",
            icon: "!",
            title: "Dead-letter and replay",
            description:
                "Simulate permanent failure and inspect the preserved attempt history.",
            expected: "5 failures → DEAD_LETTER",
            button: "Run failure scenario",
            color: "#f87171"
        }
    ];

export default function DemoScenarios({
    busy,
    hasDestination,
    onRun,
    onConfigure
}: Props) {

    return (
        <section className="panel">

            <div className="panel-head">
                <div>
                    <h2>Explore EventRelay</h2>

                    <p>
                        Experience reliable webhook delivery
                        through three interactive scenarios.
                    </p>
                </div>
            </div>

            {!hasDestination && (
                <div className="alert">

                    Register and enable the test receiver
                    before running a scenario.

                    <button
                        type="button"
                        onClick={onConfigure}
                    >
                        Configure destination →
                    </button>

                </div>
            )}

            <div className="scenario-grid">

                {scenarios.map(scenario => (
                    <article
                        className="scenario-card"
                        key={scenario.event}
                    >

                        <div
                            className="scenario-icon"
                            style={{
                                color: scenario.color
                            }}
                        >
                            {scenario.icon}
                        </div>

                        <h3>{scenario.title}</h3>

                        <p className="muted">
                            {scenario.description}
                        </p>

                        <div
                            className="scenario-expected"
                            style={{
                                color: scenario.color
                            }}
                        >
                            {scenario.expected}
                        </div>

                        <button
                            type="button"
                            disabled={
                                busy || !hasDestination
                            }
                            onClick={() =>
                                onRun(scenario.event)
                            }
                        >
                            {scenario.button} →
                        </button>

                    </article>
                ))}

            </div>

        </section>
    );
}
