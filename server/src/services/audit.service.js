export async function writeAuditEvent(conn, { actorUserId, eventType, entityType, entityId, payload }) {
  await conn.query(
    `
    INSERT INTO audit_events (actor_user_id, event_type, entity_type, entity_id, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, NOW())
    `,
    [actorUserId ?? null, eventType, entityType, entityId, JSON.stringify(payload ?? {})]
  );
}