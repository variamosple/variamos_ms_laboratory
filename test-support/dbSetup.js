// Runs once before the *.db.test.ts suites (jest.db.config.js). The service gets an account like the one it
// has in production: not a superuser, and without the right to create temporary objects, which PostgreSQL
// gives to everyone by default. Sequelize's findOrCreate needs that right (pg_temp.testfunc).
const { Client } = require("pg");

module.exports = async () => {
  require("./dbEnv.js");
  const { DB_HOST, DB_PORT, DB_DATABASE, DB_USER, DB_PASSWORD, DB_SCHEMA } = process.env;
  const client = new Client({ host: DB_HOST, port: Number(DB_PORT), database: DB_DATABASE, user: "lab_test", password: "local_test_only" });
  await client.connect();
  try {
    // Left by an earlier run, maybe under another owner; every suite creates them again
    await client.query(`DROP SCHEMA IF EXISTS ${DB_SCHEMA} CASCADE`);
    await client.query("DROP SCHEMA IF EXISTS variamos CASCADE");
    const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [DB_USER]);
    if (rowCount === 0) await client.query(`CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}'`);
    await client.query(`REVOKE TEMPORARY ON DATABASE ${DB_DATABASE} FROM PUBLIC`);
    await client.query(`GRANT CONNECT, CREATE ON DATABASE ${DB_DATABASE} TO ${DB_USER}`);
  } finally {
    await client.end();
  }
};
