/**
 * ReservationService
 *
 * Requirements:
 * - Priority: Faculty > Research Scholars > Students (member_types.priority_rank ASC)
 * - FIFO within same priority group (reservations.created_at ASC)
 * - Expiry window with auto-cancellation (expires_at + status='EXPIRED')
 * - Auto notification to next user (done from return flow)
 *
 * Design:
 * - Queue is per book_id, not per copy.
 * - Reservation remains ACTIVE; when it becomes "ready" we set expires_at.
 * - Expiry processing marks ACTIVE reservations with expires_at < NOW() as EXPIRED.
 */
import { ApiError } from "../utils/api-error.js";
import { ReservationConfig } from "./reservation.config.js";
import { writeAuditEvent } from "./audit.service.js";

export async function findNextReservationForBook(conn, bookId) {
  const [rows] = await conn.query(
    `
    SELECT r.id, r.user_id, r.created_at, r.expires_at,
           mt.priority_rank, mt.name AS member_type
    FROM reservations r
    JOIN users u ON u.id = r.user_id
    JOIN member_types mt ON mt.id = u.member_type_id
    WHERE r.book_id = ? AND r.status = 'ACTIVE'
    ORDER BY mt.priority_rank ASC, r.created_at ASC
    LIMIT 1
    `,
    [bookId]
  );
  return rows[0] || null;
}

export async function listReservationQueue(conn, bookId) {
  const [rows] = await conn.query(
    `
    SELECT r.id, r.user_id, u.full_name, u.email,
           mt.name AS member_type, mt.priority_rank,
           r.status, r.created_at, r.expires_at
    FROM reservations r
    JOIN users u ON u.id = r.user_id
    JOIN member_types mt ON mt.id = u.member_type_id
    WHERE r.book_id = ? AND r.status = 'ACTIVE'
    ORDER BY mt.priority_rank ASC, r.created_at ASC
    `,
    [bookId]
  );
  return rows;
}

export async function createReservation({ conn, actorUser, bookId }) {
  // Rule: reservation only makes sense if no copy is currently AVAILABLE.
  // (If available, borrow via circulation/issue).
  const [available] = await conn.query(
    `
    SELECT id
    FROM book_copies
    WHERE book_id = ? AND status = 'AVAILABLE'
    LIMIT 1
    `,
    [bookId]
  );

  if (available.length > 0) {
    throw new ApiError(409, "A copy is currently available. Please issue the book instead of reserving.");
  }

  // Prevent duplicate ACTIVE reservation for same user/book.
  const [existing] = await conn.query(
    `
    SELECT id
    FROM reservations
    WHERE book_id = ? AND user_id = ? AND status = 'ACTIVE'
    LIMIT 1
    `,
    [bookId, actorUser.id]
  );

  if (existing[0]) {
    throw new ApiError(409, "You already have an active reservation for this book.");
  }

  const [result] = await conn.query(
    `
    INSERT INTO reservations (book_id, user_id, status, created_at)
    VALUES (?, ?, 'ACTIVE', NOW())
    `,
    [bookId, actorUser.id]
  );

  const reservationId = result.insertId;

  await writeAuditEvent(conn, {
    actorUserId: actorUser.id,
    eventType: "RESERVE",
    entityType: "RESERVATION",
    entityId: reservationId,
    payload: { bookId, userId: actorUser.id },
  });

  return { reservationId };
}

export async function cancelReservation({ conn, actorUser, reservationId, reason }) {
  // Lock reservation to avoid concurrent cancel/fulfill/expire.
  const [rows] = await conn.query(
    `
    SELECT id, user_id, book_id, status
    FROM reservations
    WHERE id = ?
    FOR UPDATE
    `,
    [reservationId]
  );

  const r = rows[0];
  if (!r) throw new ApiError(404, "Reservation not found");
  if (r.status !== "ACTIVE") throw new ApiError(409, `Only ACTIVE reservations can be cancelled (current: ${r.status})`);

  const isOwner = r.user_id === actorUser.id;
  const isStaff = actorUser.role === "ADMIN" || actorUser.role === "LIBRARIAN";
  if (!isOwner && !isStaff) throw new ApiError(403, "You can only cancel your own reservation");

  await conn.query(
    `
    UPDATE reservations
    SET status='CANCELLED', cancelled_at=NOW()
    WHERE id = ?
    `,
    [reservationId]
  );

  await writeAuditEvent(conn, {
    actorUserId: actorUser.id,
    eventType: "CANCEL_RESERVATION",
    entityType: "RESERVATION",
    entityId: reservationId,
    payload: { reason: reason ?? null, bookId: r.book_id, userId: r.user_id },
  });

  return { reservationId };
}

export async function markReservationReadyAndNotify({ conn, reservation }) {
  // Set expires_at ONLY if not already set (idempotent).
  await conn.query(
    `
    UPDATE reservations
    SET expires_at = COALESCE(expires_at, DATE_ADD(NOW(), INTERVAL ? HOUR))
    WHERE id = ? AND status='ACTIVE'
    `,
    [ReservationConfig.pickupWindowHours, reservation.id]
  );

  await conn.query(
    `
    INSERT INTO notifications (user_id, type, payload_json, created_at)
    VALUES (?, 'RESERVATION_READY', ?, NOW())
    `,
    [
      reservation.user_id,
      JSON.stringify({
        reservationId: reservation.id,
        bookId: null, // optional (we can include if needed later)
        message: `A copy is available. Please collect within ${ReservationConfig.pickupWindowHours} hours.`,
      }),
    ]
  );

  await writeAuditEvent(conn, {
    actorUserId: null,
    eventType: "RESERVATION_READY",
    entityType: "RESERVATION",
    entityId: reservation.id,
    payload: { userId: reservation.user_id },
  });
}

export async function expireDueReservations({ conn }) {
  // Expire ACTIVE reservations whose pickup window passed.
  const [toExpire] = await conn.query(
    `
    SELECT id, user_id, book_id
    FROM reservations
    WHERE status='ACTIVE' AND expires_at IS NOT NULL AND expires_at < NOW()
    FOR UPDATE
    `
  );

  if (toExpire.length === 0) return { expiredCount: 0 };

  const ids = toExpire.map((r) => r.id);

  await conn.query(
    `
    UPDATE reservations
    SET status='EXPIRED'
    WHERE id IN (${ids.map(() => "?").join(",")})
    `,
    ids
  );

  // Notify each user (durable notification)
  for (const r of toExpire) {
    await conn.query(
      `
      INSERT INTO notifications (user_id, type, payload_json, created_at)
      VALUES (?, 'RESERVATION_EXPIRED', ?, NOW())
      `,
      [
        r.user_id,
        JSON.stringify({
          reservationId: r.id,
          bookId: r.book_id,
          message: "Your reservation expired because the pickup window ended.",
        }),
      ]
    );

    await writeAuditEvent(conn, {
      actorUserId: null,
      eventType: "RESERVATION_EXPIRED",
      entityType: "RESERVATION",
      entityId: r.id,
      payload: { bookId: r.book_id, userId: r.user_id },
    });
  }

  return { expiredCount: ids.length };
}