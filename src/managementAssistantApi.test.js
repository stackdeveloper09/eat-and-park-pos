import { afterEach, describe, expect, it, vi } from "vitest";
import { createSign, verify as verifySignature, generateKeyPairSync } from "node:crypto";
import managementAssistantHandler from "../api/management-assistant.js";

const encode = (value) => Buffer.from(value).toString("base64url");

function signJwt(claims, kid, keyPair) {
  const header = encode(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const payload = encode(JSON.stringify(claims));
  const input = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(input);
  signer.end();
  return `${input}.${signer.sign(keyPair.privateKey).toString("base64url")}`;
}

function createResponse() {
  return {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function todayInIndia() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("management assistant Vercel API", () => {
  it("verifies Firebase tokens and enforces the daily Firestore transaction limit", async () => {
    const firebaseKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const serviceKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const firebaseKid = `firebase-${Date.now()}`;
    const servicePem = serviceKeys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const firebasePublicPem = firebaseKeys.publicKey.export({ type: "spki", format: "pem" }).toString();
    const now = Math.floor(Date.now() / 1000);
    const idToken = signJwt({
      aud: "management-agent-test",
      iss: "https://securetoken.google.com/management-agent-test",
      sub: "staff-test-uid",
      iat: now,
      exp: now + 3600,
    }, firebaseKid, firebaseKeys);
    const serviceAccount = {
      type: "service_account",
      project_id: "management-agent-test",
      private_key_id: "service-test-key",
      private_key: servicePem.replace(/\n/g, "\\n"),
      client_email: "agent@management-agent-test.iam.gserviceaccount.com",
      client_id: "123456789",
    };

    vi.stubEnv("FIREBASE_PROJECT_ID", "management-agent-test");
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT_JSON", JSON.stringify(serviceAccount));
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-api-key");

    let usageCount = null;
    let geminiRequests = 0;
    const documentRoot = "/v1/projects/management-agent-test/databases/(default)/documents";
    vi.stubGlobal("fetch", vi.fn(async (input, options = {}) => {
      const url = new URL(input);
      if (url.href.startsWith("https://www.googleapis.com/robot/v1/metadata/x509/")) {
        return Response.json({ [firebaseKid]: firebasePublicPem });
      }
      if (url.href === "https://oauth2.googleapis.com/token") {
        const assertion = new URLSearchParams(options.body).get("assertion");
        const [header, payload, signature] = assertion.split(".");
        expect(verifySignature(
          "RSA-SHA256",
          Buffer.from(`${header}.${payload}`),
          serviceKeys.publicKey,
          Buffer.from(signature, "base64url"),
        )).toBe(true);
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        expect(claims.scope).toBe("https://www.googleapis.com/auth/datastore");
        return Response.json({ access_token: "test-google-access-token", expires_in: 3600 });
      }
      if (url.pathname.startsWith(documentRoot)) {
        expect(options.headers.authorization).toBe("Bearer test-google-access-token");
        if (url.pathname.endsWith("/staff/staff-test-uid")) {
          return Response.json({
            fields: {
              role: { stringValue: "owner" },
              active: { booleanValue: true },
            },
          });
        }
        if (url.pathname.endsWith("/documents:beginTransaction")) {
          return Response.json({ transaction: "test-transaction" });
        }
        if (url.pathname.endsWith(`/managementAgentUsage/staff-test-uid_${todayInIndia()}`)) {
          if (usageCount === null) {
            return Response.json({ error: { message: "not found" } }, { status: 404 });
          }
          return Response.json({ fields: { requestCount: { integerValue: String(usageCount) } } });
        }
        if (url.pathname.endsWith("/documents:commit")) {
          const commit = JSON.parse(options.body);
          expect(commit.transaction).toBe("test-transaction");
          usageCount = Number(commit.writes[0].update.fields.requestCount.integerValue);
          return Response.json({ writeResults: [], commitTime: new Date().toISOString() });
        }
        if (url.pathname.endsWith("/documents:rollback")) return Response.json({});
        throw new Error(`Unexpected Firestore request: ${url.pathname}`);
      }
      if (url.hostname === "generativelanguage.googleapis.com") {
        geminiRequests += 1;
        expect(url.searchParams.get("key")).toBe("test-gemini-api-key");
        expect(url.pathname).toMatch(/models\/gemini-2\.5-flash:generateContent$/);
        return Response.json({
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({ reply: "Ready", action: null }) }],
            },
          }],
        });
      }
      throw new Error(`Unexpected request: ${url.href}`);
    }));

    const unauthenticatedResponse = createResponse();
    await managementAssistantHandler({
      method: "POST",
      headers: {},
      body: { message: "Status" },
    }, unauthenticatedResponse);
    expect(unauthenticatedResponse.statusCode).toBe(401);
    expect(unauthenticatedResponse.body.errorCode).toBe("AUTH_REQUIRED");
    expect(unauthenticatedResponse.body.detail).toContain("ID token");

    const authorizedResponse = createResponse();
    await managementAssistantHandler({
      method: "POST",
      headers: { authorization: `Bearer ${idToken}` },
      body: { message: "Status" },
    }, authorizedResponse);
    expect(authorizedResponse.statusCode).toBe(200);
    expect(authorizedResponse.body.reply).toBe("Ready");
    expect(usageCount).toBe(1);

    usageCount = 30;
    const limitedResponse = createResponse();
    await managementAssistantHandler({
      method: "POST",
      headers: { authorization: `Bearer ${idToken}` },
      body: { message: "Status" },
    }, limitedResponse);
    expect(limitedResponse.statusCode).toBe(429);
    expect(limitedResponse.body.errorCode).toBe("DAILY_LIMIT_REACHED");
    expect(geminiRequests).toBe(1);
    expect(JSON.stringify(limitedResponse.body)).not.toContain("test-gemini-api-key");
  });
});
