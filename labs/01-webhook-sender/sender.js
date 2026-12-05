const url = process.env.WEBHOOK_URL;

const event = {
    id: "evt_001",
    event: "order.created",
    data: {
        orderId: "ORD_101",
        amount: 2500,
        currency: "INR"
    }
};

async function sendData(url, event) {
    try {
        if (!url) {
            console.log("Destination URL is missing");
            return;
        }

        console.log("Sending event:", event.event);

        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(event)

        })

        console.log("Response status:", response.status);

        if (response.ok) {
            console.log("Webhook delivered successfully");
        } else {
            console.log("Webhook delivery failed");
        }

    } catch (error) {
        console.log("Request error:", error.message);
    }
}

sendData(url, event);