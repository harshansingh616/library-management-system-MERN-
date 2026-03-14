import { pool } from "../db/pool.js";
import { ApiError } from "../utils/api-error.js";
import { findNextReservationForBook } from "./reservation.service.js";
import { writeAuditEvent } from "./audit.service.js";
import { computeFineINR } from "./fine.service.js";
import { Policy } from "./policy.service.js";
import { markReservationReadyAndNotify } from "./reservation.service.js";

const DEFAULT_LOAN_DAYS = 14;

export async function issueBook({ actorUser, borrowerUserId, copyId, loanDays = DEFAULT_LOAN_DAYS }) {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    
    const [copyRows] = await conn.query(
      `
      SELECT id, book_id, status
      FROM book_copies
      WHERE id = ?
      FOR UPDATE
      `,
      [copyId]
    );

    const copy = copyRows[0];
    if (!copy) throw new ApiError(404, "Book copy not found");
    if (copy.status !== "AVAILABLE") {
      throw new ApiError(409, `Copy not available (current status: ${copy.status})`);
    }

    const nextRes = await findNextReservationForBook(conn, copy.book_id);
    if (nextRes && nextRes.user_id !== borrowerUserId) {
      throw new ApiError(
        409,
        "This book has an active reservation queue. Only the next user in queue can borrow it."
      );
    }

    await conn.query(
      `UPDATE book_copies SET status = 'ISSUED' WHERE id = ?`,
      [copyId]
    );

  
    const [loanResult] = await conn.query(
      `
      INSERT INTO loans (user_id, copy_id, issued_by, issued_at, due_at, status)
      VALUES (?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? DAY), 'OPEN')
      `,
      [borrowerUserId, copyId, actorUser.id, loanDays]
    );

    const loanId = loanResult.insertId;

  
    if (nextRes && nextRes.user_id === borrowerUserId) {
      await conn.query(
        `
        UPDATE reservations
        SET status = 'FULFILLED', fulfilled_at = NOW()
        WHERE id = ?
        `,
        [nextRes.id]
      );
    }

    
    await writeAuditEvent(conn, {
      actorUserId: actorUser.id,
      eventType: "ISSUE",
      entityType: "LOAN",
      entityId: loanId,
      payload: {
        borrowerUserId,
        copyId,
        bookId: copy.book_id,
        loanDays,
        reservationApplied: Boolean(nextRes && nextRes.user_id === borrowerUserId),
      },
    });

    await conn.commit();

    return {
      loanId,
      copyId,
      borrowerUserId,
      dueInDays: loanDays,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function returnBook({ actorUser, loanId }) {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();


    const [loanRows] = await conn.query(
      `
      SELECT l.id, l.user_id, l.copy_id, l.due_at, l.returned_at, l.status,
             bc.book_id,
             mt.name AS member_type,
             bt.name AS book_type
      FROM loans l
      JOIN book_copies bc ON bc.id = l.copy_id
      JOIN users u ON u.id = l.user_id
      LEFT JOIN member_types mt ON mt.id = u.member_type_id
      JOIN books b ON b.id = bc.book_id
      JOIN book_types bt ON bt.id = b.book_type_id
      WHERE l.id = ?
      FOR UPDATE
      `,
      [loanId]
    );

    const loan = loanRows[0];
    if (!loan) throw new ApiError(404, "Loan not found");
    if (loan.status !== "OPEN") throw new ApiError(409, "Loan is already closed");
    if (loan.returned_at) throw new ApiError(409, "Loan already returned");

    const [copyRows] = await conn.query(
      `
      SELECT id, status
      FROM book_copies
      WHERE id = ?
      FOR UPDATE
      `,
      [loan.copy_id]
    );

    const copy = copyRows[0];
    if (!copy) throw new ApiError(404, "Copy not found");
    if (copy.status !== "ISSUED") {
     
      throw new ApiError(409, `Copy status is ${copy.status}, expected ISSUED`);
    }

    await conn.query(
      `
      UPDATE loans
      SET returned_at = NOW(),
          return_received_by = ?,
          status = 'CLOSED'
      WHERE id = ?
      `,
      [actorUser.id, loanId]
    );

    
    const [timeRows] = await conn.query(`SELECT NOW() AS now`);
    const returnedAt = timeRows[0].now;

    const fine = computeFineINR({
      dueAt: loan.due_at,
      returnedAt,
      memberType: loan.member_type ?? "STUDENT",
      bookType: loan.book_type ?? "NORMAL",
    });

    
    await conn.query(
      `
      INSERT INTO fines (loan_id, computed_amount, final_amount, last_computed_at, stopped_at)
      VALUES (?, ?, ?, NOW(), NOW())
      ON DUPLICATE KEY UPDATE
        computed_amount = VALUES(computed_amount),
        final_amount = VALUES(final_amount),
        last_computed_at = NOW(),
        stopped_at = NOW()
      `,
      [loanId, fine.computedAmount, fine.computedAmount]
    );

    
    await conn.query(`UPDATE book_copies SET status = 'AVAILABLE' WHERE id = ?`, [loan.copy_id]);

    // 6) Reservation auto-advance:
    
    const nextRes = await findNextReservationForBook(conn, loan.book_id);

    if (nextRes) {
    await markReservationReadyAndNotify({ conn, reservation: nextRes });
    }
    // 7) Audit return.
    await writeAuditEvent(conn, {
      actorUserId: actorUser.id,
      eventType: "RETURN",
      entityType: "LOAN",
      entityId: loanId,
      payload: {
        copyId: loan.copy_id,
        bookId: loan.book_id,
        borrowerUserId: loan.user_id,
        overdueDays: fine.overdueDays,
        fineAmount: fine.computedAmount,
        nextReservationNotifiedUserId: nextRes?.user_id ?? null,
      },
    });

    await conn.commit();

    return {
      loanId,
      copyId: loan.copy_id,
      fine: { overdueDays: fine.overdueDays, amountINR: fine.computedAmount },
      notifiedNextUserId: nextRes?.user_id ?? null,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function renewLoan({ actorUser, loanId }) {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    // 1) Lock loan row.
    const [loanRows] = await conn.query(
      `
      SELECT l.id, l.user_id, l.copy_id, l.due_at, l.returned_at, l.status, l.renew_count,
             bc.book_id,
             mt.name AS member_type
      FROM loans l
      JOIN book_copies bc ON bc.id = l.copy_id
      JOIN users u ON u.id = l.user_id
      LEFT JOIN member_types mt ON mt.id = u.member_type_id
      WHERE l.id = ?
      FOR UPDATE
      `,
      [loanId]
    );

    const loan = loanRows[0];
    if (!loan) throw new ApiError(404, "Loan not found");
    if (loan.status !== "OPEN") throw new ApiError(409, "Only OPEN loans can be renewed");
    if (loan.returned_at) throw new ApiError(409, "Loan already returned");

    const [copyRows] = await conn.query(
      `SELECT id, status FROM book_copies WHERE id = ? FOR UPDATE`,
      [loan.copy_id]
    );
    const copy = copyRows[0];
    if (!copy) throw new ApiError(404, "Copy not found");
    if (copy.status !== "ISSUED") throw new ApiError(409, `Copy status is ${copy.status}, expected ISSUED`);

    const memberType = loan.member_type ?? "STUDENT";
    const maxRenewals = Policy.maxRenewals[memberType] ?? 2;
    if (loan.renew_count >= maxRenewals) {
      throw new ApiError(409, `Max renewals reached (${maxRenewals})`);
    }

    const nextRes = await findNextReservationForBook(conn, loan.book_id);
    if (nextRes && nextRes.user_id !== loan.user_id) {
      throw new ApiError(409, "Renewal blocked: another user is next in reservation queue");
    }

    const extendDays = Policy.renewExtendDays[memberType] ?? 7;

    await conn.query(
      `
      UPDATE loans
      SET due_at = CASE
        WHEN due_at > NOW() THEN DATE_ADD(due_at, INTERVAL ? DAY)
        ELSE DATE_ADD(NOW(), INTERVAL ? DAY)
      END,
      renew_count = renew_count + 1
      WHERE id = ?
      `,
      [extendDays, extendDays, loanId]
    );

    await writeAuditEvent(conn, {
      actorUserId: actorUser.id,
      eventType: "RENEW",
      entityType: "LOAN",
      entityId: loanId,
      payload: {
        borrowerUserId: loan.user_id,
        copyId: loan.copy_id,
        bookId: loan.book_id,
        extendDays,
        renewCountBefore: loan.renew_count,
        renewCountAfter: loan.renew_count + 1,
      },
    });


    const [updatedRows] = await conn.query(`SELECT due_at, renew_count FROM loans WHERE id = ?`, [loanId]);

    await conn.commit();

    return {
      loanId,
      dueAt: updatedRows[0].due_at,
      renewCount: updatedRows[0].renew_count,
      extendedByDays: extendDays,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}