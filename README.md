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
