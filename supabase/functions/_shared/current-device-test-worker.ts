import {
  decryptEnvelope,
  type EdgeDeliveryCryptoConfig,
  type EdgeDeliveryOutcome,
  type EdgeDeliveryProvider,
  type EdgeDeliveryRpc,
  newEdgeDeliveryClaim,
} from "./notification-delivery-worker.ts";

function providerStatus(result: EdgeDeliveryOutcome): string {
  switch (result.outcome) {
    case "accepted":
      return "provider_accepted";
    case "endpoint_gone":
      return "registration_expired";
    case "payload_rejected":
    case "provider_configuration_error":
      return "provider_failed";
    case "retryable":
      // A timeout, server failure or missing response cannot prove non-delivery.
      return result.reason === "RATE_LIMITED"
        ? "provider_failed"
        : "outcome_unknown";
  }
}

/** Best-effort diagnostics share the existing worker invocation, never the business inbox or retry queue. */
export async function runCurrentDeviceTestPush(
  db: EdgeDeliveryRpc,
  provider: EdgeDeliveryProvider,
  config: EdgeDeliveryCryptoConfig,
  target: string | null,
  deadline: number,
  clock: () => number = Date.now,
): Promise<void> {
  async function rpc(name: string, args: Record<string, unknown>) {
    const remaining = Math.min(4_000, deadline - clock());
    if (remaining <= 0) throw new Error("WEB_PUSH_TEST_WORKER_TIMEOUT");
    const call = db.rpc(name, args);
    const result =
      await (call.abortSignal
        ? call.abortSignal(AbortSignal.timeout(remaining))
        : call);
    if (result.error) throw new Error("WEB_PUSH_TEST_WORKER_UNAVAILABLE");
    return result.data;
  }
  for (let i = 0; i < 4 && clock() + 1_000 < deadline; i++) {
    const digest = await newEdgeDeliveryClaim();
    const claim = await rpc("claim_current_device_test_push", {
      p_claim_digest: digest,
    });
    if (!claim || typeof claim !== "object" || Array.isArray(claim)) {
      throw new Error("WEB_PUSH_TEST_WORKER_UNAVAILABLE");
    }
    const row = claim as Record<string, unknown>;
    if (!Object.keys(row).length) return;
    if (row.skipped === true) continue;
    if (
      typeof row.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        .test(row.id) ||
      !row.envelope || typeof row.envelope !== "object" ||
      Array.isArray(row.envelope)
    ) throw new Error("WEB_PUSH_TEST_WORKER_UNAVAILABLE");

    const args = { p_id: row.id, p_claim_digest: digest };
    const envelope = row.envelope as Record<string, unknown>;
    let decrypted: Awaited<ReturnType<typeof decryptEnvelope>>;
    try {
      if (
        typeof envelope.vapidKeyVersion !== "string" ||
        !/^[A-Za-z0-9._-]{1,32}$/.test(envelope.vapidKeyVersion)
      ) {
        throw new Error("WEB_PUSH_TEST_MISSING_KEY");
      }
      decrypted = await decryptEnvelope(envelope, config);
    } catch {
      await rpc("settle_current_device_test_push", {
        ...args,
        p_status: "provider_failed",
      });
      continue;
    }
    const permit = await rpc("permit_current_device_test_push", {
      ...args,
      p_session_id: decrypted.sessionId,
      p_target: target,
    });
    if (permit === false) continue;
    if (permit !== true) throw new Error("WEB_PUSH_TEST_WORKER_UNAVAILABLE");
    let status: string;
    const sendDeadline = Math.min(deadline - 500, clock() + 4_000);
    if (sendDeadline <= clock()) status = "provider_failed";
    else {
      try {
        const payload = JSON.stringify({ kind: "device_test", testId: row.id });
        status = providerStatus(
          await provider.send(
            decrypted.subscription,
            payload,
            row.id,
            sendDeadline,
            envelope.vapidKeyVersion,
          ),
        );
      } catch {
        status = "outcome_unknown";
      }
    }
    if (
      await rpc("settle_current_device_test_push", {
        ...args,
        p_status: status,
      }) !== true
    ) {
      throw new Error("WEB_PUSH_TEST_WORKER_UNAVAILABLE");
    }
  }
}
