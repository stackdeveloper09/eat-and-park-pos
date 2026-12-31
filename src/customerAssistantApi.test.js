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
                  actions: [
                    { type: "add_item", id: "chicken-full", quantity: 9, variant: "Half" },
                    { type: "add_combo", id: "tea-combo" },
                    { type: "add_item", id: "unavailable-item", quantity: 1 },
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
        history: [
          { role: "user", text: "Earlier question" },
          { role: "assistant", text: "Earlier answer" },
        ],
        menu: [
          { id: "samosa", name: "Veg Samosa", category: "Snacks", price: 30, veg: true, available: true, portion: "" },
          { id: "chicken-half", name: "Chicken Curry", category: "Curry", price: 150, available: true, portion: "Half" },
          { id: "chicken-full", name: "Chicken Curry", category: "Curry", price: 280, available: true, portion: "Full" },
          { id: "unavailable-item", name: "Unavailable", category: "Snacks", price: 40, available: false },
          { id: "bad-price", name: "Bad Price", price: "unknown" },
        ],
        combos: [{
          id: "tea-combo",
          name: "Tea Combo",
          finalPrice: 55,
          active: true,
          items: [{ id: "samosa", name: "Veg Samosa", quantity: 1 }],
        }],
        cartSummary: {
          items: [
            { id: "samosa", name: "Veg Samosa", quantity: 2, variant: "", lineTotal: 60 },
            { id: "unavailable-item", name: "Unavailable", quantity: 1, variant: "", lineTotal: 40 },
          ],
          subtotal: 100,
        },
        restaurant: { name: "Eat & Park", location: "Girja More, Arrah", hours: "11 AM–10 PM" },
      },
    }, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      reply: "Try our veg samosa.",
      actions: [
        { type: "add_item", id: "chicken-half", quantity: 4, variant: "Half" },
        { type: "add_combo", id: "tea-combo" },
      ],
      suggestions: [{ id: "chicken-half", quantity: 4, variant: "Half" }],
    });
    expect(sentContext.menu).toHaveLength(3);
    expect(sentContext.menu[0]).toMatchObject({ id: "samosa", name: "Veg Samosa", price: 30, veg: true });
    expect(sentContext.restaurant.location).toBe("Girja More, Arrah");
    expect(sentContext.cartSummary).toEqual({
      items: [
        { id: "samosa", name: "Veg Samosa", quantity: 2, variant: "", lineTotal: 60 },
        { id: "unavailable-item", name: "Unavailable", quantity: 1, variant: "", lineTotal: 40 },
      ],
      subtotal: 100,
    });
    expect(sentContext.combos).toEqual([{
      id: "tea-combo",
      name: "Tea Combo",
      price: 55,
      items: [{ id: "samosa", name: "Veg Samosa", quantity: 1 }],
    }]);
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

  it("passes live offers, coupons, orders, loyalty context and allow-lists safe interactive actions", async () => {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const kid = `customer-ai-rich-${Date.now()}`;
    const publicPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
    const projectId = "customer-assistant-rich-test";
    const token = signJwt({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: `customer-rich-${Date.now()}`,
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
        const request = JSON.parse(options.body);
        sentContext = JSON.parse(request.contents.at(-1).parts[0].text);
        return Response.json({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  reply: "SAVE10 coupon lagao aur cart check karo!",
                  actions: [
                    { type: "apply_coupon", code: "save10" },
                    { type: "apply_coupon", code: "FAKE99" },
                    { type: "remove_item", id: "paneer" },
                    { type: "remove_item", id: "not-in-cart" },
                    { type: "filter_menu", veg: "veg", query: "Paneer" },
                    { type: "open_booking", bookingType: "party" },
                    { type: "open_events" },
                    { type: "call_restaurant", phone: "7303267750" },
                    { type: "call_restaurant", phone: "9999999999" },
                    { type: "open_cart" },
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
        message: "Koi coupon hai aur party book karni hai",
        menu: [{ id: "paneer", name: "Paneer Tikka", category: "Tandoor", price: 240, flashPrice: 199, veg: true, available: true }],
        offers: [{ title: "Happy Hour", desc: "10% off drinks" }],
        coupons: [{ code: "SAVE10", discount: 10, min: 200, active: true }],
        activeOrders: [{ id: "ord1", status: "preparing", orderType: "parcel", total: 240, itemsSummary: "1× Paneer Tikka" }],
        loyaltySummary: { loggedIn: true, coins: 120, tier: "Silver", discountPct: 5, stamps: 4, stampTarget: 10, rewardUnlocked: false, isVip: false },
        cartSummary: { items: [{ id: "paneer", name: "Paneer Tikka", quantity: 1, variant: "", lineTotal: 199 }], subtotal: 199, finalTotal: 209 },
        restaurant: { name: "Eat & Park", location: "Girja More, Arrah", phones: ["7303267750"], parcelOpenNow: true, hasActiveEvent: false },
      },
    }, response);

    expect(response.statusCode).toBe(200);
    expect(sentContext.menu[0].flashPrice).toBe(199);
    expect(sentContext.offers).toEqual([{ title: "Happy Hour", description: "10% off drinks" }]);
    expect(sentContext.coupons).toEqual([{ code: "SAVE10", discountPct: 10, minOrder: 200 }]);
    expect(sentContext.activeOrders[0].status).toBe("preparing");
    expect(sentContext.loyaltySummary).toMatchObject({ loggedIn: true, coins: 120, tier: "Silver", stampTarget: 10 });
    expect(response.body.actions).toEqual([
      { type: "apply_coupon", code: "SAVE10" },
      { type: "remove_item", id: "paneer" },
      { type: "filter_menu", veg: "veg", query: "Paneer" },
      { type: "open_booking", bookingType: "party" },
      { type: "call_restaurant", phone: "7303267750" },
      { type: "open_cart" },
    ]);
  });

  it("guarantees a Table Booking action button when customer asks to book a table even if model omits it", async () => {
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const kid = `customer-ai-book-${Date.now()}`;
    const publicPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
    const projectId = "customer-assistant-book-test";
    const token = signJwt({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: `customer-book-${Date.now()}`,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, kid, keys);
    vi.stubEnv("FIREBASE_PROJECT_ID", projectId);
    vi.stubEnv("GEMINI_API_KEY", "test-customer-gemini-key");

    vi.stubGlobal("fetch", vi.fn(async (input) => {
      const url = new URL(input);
      if (url.href.startsWith("https://www.googleapis.com/robot/v1/metadata/x509/")) {
        return Response.json({ [kid]: publicPem });
      }
      if (url.hostname === "generativelanguage.googleapis.com") {
        return Response.json({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  reply: "Table book karne ke liye niche diye gaye button par click karein!",
                  actions: [],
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
        message: "Mujhe table book karna hai",
        menu: [{ id: "samosa", name: "Veg Samosa", category: "Snacks", price: 30, veg: true, available: true }],
        restaurant: { name: "Eat & Park", location: "Girja More, Arrah" },
      },
    }, response);

    expect(response.statusCode).toBe(200);
    expect(response.body.actions).toEqual([{ type: "open_booking", bookingType: "table" }]);
  });
});
