import fs from "fs";
import os from "os";
import path from "path";
import { generateKeyPairSync, sign } from "crypto";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-guard-keys-"));
const makeRsaPair = () =>
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

const primary = makeRsaPair();
const previous = makeRsaPair();
const unknown = makeRsaPair();
const publicKeyPath = path.join(keyDir, "public.pem");
const previousKeyPath = path.join(keyDir, "previous-public.pem");
fs.writeFileSync(publicKeyPath, primary.publicKey);
fs.writeFileSync(previousKeyPath, previous.publicKey);
process.env.VARIAMOS_PUBLIC_KEY_PATH = publicKeyPath;

import { initKeyStore } from "@variamosple/variamos-security";
import { hasLaboratoryAccess, LABORATORY_ACCESS_PERMISSION } from "./laboratoryAccess";

const b64url = (value: unknown) =>
  Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

function signToken(
  permissions: string[],
  privateKeyPem: string = primary.privateKey,
  expiresInSeconds = 300
) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: "RS256", typ: "JWT" });
  const payload = b64url({
    sub: "user-1",
    name: "Lab User",
    userName: "lab-user",
    email: "lab@example.org",
    roles: ["Researcher"],
    permissions,
    iss: "variamos_ms_admin",
    aud: ["variamos-platform", "localhost"],
    iat: now,
    exp: now + expiresInSeconds,
  });
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKeyPem).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

const testApp = express();
testApp.use(cookieParser(""));
testApp.get("/protected", hasLaboratoryAccess, (req, res) => {
  res.status(200).json({ userId: req.user?.id });
});

beforeAll(async () => {
  await initKeyStore();
});

afterAll(() => {
  delete process.env.VARIAMOS_PUBLIC_KEY_PATH;
  delete process.env.VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH;
  fs.rmSync(keyDir, { recursive: true, force: true });
});

describe("hasLaboratoryAccess with variamos-security 0.4.0", () => {
  test("returns 401 with { errorCode: 401, message } when unauthenticated or expired", async () => {
    const missing = await request(testApp).get("/protected");
    expect(missing.status).toBe(401);
    expect(missing.body).toMatchObject({ errorCode: 401, message: expect.any(String) });

    const expired = signToken([LABORATORY_ACCESS_PERMISSION], primary.privateKey, -60);
    const expiredRes = await request(testApp)
      .get("/protected")
      .set("Authorization", `Bearer ${expired}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body).toMatchObject({ errorCode: 401, message: expect.any(String) });
  });

  test("returns 403 with { errorCode: 403, message } when lacking laboratory::access", async () => {
    const token = signToken(["admin::projects::query"]);
    const res = await request(testApp).get("/protected").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ errorCode: 403, message: expect.any(String) });
  });

  test("accepts cookie or Bearer and falls back to Bearer when cookie is invalid", async () => {
    const token = signToken([LABORATORY_ACCESS_PERMISSION]);
    const byCookie = await request(testApp).get("/protected").set("Cookie", `authToken=${token}`);
    expect(byCookie.status).toBe(200);
    expect(byCookie.body).toEqual({ userId: "user-1" });

    const fallback = await request(testApp)
      .get("/protected")
      .set("Cookie", "authToken=stale.invalid.token")
      .set("Authorization", `Bearer ${token}`);
    expect(fallback.status).toBe(200);
    expect(fallback.body).toEqual({ userId: "user-1" });
  });

  test("accepts tokens signed by VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH during rotation", async () => {
    process.env.VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH = previousKeyPath;
    try {
      await initKeyStore();
      const fromPrevious = signToken([LABORATORY_ACCESS_PERMISSION], previous.privateKey);
      const ok = await request(testApp)
        .get("/protected")
        .set("Authorization", `Bearer ${fromPrevious}`);
      expect(ok.status).toBe(200);

      const fromUnknown = signToken([LABORATORY_ACCESS_PERMISSION], unknown.privateKey);
      const denied = await request(testApp)
        .get("/protected")
        .set("Authorization", `Bearer ${fromUnknown}`);
      expect(denied.status).toBe(401);
    } finally {
      delete process.env.VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH;
      await initKeyStore();
    }
  });
});
