import { Router } from "express";
import { pingDb } from "../db/pool.js";

const router = Router();

router.get("/health", (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

router.get("/health/db", async (req, res, next) => {
  try {
    const dbNow = await pingDb();
    res.json({ ok: true, dbTime: dbNow });
  } catch (err) {
    next(err);
  }
});

export default router;