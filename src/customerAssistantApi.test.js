import { afterEach, describe, expect, it, vi } from "vitest";
import { createSign, generateKeyPairSync } from "node:crypto";
import customerAssistantHandler from "../api/customer-assistant.js";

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
    end() {
      return this;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("customer assistant Vercel API", () => {
  it("authenticates customers, sends sanitized menu context, and limits suggestions to available menu IDs", async () => {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const kid = `customer-ai-${Date.now()}`;
    const publicPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
    const projectId = "customer-assistant-test";
    const token = signJwt({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: `customer-${Date.now()}`,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, kid, keys);
    vi.stubEnv("FIREBASE_PROJECT_ID", projectId);
    vi.stubEnv("GEMINI_API_KEY", "test-customer-gemini-key");

    let sentContext;
    vi.stubGlobal("fetch", vi.fn(async (input, options) => {
      const url = new URL(input);
      if (url.href.startsWith("https://www.googleapis.com/robot/v1/metadata/x509/")) {
        return Response.json({ [kid]: publicPem });
      }
      if (url.hostname === "generativelanguage.googleapis.com") {
        expect(url.searchParams.get("key")).toBe("test-customer-gemini-key");
        const request = JSON.parse(options.body);
        sentContext = JSON.parse(request.contents.at(-1).parts[0].text);
        return Response.json({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  reply: "Try our veg samosa.",
                  suggestions: [
                    { id: "samosa", quantity: 9 },
                    { id: "unavailable-item", quantity: 1 },
                  ],
                }),
              }],
            },
          }],
        });
      }
      throw new Error(`Unexpected request: ${url.href}`);
    }));

    const response = createResponse();
    await customerAssistantHandler({
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: {
        message: "Show me a veg snack",
        menu: [
          { id: "samosa", name: "Veg Samosa", category: "Snacks", price: 30, veg: true, available: true },
          { id: "unavailable-item", name: "Unavailable", category: "Snacks", price: 40, available: false },
          { id: "bad-price", name: "Bad Price", price: "unknown" },
        ],
        combos: [{ name: "Tea Combo", finalPrice: 55, active: true }],
        restaurant: { name: "Eat & Park", location: "Girja More, Arrah", hours: "11 AM–10 PM" },
      },
    }, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      reply: "Try our veg samosa.",
      suggestions: [{ id: "samosa", quantity: 4 }],
    });
    expect(sentContext.menu).toHaveLength(1);
    expect(sentContext.menu[0]).toMatchObject({ id: "samosa", name: "Veg Samosa", price: 30, veg: true });
    expect(sentContext.restaurant.location).toBe("Girja More, Arrah");
    expect(JSON.stringify(response.body)).not.toContain("test-customer-gemini-key");
  });

  it("rejects unauthenticated requests before contacting Gemini", async () => {
    vi.stubEnv("FIREBASE_PROJECT_ID", "customer-assistant-test");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = createResponse();

    await customerAssistantHandler({
      method: "POST",
      headers: {},
      body: { message: "What is veg?" },
    }, response);

    expect(response.statusCode).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
});
