import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { validate } from "../middlewares/validate.middleware.js";
import { requireUser, requireRole } from "../middlewares/auth.middleware.js";
import { ApiError } from "../utils/api-error.js";
import {
  createReservation,
  listReservationQueue,
  cancelReservation,
  expireDueReservations,
} from "../services/reservation.service.js";
import { writeAuditEvent } from "../services/audit.service.js";

const router = Router();

/**
 * POST /reservations
 * Header: x-user-id (MEMBER)
 * Body: { bookId }
 */
router.post(
  "/reservations",
  requireUser,
  requireRole(["MEMBER"]),
  validate({ body: z.object({ bookId: z.number().int().positive() }) }),
  async (req, res, next) => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const result = await createReservation({
        conn,
        actorUser: req.user,
        bookId: req.body.bookId,
      });

      await conn.commit();
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  }
);

/**
 * GET /reservations/queue/:bookId
 * Staff can view queues (admin/librarian).
 */
router.get(
  "/reservations/queue/:bookId",
  requireUser,
  requireRole(["ADMIN", "LIBRARIAN"]),
  validate({ params: z.object({ bookId: z.coerce.number().int().positive() }) }),
  async (req, res, next) => {
    const conn = await pool.getConnection();
    try {
      const queue = await listReservationQueue(conn, req.params.bookId);
      res.json({ ok: true, bookId: Number(req.params.bookId), queue });
    } catch (err) {
      next(err);
    } finally {
      conn.release();
    }
  }
);

/**
 * POST /reservations/cancel
 * MEMBER can cancel own reservation.
 * STAFF can cancel any reservation (with reason).
 */
router.post(
  "/reservations/cancel",
  requireUser,
  validate({
    body: z.object({
      reservationId: z.number().int().positive(),
      reason: z.string().min(1).max(255).optional(),
    }),
  }),
  async (req, res, next) => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const result = await cancelReservation({
        conn,
        actorUser: req.user,
        reservationId: req.body.reservationId,
        reason: req.body.reason,
      });

      await conn.commit();
      res.json({ ok: true, ...result });
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  }
);

/**
 * POST /reservations/expire/process
 * Manual trigger for now (later: cron/worker).
 * Staff only.
 */
router.post(
  "/reservations/expire/process",
  requireUser,
  requireRole(["ADMIN", "LIBRARIAN"]),
  async (req, res, next) => {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const result = await expireDueReservations({ conn });

      await writeAuditEvent(conn, {
        actorUserId: req.user.id,
        eventType: "RESERVATION_EXPIRE_PROCESS",
        entityType: "SYSTEM",
        entityId: 0,
        payload: result,
      });

      await conn.commit();
      res.json({ ok: true, ...result });
    } catch (err) {
      await conn.rollback();
      next(err);
    } finally {
      conn.release();
    }
  }
);

export default router;