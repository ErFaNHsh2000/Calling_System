# Database Model and Queue Transaction Rules

## Why service stages exist

A department owns one ticket-number sequence per clinic-local service day. A department can contain one or more ordered service stages. Service points belong to a stage, not merely to a department.

Initial workflows:

| Department | Stage 1 | Stage 2 |
|---|---|---|
| General Practice | General reception | Doctor |
| Laboratory | Laboratory reception | — |
| Radiology | Radiology reception | — |

A patient receives one ticket number at the kiosk. For General Practice, completing the reception stage moves that same ticket to the doctor stage; it does not issue a second ticket number. The doctor calls that same number.

## Important tables

- `departments`: dynamic department catalog and shared pause state.
- `service_stages`: ordered workflow stages within a department.
- `service_points`: reception desks/rooms assigned to a stage.
- `users`, `roles`, `user_roles`, `user_service_points`: accounts and assignments.
- `service_days`: clinic-local operating date; history is retained.
- `queue_counters`: one atomic daily number counter per department.
- `tickets`: one issued ticket that moves through the department's stages.
- `ticket_events`: append-only call, repeat, stage completion, and lifecycle history.
- `announcements`: durable ordered audio/display events.
- `audit_logs`: sensitive administrative actions.

## Required transaction patterns

### Issue a ticket

1. Resolve today's service date in `Asia/Tehran` in the application.
2. Start a transaction.
3. Lock the relevant `departments` row and confirm `is_active = 1` and `is_paused = 0`.
4. Find/create today's `service_days` row and ensure it is open.
5. Lock the `queue_counters` row for this service day and department with `SELECT ... FOR UPDATE`.
6. Increment the counter and insert the ticket at the department's first active stage.
7. Insert the `issued` ticket event.
8. Commit.

The unique daily ticket-number index is a final integrity guard. Do not generate numbers in application memory.

### Call next

1. Authenticate the user and verify their active service-point assignment.
2. Start a transaction.
3. Lock the service-point row and verify it is active.
4. Verify the department and stage are active.
5. Confirm the service point has no current ticket.
6. Select the oldest `waiting` ticket for the same service day, department, and stage, using `FOR UPDATE SKIP LOCKED` where supported.
7. Set it to `in_service`, assign the service point, and set `first_called_at` if this is the first call.
8. Insert a `called` ticket event and its announcement.
9. Commit.

The generated unique key `uq_ticket_current_service_point` prevents two in-service tickets from being assigned to the same service point. Row locking and the transaction prevent two service points from claiming the same ticket.

### Repeat current call

Lock and verify the service point's current ticket. Insert a `repeated` event and a new announcement. Do not change the ticket number, stage, assignment, or queue order.

### Complete current stage

Lock the service point and its current ticket. Insert a `stage_completed` event.

- If another active stage exists, move the ticket to that next stage, set status to `waiting`, and clear its current service-point assignment.
- If this is the final stage, set status to `completed`, set `completed_at`, and clear the assignment.
- The initial API should store `completion_outcome = 'unspecified'` unless an explicit outcome is supplied by a future, approved workflow. The current UI has no separate no-show action.

All state changes, events, and announcement inserts must commit or roll back together.

## Audio queue

The `announcements.id` sequence is the global ordering key. A TV client should claim only the oldest pending item, play one item at a time, and acknowledge it after playback ends. Claims need a lease/timeout and a stable claim token so a TV restart does not permanently strand an item. Duplicate acknowledgement must be idempotent.

## Daily rollover

At or after midnight in `Asia/Tehran`, close the previous `service_days` row and create the new day's row on demand or through a scheduled job. Do not delete tickets, ticket events, announcements, or reports. Old waiting tickets must not be eligible for the new day's queue.

## Migration assumptions

- Target database: MySQL 8.0.16 or later (InnoDB, enforced CHECK/foreign-key behavior).
- The migration creates the initial roles, departments, and stage definitions only. Service points and staff accounts are created through the admin panel or a later seed/setup command.
- Enforce that a service point's `department_id` matches its stage's department in application/domain validation; a later migration may add a composite foreign key if desired.
- Passwords are stored only as strong password hashes.
