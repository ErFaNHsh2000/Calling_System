# Calling System

A LAN-first clinic queue and patient-calling system.

## Confirmed product requirements

- Dynamic departments managed by an administrator.
- Each department owns one independent daily queue and ticket counter.
- Multiple service points (reception desks or rooms) may belong to one department and share its queue.
- A ticket can be assigned to only one service point at a time; allocation must be atomic on the server/database.
- Reception and doctor workspaces use the same reusable workflow where appropriate.
- Core call controls: **Call next**, **Repeat current call**, and **Complete current ticket**. There is no separate "Next" action.
- Completing a ticket closes the current ticket. The next call action selects the next eligible ticket.
- Department-level pause/resume is shared by all service points in that department and blocks new ticket issuance while paused.
- Android TV display runs in a browser and plays announcements through the TV speakers.
- Audio announcements are serialized in a single queue; a new announcement never interrupts an active one.
- Kiosk and TV display do not require login. Staff and administrators authenticate.
- Daily counters reset at 00:00; historical tickets and audit data are retained.
- Daily, weekly, monthly, and custom-range reporting.
- LAN operation must not depend on internet availability.

## Initial architecture

- Web client: React + TypeScript
- API: Node.js + Express + TypeScript
- Database: MySQL
- Realtime updates: Socket.IO
- Authentication and authorization: secure sessions/JWT strategy with server-enforced role and department/service-point scopes

## Repository structure

The project will be organized as a workspace with separate web and API applications plus shared documentation. Implementation will proceed incrementally, with queue integrity, authorization, and audio serialization treated as core system invariants.

## Development status

Project bootstrap and architecture are being established. Hardware-specific printer integration and final audio voice assets will be selected after the actual devices and environment are confirmed.

## Database setup (initial)

Requirements: Node.js 22+ and MySQL 8.0.16+.

1. Create an empty database named `calling_system` with `utf8mb4` character set.
2. Copy the root `.env.example` to `.env` and update `DATABASE_URL` with the local MySQL username/password.
3. From the repository root, run `npm install`.
4. Apply the initial schema with `npm run db:migrate -w @calling-system/api`.
5. Start both applications with `npm run dev`.

The migration creates the initial roles, departments, and workflow stages. Service points and staff accounts will be configured through the admin workspace in a later implementation step.

## General Practice ticket flow

A General Practice patient receives one ticket number at the kiosk. The ticket first enters the General Reception stage. When reception completes its stage, the same ticket number moves to the Doctor stage. No second ticket is issued for the doctor visit.

## Authentication bootstrap (local development)

1. Add a private `AUTH_JWT_SECRET` value to the root `.env`. Generate one with:
   ```bash
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```
   Do not commit the real `.env` file or share the secret.
2. Install the newly added API dependencies from the repository root:
   ```bash
   npm install
   ```
3. Apply pending database migrations:
   ```bash
   npm run db:migrate -w @calling-system/api
   ```
4. Create the first administrator (the password is entered without echoing):
   ```bash
   npm run admin:create -w @calling-system/api
   ```
   This command refuses to create another initial administrator once an admin role is assigned.
5. Start the API and use `POST /api/auth/login`, `GET /api/auth/me`, and `POST /api/auth/logout`.

Access tokens expire after eight hours. Logout revokes the persisted server-side session.
