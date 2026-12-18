# Initial Architecture

## Applications

- `apps/api`: Node.js, Express, TypeScript, Socket.IO, database access, authentication, authorization, queue domain logic, reporting.
- `apps/web`: React + TypeScript application with role-aware routes/workspaces for admin, staff, kiosk, and TV display.
- Shared contracts may be extracted into `packages/contracts` once API and event schemas stabilize.

## Core domain entities

- Department: owns the queue, daily counter, and shared pause/active state.
- ServicePoint: belongs to one department; represents a reception desk or room.
- User: authenticated staff or administrator.
- UserAssignment: grants a user access to one or more service points/departments with a role.
- ServiceDay: a clinic-local business day.
- Ticket: department-scoped sequence number within a service day.
- TicketEvent: immutable operational history such as issued, called, repeated, completed, and administrative changes.
- Announcement: durable record of an audio/display call, with an ordered playback state.

## Queue integrity invariants

1. Ticket numbers are unique within a department and service day.
2. Ticket allocation and service-point claiming are transactional.
3. A ticket cannot be claimed by two service points concurrently.
4. A service point has at most one current ticket unless a later explicit requirement changes this.
5. Repeat does not allocate a ticket or alter its assignment.
6. Completing a ticket releases the service point for its next call.
7. Pausing a department blocks new ticket issuance at the API/domain layer.
8. Daily rollover closes the prior service day and opens a new one; it does not delete history.

## Realtime and audio

- Socket.IO distributes authoritative server events to authorized clients.
- The TV display subscribes to display-safe call events.
- Audio playback is serialized by a single logical queue for the clinic display.
- Queue items need stable IDs and idempotent handling so reconnects do not replay announcements unintentionally.
- The browser reports playback completion; the server advances the durable queue according to a defined acknowledgement/lease policy.
- If the TV is offline, pending announcements remain recoverable according to retention and expiry policy.

## Security

- Authenticate staff/admin clients.
- Authorize every API operation using role plus department/service-point assignment.
- Kiosk and TV are public-purpose clients with narrowly scoped endpoints; they must not receive administrative or patient-sensitive data.
- Store password hashes, never plaintext passwords.
- Record sensitive administrative and queue actions in an audit trail.

## Operational considerations

- Use the clinic timezone for service-day boundaries and reports.
- Run database migrations under version control.
- Add health checks, structured logs, backup/restore guidance, and automated tests for concurrency-sensitive queue operations.
- Printer integration remains behind a small adapter/interface until the exact printer model and connection method are known.
