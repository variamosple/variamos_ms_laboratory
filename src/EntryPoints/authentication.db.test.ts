import fs from "fs";
import os from "os";
import path from "path";
import { generateKeyPairSync, sign } from "crypto";
import request from "supertest";

// No mock: the real VariaMos session middleware, with a key pair made for the test.
const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-keys-"));
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
fs.writeFileSync(path.join(keyDir, "private.pem"), privateKey);
fs.writeFileSync(path.join(keyDir, "public.pem"), publicKey);
process.env.VARIAMOS_PRIVATE_KEY_PATH = path.join(keyDir, "private.pem");
process.env.VARIAMOS_PUBLIC_KEY_PATH = path.join(keyDir, "public.pem");

import { createJwt, initKeyStore } from "@variamosple/variamos-security";
import { app } from "../app";
import sequelize from "../DataProviders/dataBase/VariamosORM";
import { migrate } from "../DataProviders/dataBase/migrate";
import { Config } from "../Config";
import { checkContract, documentedOperations } from "../test-support/contract";
import { LABORATORY_ACCESS_PERMISSION } from "./laboratoryAccess";

const SCHEMA = Config.DB.SCHEMA;
const user = {
  id: "user-carol",
  name: "Carol",
  user: "carol",
  email: "carol@example.org",
  roles: ["Researcher"],
  permissions: [LABORATORY_ACCESS_PERMISSION],
};
// Other permissions, even the Administrator role, do not open the Laboratory
const outsider = { ...user, roles: ["Administrator"], permissions: ["admin::projects::query"] };

const b64url = (value: unknown) =>
  Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** Signs a session JWT directly with RS256 (for expired tokens and key rotation tests). */
function signSessionJwt(sessionUser = user, keyPem = privateKey, expiresInSeconds = 300) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: "RS256", typ: "JWT" });
  const payload = b64url({
    sub: sessionUser.id,
    name: sessionUser.name,
    userName: sessionUser.user,
    email: sessionUser.email,
    roles: sessionUser.roles,
    permissions: sessionUser.permissions,
    iss: "variamos_ms_admin",
    aud: ["variamos-platform", "localhost"],
    iat: now,
    exp: now + expiresInSeconds,
  });
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), keyPem).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

/** A token signed like the Administration module signs them. */
async function tokenFor(sessionUser = user) {
  return String(await createJwt(sessionUser));
}

beforeAll(async () => {
  await initKeyStore();
  await sequelize.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await sequelize.query(`DROP SCHEMA IF EXISTS variamos CASCADE`);
  await sequelize.query(
    fs.readFileSync(path.resolve(__dirname, "../../test-support/platform_stub.sql"), "utf8")
  );
  await sequelize.query(
    `INSERT INTO variamos."user" (id, "user", name, email) VALUES ('${user.id}', 'carol', 'Carol', '${user.email}')`
  );
  await sequelize.query(`INSERT INTO variamos.project (id, owner_id, name) VALUES ('project-carol', '${user.id}', 'Carol project')`);
  await migrate();
});

afterAll(async () => {
  await sequelize.close();
  fs.rmSync(keyDir, { recursive: true, force: true });
});

describe("VariaMos session (LAB-NF-05)", () => {
  test("without a token the request is refused", async () => {
    expect((await request(app).get("/experiments")).status).toBe(401);
  });

  test("a token signed with another key is refused", async () => {
    const forged = (await tokenFor()).split(".").slice(0, 2).join(".") + ".c2lnbmF0dXJl";
    const response = await request(app).get("/experiments").set("Authorization", `Bearer ${forged}`);
    expect(response.status).toBe(401);
    checkContract("get", "/experiments", response.status, response.body);
  });

  test("an expired token is refused", async () => {
    const expired = signSessionJwt(user, privateKey, -60);
    const response = await request(app).get("/experiments").set("Authorization", `Bearer ${expired}`);
    expect(response.status).toBe(401);
  });

  test("a token signed with the previous RSA key is accepted during rotation", async () => {
    const previousPair = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const prevPath = path.join(keyDir, "previous-public.pem");
    fs.writeFileSync(prevPath, previousPair.publicKey);
    process.env.VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH = prevPath;
    try {
      await initKeyStore();
      const fromPrevious = signSessionJwt(user, previousPair.privateKey, 300);
      const response = await request(app).get("/experiments").set("Authorization", `Bearer ${fromPrevious}`);
      expect(response.status).toBe(200);
    } finally {
      delete process.env.VARIAMOS_PREVIOUS_PUBLIC_KEY_PATH;
      await initKeyStore();
    }
  });

  test("the token is accepted from the Authorization header and from the authToken cookie", async () => {
    const token = await tokenFor();

    const byHeader = await request(app).get("/experiments").set("Authorization", `Bearer ${token}`);
    const byCookie = await request(app).get("/experiments").set("Cookie", `authToken=${token}`);

    expect(byHeader.status).toBe(200);
    expect(byCookie.status).toBe(200);
    checkContract("get", "/experiments", byHeader.status, byHeader.body);
  });

  test("the experiment owner is the user of the session", async () => {
    const token = await tokenFor();

    const created = await request(app)
      .post("/experiments")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Signed in for real", projectId: "project-carol" });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ userRole: "owner", author: "Carol" });
  });
});

describe("Laboratory permission", () => {
  const countExperiments = async () =>
    Number(((await sequelize.query(`SELECT count(*) AS n FROM ${SCHEMA}.experiment`)) as any)[0][0].n);

  test("an account without laboratory::access is refused on every route but /health", async () => {
    const token = await tokenFor(outsider);
    const refused: string[] = [];

    for (const operation of documentedOperations()) {
      const [method, template] = operation.split(" ");
      if (template === "/health") continue;
      const url = template.replace(/\{[^}]+\}/g, "00000000-0000-4000-8000-000000000000");
      const response = await (request(app) as any)[method](url).set("Authorization", `Bearer ${token}`);
      if (response.status === 403) checkContract(method, url, response.status, response.body);
      else refused.push(`${operation} answered ${response.status}`);
    }

    expect(refused).toEqual([]);
  });

  test("the refusal comes before any work", async () => {
    const before = await countExperiments();

    const response = await request(app)
      .post("/experiments")
      .set("Authorization", `Bearer ${await tokenFor(outsider)}`)
      .send({ name: "Not allowed", projectId: "project-carol" });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ errorCode: 403 });
    expect(await countExperiments()).toBe(before);
  });

  test("/health stays open without a session", async () => {
    expect((await request(app).get("/health")).status).toBe(200);
  });
});
