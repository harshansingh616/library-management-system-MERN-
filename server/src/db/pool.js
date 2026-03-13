import mysql from "mysql2/promise";
import { env } from "../config/env.js";

export const pool = mysql.createPool({
  host: env.DB_HOST,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  port: env.DB_PORT,

  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: "Z",
});

export async function pingDb() {
  const conn = await pool.getConnection();
  try {
    await conn.ping();
    const [rows] = await conn.query("SELECT NOW() AS now");
    return rows?.[0]?.now;
  } finally {
    conn.release();
  }
}