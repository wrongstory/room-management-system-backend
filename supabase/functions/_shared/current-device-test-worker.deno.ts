import { runCurrentDeviceTestPush } from "./current-device-test-worker.ts";
import type {
  EdgeDeliveryOutcome,
  EdgeDeliveryRpc,
} from "./notification-delivery-worker.ts";

const id = "11000000-0000-4000-8000-000000000001";
const sid = "11000000-0000-4000-8000-000000000002";
const sub = "11000000-0000-4000-8000-000000000003";
const config = {
  currentVersion: "v1",
  currentKey: new Uint8Array(32).fill(7),
  keyring: {},
};
const target = "abcdefghijklmnopqrst";

async function fixture() {
  const sessionDigest = "a".repeat(64), endpointDigest = "b".repeat(64);
  const nonce = new Uint8Array(12).fill(9);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    config.currentKey as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const aad = enc.encode(
    ["web-push-envelope:v1", id, sessionDigest, endpointDigest, sub, "1"].join(
      "\u0000",
    ),
  );
  const bytes = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad },
      key,
      enc.encode(JSON.stringify({
        sessionId: sid,
        endpoint: "https://example.invalid/synthetic",
        expirationTime: null,
        p256dh: "synthetic",
        auth: "synthetic",
      })),
    ),
  );
  const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a));
  return {
    actorProfileId: id,
    sessionDigest,
    endpointDigest,
    subscriptionId: sub,
    revisionNo: 1,
    keyVersion: "v1",
    vapidKeyVersion: "vapid-v1",
    nonceBase64: b64(nonce),
    ciphertextBase64: b64(bytes.slice(0, -16)),
    authTagBase64: b64(bytes.slice(-16)),
  };
}

for (
  const [label, allowed, outcome, expected] of [
    ["provider accepted", true, { outcome: "accepted" }, "provider_accepted"],
    [
      "lost response",
      true,
      { outcome: "retryable", reason: "NETWORK_ERROR" },
      "outcome_unknown",
    ],
    [
      "provider rejects device",
      true,
      { outcome: "endpoint_gone" },
      "registration_expired",
    ],
    [
      "replaced subscription or revoked session",
      false,
      { outcome: "accepted" },
      null,
    ],
  ] as const
) {
  Deno.test("Device probe " + label, async () => {
    const envelope = await fixture();
    let claimDigest: string | undefined;
    let sends = 0;
    let settled: unknown;
    const rpc: EdgeDeliveryRpc = {
      rpc(name, args) {
        let data: unknown;
        if (name === "claim_current_device_test_push") {
          if (claimDigest) data = {};
          else {
            claimDigest = String(args.p_claim_digest);
            data = { id, envelope };
          }
        } else if (name === "permit_current_device_test_push") {
          if (
            args.p_session_id !== sid || args.p_claim_digest !== claimDigest ||
            args.p_target !== target
          ) throw Error("scope changed");
          data = allowed;
        } else if (name === "settle_current_device_test_push") {
          if (
            args.p_id !== id || args.p_claim_digest !== claimDigest
          ) throw Error("wrong receipt");
          settled = args.p_status;
          data = true;
        } else throw Error("Unexpected business RPC " + name);
        return Promise.resolve({ data, error: null });
      },
    };
    await runCurrentDeviceTestPush(
      rpc,
      {
        send: (_subscription, payload, testId) => {
          if (
            testId !== id ||
            payload !== JSON.stringify({ kind: "device_test", testId: id })
          ) throw Error("wrong payload");
          sends++;
          return Promise.resolve(outcome as EdgeDeliveryOutcome);
        },
      },
      config,
      target,
      6000,
      () => 0,
    );
    if (sends !== Number(allowed) || (settled ?? null) !== expected) {
      throw Error("unexpected outcome " + String(settled));
    }
  });
}
