import { Router } from "express";
import { z } from "zod";
import { validate } from "../middlewares/validate.middleware.js";
import { requireUser, requireRole } from "../middlewares/auth.middleware.js";
import { issueBook } from "../services/circulation.service.js";
import { returnBook } from "../services/circulation.service.js";
import { renewLoan } from "../services/circulation.service.js";

const router = Router();


router.post(
  "/circulation/issue",
  requireUser,
  requireRole(["ADMIN", "LIBRARIAN"]),
  validate({
    body: z.object({
      borrowerUserId: z.number().int().positive(),
      copyId: z.number().int().positive(),
      loanDays: z.number().int().positive().max(60).optional(),
    }),
  }),
  async (req, res, next) => {
    try {
      const result = await issueBook({
        actorUser: req.user,
        borrowerUserId: req.body.borrowerUserId,
        copyId: req.body.copyId,
        loanDays: req.body.loanDays,
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/circulation/return",
  requireUser,
  requireRole(["ADMIN", "LIBRARIAN"]),
  validate({
    body: z.object({
      loanId: z.number().int().positive(),
    }),
  }),
  async (req, res, next) => {
    try {
      const result = await returnBook({
        actorUser: req.user,
        loanId: req.body.loanId,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);


router.post(
  "/circulation/renew",
  requireUser,
  requireRole(["ADMIN", "LIBRARIAN"]),
  validate({
    body: z.object({
      loanId: z.number().int().positive(),
    }),
  }),
  async (req, res, next) => {
    try {
      const result = await renewLoan({
        actorUser: req.user,
        loanId: req.body.loanId,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

export default router;