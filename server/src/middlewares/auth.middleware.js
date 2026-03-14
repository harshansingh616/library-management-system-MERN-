import { pool } from "../db/pool.js";
import { ApiError } from "../utils/api-error.js";

export async function requireUser(req, _res, next) {
  const rawId = req.header("x-user-id");
  if (!rawId) return next(new ApiError(401, "Missing x-user-id header"));

  const userId = Number(rawId);
  if (!Number.isFinite(userId)) return next(new ApiError(401, "Invalid x-user-id"));

  try {
    const [rows] = await pool.query(
      `
      SELECT u.id, u.full_name, u.email, u.is_active,
             r.name AS role,
             mt.name AS member_type, mt.priority_rank
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN member_types mt ON mt.id = u.member_type_id
      WHERE u.id = ?
      LIMIT 1
      `,
      [userId]
    );

    const user = rows[0];
    if (!user) return next(new ApiError(401, "User not found"));
    if (!user.is_active) return next(new ApiError(403, "User is inactive"));

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}


export function requireRole(allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) return next(new ApiError(500, "Auth middleware missing"));
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ApiError(403, `Forbidden for role ${req.user.role}`));
    }
    next();
  };
}