import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests.");

const parsedUrl = new URL(databaseUrl);
const connection = await mysql.createConnection({
  host: parsedUrl.hostname,
  port: Number(parsedUrl.port || 3306),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  database: decodeURIComponent(parsedUrl.pathname.replace(/^\//, "")),
  charset: "utf8mb4"
});

const baseUrl = process.env.TEST_API_URL ?? "http://127.0.0.1:4100";
const testPassword = "Integration-test-password-2026!";
let apiProcess: ChildProcess | undefined;

type ApiResult = {
  status: number;
  body: any;
};

async function api(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const raw = await response.text();
  return {
    status: response.status,
    body: raw ? JSON.parse(raw) : null
  };
}

async function seedFixtures() {
  const [departments] = await connection.query<any[]>(
    "SELECT id, code FROM departments WHERE code IN ('general-practice', 'laboratory', 'radiology')"
  );
  const departmentByCode = new Map<string, number>(
    departments.map((row) => [row.code, Number(row.id)])
  );

  const stageDefinitions = [
    { department: "general-practice", code: "registration", name: "پذیرش عمومی", order: 1 },
    { department: "general-practice", code: "doctor", name: "ویزیت پزشک", order: 2 },
    { department: "laboratory", code: "reception", name: "پذیرش آزمایشگاه", order: 1 },
    { department: "radiology", code: "reception", name: "پذیرش رادیولوژی", order: 1 }
  ];
  const stageIds = new Map<string, number>();

  for (const stage of stageDefinitions) {
    const departmentId = departmentByCode.get(stage.department);
    assert.ok(departmentId, `Missing migrated department: ${stage.department}`);
    const [rows] = await connection.execute<any[]>(
      "SELECT id FROM service_stages WHERE department_id = ? AND code = ?",
      [departmentId, stage.code]
    );
    assert.ok(rows[0], `Missing migrated stage: ${stage.department}/${stage.code}`);
    stageIds.set(`${stage.department}:${stage.code}`, Number(rows[0].id));
  }

  const pointDefinitions = [
    { department: "general-practice", stage: "registration", code: "it-reception", name: "تست پذیرش", type: "reception" },
    { department: "general-practice", stage: "doctor", code: "it-doctor", name: "تست پزشک", type: "room" },
    { department: "laboratory", stage: "reception", code: "it-lab", name: "تست آزمایشگاه", type: "reception" },
    { department: "radiology", stage: "reception", code: "it-radiology", name: "تست رادیولوژی", type: "reception" }
  ];
  const pointIds = new Map<string, number>();

  for (const point of pointDefinitions) {
    const departmentId = departmentByCode.get(point.department)!;
    const stageId = stageIds.get(`${point.department}:${point.stage}`)!;
    await connection.execute(
      `INSERT INTO service_points
         (department_id, stage_id, code, name, point_type, display_order, is_active)
       VALUES (?, ?, ?, ?, ?, 99, 1)
       ON DUPLICATE KEY UPDATE stage_id = VALUES(stage_id), name = VALUES(name),
         point_type = VALUES(point_type), is_active = 1`,
      [departmentId, stageId, point.code, point.name, point.type]
    );
    const [rows] = await connection.execute<any[]>(
      "SELECT id FROM service_points WHERE department_id = ? AND code = ?",
      [departmentId, point.code]
    );
    pointIds.set(point.code, Number(rows[0].id));
  }

  const [roleRows] = await connection.query<any[]>(
    "SELECT id, code FROM roles WHERE code IN ('staff', 'doctor')"
  );
  const roleIds = new Map<string, number>(roleRows.map((row) => [row.code, Number(row.id)]));
  assert.ok(roleIds.get("staff"), "Missing staff role");
  assert.ok(roleIds.get("doctor"), "Missing doctor role");

  const passwordHash = await bcrypt.hash(testPassword, 12);
  const users = [
    { username: "it.general.reception", name: "Integration Reception", role: "staff", point: "it-reception" },
    { username: "it.doctor", name: "Integration Doctor", role: "doctor", point: "it-doctor" },
    { username: "it.lab.reception", name: "Integration Lab Reception", role: "staff", point: "it-lab" },
    { username: "it.radiology.reception", name: "Integration Radiology Reception", role: "staff", point: "it-radiology" }
  ];

  const userIds = new Map<string, number>();
  for (const user of users) {
    await connection.execute(
      `INSERT INTO users (username, password_hash, display_name, is_active)
       VALUES (?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash),
         display_name = VALUES(display_name), is_active = 1`,
      [user.username, passwordHash, user.name]
    );
    const [userRows] = await connection.execute<any[]>(
      "SELECT id FROM users WHERE username = ?",
      [user.username]
    );
    const userId = Number(userRows[0].id);
    userIds.set(user.username, userId);

    await connection.execute("DELETE FROM user_roles WHERE user_id = ?", [userId]);
    await connection.execute("DELETE FROM user_service_points WHERE user_id = ?", [userId]);
    await connection.execute(
      "INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)",
      [userId, roleIds.get(user.role)]
    );
    await connection.execute(
      "INSERT INTO user_service_points (user_id, service_point_id) VALUES (?, ?)",
      [userId, pointIds.get(user.point)]
    );
    if (user.username === "it.lab.reception") {
      await connection.execute(
        "INSERT INTO user_service_points (user_id, service_point_id) VALUES (?, ?)",
        [userId, pointIds.get("it-radiology")]
      );
    }
  }

  return {
    receptionPointId: pointIds.get("it-reception")!,
    doctorPointId: pointIds.get("it-doctor")!,
    labPointId: pointIds.get("it-lab")!,
    radiologyPointId: pointIds.get("it-radiology")!
  };
}

async function waitForApi() {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (apiProcess?.exitCode !== null && apiProcess?.exitCode !== undefined) {
      throw new Error(`API process exited with code ${apiProcess.exitCode}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health/ready`);
      if (response.ok) return;
    } catch {
      // The server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("API did not become ready within 20 seconds.");
}

try {
  const fixtures = await seedFixtures();

  apiProcess = spawn(process.execPath, ["dist/server.js"], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit"
  });

  await waitForApi();

  const unauthenticatedCall = await api("/api/queue/call-next", { method: "POST" });
  assert.equal(unauthenticatedCall.status, 401, "Queue operations must require authentication.");

  const departments = await api("/api/queue/public/departments");
  assert.equal(departments.status, 200);
  assert.ok(
    departments.body.departments.some((department: any) => department.code === "general-practice"),
    "General practice must be available on the public kiosk."
  );

  const issued = await api("/api/queue/tickets", {
    method: "POST",
    body: { departmentCode: "general-practice" }
  });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.equal(issued.body.ticket.ticketNumber, 1);
  assert.equal(issued.body.ticket.stageTicketNumber, 1);
  assert.equal(issued.body.ticket.status, "waiting");
  const ticketId = issued.body.ticket.id;

  const receptionLogin = await api("/api/auth/login", {
    method: "POST",
    body: {
      username: "it.general.reception",
      password: testPassword,
      servicePointId: fixtures.receptionPointId
    }
  });
  assert.equal(receptionLogin.status, 200, JSON.stringify(receptionLogin.body));
  const receptionToken = receptionLogin.body.accessToken as string;

  const receptionCall = await api("/api/queue/call-next", {
    method: "POST",
    token: receptionToken
  });
  assert.equal(receptionCall.status, 200, JSON.stringify(receptionCall.body));
  assert.equal(receptionCall.body.ticket.id, ticketId);
  assert.equal(receptionCall.body.ticket.status, "in_service");

  const repeated = await api("/api/queue/repeat-current", {
    method: "POST",
    token: receptionToken
  });
  assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
  assert.equal(repeated.body.ticket.id, ticketId);

  const referral = await api(`/api/queue/tickets/${ticketId}/stage-outcome`, {
    method: "POST",
    token: receptionToken,
    body: { outcome: "refer" }
  });
  assert.equal(referral.status, 200, JSON.stringify(referral.body));
  assert.equal(referral.body.ticket.stageTicketNumber, 1);
  assert.equal(referral.body.ticket.status, "waiting");
  assert.equal(referral.body.ticket.stageName, "ویزیت پزشک");

  const doctorLogin = await api("/api/auth/login", {
    method: "POST",
    body: {
      username: "it.doctor",
      password: testPassword,
      servicePointId: fixtures.doctorPointId
    }
  });
  assert.equal(doctorLogin.status, 200, JSON.stringify(doctorLogin.body));
  const doctorToken = doctorLogin.body.accessToken as string;

  const doctorCall = await api("/api/queue/call-next", {
    method: "POST",
    token: doctorToken
  });
  assert.equal(doctorCall.status, 200, JSON.stringify(doctorCall.body));
  assert.equal(doctorCall.body.ticket.id, ticketId);
  assert.equal(doctorCall.body.ticket.stageTicketNumber, 1);

  const served = await api(`/api/queue/tickets/${ticketId}/stage-outcome`, {
    method: "POST",
    token: doctorToken,
    body: { outcome: "served" }
  });
  assert.equal(served.status, 200, JSON.stringify(served.body));
  assert.equal(served.body.ticket.status, "completed");
  assert.equal(served.body.ticket.completionOutcome, "served");

  const [ticketRows] = await connection.execute<any[]>(
    "SELECT status, completion_outcome FROM tickets WHERE id = ?",
    [ticketId]
  );
  assert.equal(ticketRows[0]?.status, "completed");
  assert.equal(ticketRows[0]?.completion_outcome, "served");

  const [eventRows] = await connection.execute<any[]>(
    "SELECT event_type FROM ticket_events WHERE ticket_id = ? ORDER BY id",
    [ticketId]
  );
  assert.deepEqual(
    eventRows.map((row) => row.event_type),
    ["issued", "called", "repeated", "stage_referred", "called", "completed"]
  );

  const secondIssued = await api("/api/queue/tickets", {
    method: "POST",
    body: { departmentCode: "general-practice" }
  });
  assert.equal(secondIssued.status, 201, JSON.stringify(secondIssued.body));
  assert.equal(secondIssued.body.ticket.ticketNumber, 2);

  const secondReceptionCall = await api("/api/queue/call-next", {
    method: "POST",
    token: receptionToken
  });
  assert.equal(secondReceptionCall.status, 200, JSON.stringify(secondReceptionCall.body));
  const secondTicketId = secondReceptionCall.body.ticket.id;

  const noShow = await api(`/api/queue/tickets/${secondTicketId}/stage-outcome`, {
    method: "POST",
    token: receptionToken,
    body: { outcome: "no_show" }
  });
  assert.equal(noShow.status, 200, JSON.stringify(noShow.body));
  assert.equal(noShow.body.ticket.status, "completed");
  assert.equal(noShow.body.ticket.completionOutcome, "no_show");

  const multiPointLogin = await api("/api/auth/login", {
    method: "POST",
    body: { username: "it.lab.reception", password: testPassword }
  });
  assert.equal(multiPointLogin.status, 409, JSON.stringify(multiPointLogin.body));
  assert.equal(multiPointLogin.body.error, "SERVICE_POINT_SELECTION_REQUIRED");
  assert.equal(multiPointLogin.body.servicePoints.length, 2);

  const unassignedPointLogin = await api("/api/auth/login", {
    method: "POST",
    body: {
      username: "it.radiology.reception",
      password: testPassword,
      servicePointId: fixtures.labPointId
    }
  });
  assert.equal(unassignedPointLogin.status, 403, JSON.stringify(unassignedPointLogin.body));
  assert.equal(unassignedPointLogin.body.error, "SERVICE_POINT_NOT_ASSIGNED");

  const singleStageCases = [
    { departmentCode: "laboratory", username: "it.lab.reception", pointId: fixtures.labPointId },
    { departmentCode: "radiology", username: "it.radiology.reception", pointId: fixtures.radiologyPointId }
  ];

  for (const testCase of singleStageCases) {
    const issuedSingleStage = await api("/api/queue/tickets", {
      method: "POST",
      body: { departmentCode: testCase.departmentCode }
    });
    assert.equal(issuedSingleStage.status, 201, JSON.stringify(issuedSingleStage.body));
    assert.equal(issuedSingleStage.body.ticket.ticketNumber, 1);
    const singleStageTicketId = issuedSingleStage.body.ticket.id;

    const login = await api("/api/auth/login", {
      method: "POST",
      body: {
        username: testCase.username,
        password: testPassword,
        servicePointId: testCase.pointId
      }
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const token = login.body.accessToken as string;

    const call = await api("/api/queue/call-next", {
      method: "POST",
      token
    });
    assert.equal(call.status, 200, JSON.stringify(call.body));
    assert.equal(call.body.ticket.id, singleStageTicketId);

    const forbiddenNoShow = await api(`/api/queue/tickets/${singleStageTicketId}/stage-outcome`, {
      method: "POST",
      token,
      body: { outcome: "no_show" }
    });
    assert.equal(forbiddenNoShow.status, 403, JSON.stringify(forbiddenNoShow.body));
    assert.equal(forbiddenNoShow.body.error, "OUTCOME_NOT_ALLOWED_FOR_STAGE");

    const servedSingleStage = await api(`/api/queue/tickets/${singleStageTicketId}/stage-outcome`, {
      method: "POST",
      token,
      body: { outcome: "served" }
    });
    assert.equal(servedSingleStage.status, 200, JSON.stringify(servedSingleStage.body));
    assert.equal(servedSingleStage.body.ticket.status, "completed");
    assert.equal(servedSingleStage.body.ticket.completionOutcome, "served");
  }

  console.log("PASS: public ticket issuance and independent stage numbering");
  console.log("PASS: reception login, call-next and repeat-current");
  console.log("PASS: referral to doctor queue and doctor completion");
  console.log("PASS: reception no-show closes the ticket without referral");
  console.log("PASS: laboratory and radiology accept only the served outcome");
  console.log("PASS: multi-point login requires explicit service point selection");
  console.log("PASS: users cannot log in to unassigned service points");
  console.log("PASS: authentication is required for queue operations");
} finally {
  if (apiProcess && apiProcess.exitCode === null) {
    apiProcess.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        apiProcess?.kill("SIGKILL");
        resolve();
      }, 5_000);
      apiProcess?.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
  await connection.end();
}
