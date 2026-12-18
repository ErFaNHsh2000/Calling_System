# Confirmed Requirements

## Departments and queues

- Initial departments: General Practice, Laboratory, Radiology.
- Administrators can create, edit, activate/deactivate, and archive departments.
- A department has a name, optional short description, display configuration, and one daily queue.
- Each department has an independent daily ticket sequence starting at 1.
- At 00:00 in the clinic's configured timezone, the active service day closes and the next service day starts with counters at 1.
- Historical records are retained; reset must never delete prior-day tickets or reports.

## Service points

- A department may have one or more service points: reception desks or rooms.
- Service points share their parent department's queue.
- Administrators configure service-point names/numbers and assign staff accounts.
- A service point can manage only its own current ticket.
- The same reusable reception interface is used across departments and service points.

## Ticket lifecycle and staff actions

- A staff member selects **Call next** to atomically claim the next eligible waiting ticket for their service point.
- **Repeat current call** re-announces the current ticket without changing its queue position or assignment.
- **Complete current ticket** closes the current ticket. The next **Call next** action claims the next eligible waiting ticket.
- There is no separate "Next" button.
- Completion is used both when service is finished and when a repeatedly called patient does not appear. The data model should preserve enough event/audit detail to distinguish operational outcomes where possible without adding another primary action.
- A ticket must never be actively assigned to two service points at once.

## Department pause

- Pause/resume is a department-level shared state, not a per-service-point state.
- Any authorized staff member for that department can pause or resume ticket issuance (subject to the final permission policy).
- The pause state is reflected consistently in all staff panels and on the kiosk.
- While paused, new tickets cannot be issued for that department, including via direct API requests.
- Existing tickets and current service work are not deleted by pausing.

## Kiosk

- No login.
- Shows active departments dynamically.
- Selecting an available department issues the next ticket for that department and prints a ticket.
- Paused/inactive departments cannot issue tickets.
- Printer model and connection method are pending hardware confirmation.

## Waiting-room display and audio

- Android TV opens the display page in a browser; no login.
- Display shows calls and service-point destination; department-specific display behavior is configurable.
- New calls update in realtime without manual refresh.
- Audio is played through the TV speakers.
- All audio announcements are serialized through one playback queue. A new call waits until the current announcement has fully completed.
- Repeat calls are queued as new announcements.
- Queue recovery and duplicate prevention after browser reconnect/reload must be designed explicitly.

## Accounts and administration

- Staff and administrators authenticate; kiosk and TV do not.
- Admin manages accounts, roles, departments, service points, assignments, and system settings.
- Admin can inspect other application screens from the management workspace, with appropriate safeguards for write actions.
- Server-side authorization is mandatory; hiding UI elements is not an access-control mechanism.

## Reporting

- Retain ticket and operational history.
- Provide daily, weekly, monthly, and custom date-range reports.
- Aggregate counts by department and service point where applicable.
- Distinguish ticket issuance, calls/repeats, completed tickets, and other recorded outcomes.

## Network and runtime

- All clients and the server operate on the clinic LAN.
- Internet access may be available but is not required for core operation.
- Configure clinic timezone explicitly; do not assume the server's timezone matches the clinic.
