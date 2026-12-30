export type ReportExportSummary = {
  total: number;
  waiting: number;
  inService: number;
  completed: number;
  noShow: number;
  rejected: number;
  cancelled: number;
  expired: number;
};

export type ReportExportDepartment = {
  departmentId: number;
  departmentName: string;
  total: number;
  waiting: number;
  inService: number;
  completed: number;
  noShow: number;
  rejected: number;
  cancelled: number;
  expired: number;
};

export type ReportExportTicket = {
  id: number;
  serviceDate: string;
  ticketNumber: number;
  stageTicketNumber: number;
  status: string;
  completionOutcome: string | null;
  issuedAt: string;
  completedAt: string | null;
  departmentName: string;
  stageName: string;
  servicePointName: string | null;
};

export type ReportExportData = {
  total: number;
  summary: ReportExportSummary;
  departments: ReportExportDepartment[];
  tickets: ReportExportTicket[];
};

type CellValue = string | number | null | undefined;

function xmlEscape(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnName(index: number): string {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function worksheetXml(rows: CellValue[][], widths: number[], enableFilter = true): string {
  const rowXml = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      if (value === null || value === undefined || value === "") return "";
      const reference = `${columnName(columnIndex)}${rowIndex + 1}`;
      const style = rowIndex === 0 ? ' s="1"' : "";
      if (typeof value === "number" && Number.isFinite(value)) {
        return `<c r="${reference}" t="n"${style}><v>${value}</v></c>`;
      }
      return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("");
  const filterXml = enableFilter ? `<autoFilter ref="A1:${columnName(Math.max(0, widths.length - 1))}${Math.max(1, rows.length)}"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
  <cols>${cols}</cols><sheetData>${rowXml}</sheetData>${filterXml}
</worksheet>`;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const u16 = (view: DataView, at: number, value: number) => view.setUint16(at, value, true);
  const u32 = (view: DataView, at: number, value: number) => view.setUint32(at, value, true);

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.content);
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const localView = new DataView(local.buffer);
    u32(localView, 0, 0x04034b50); u16(localView, 4, 20); u16(localView, 6, 0x0800);
    u16(localView, 8, 0); u16(localView, 10, 0); u16(localView, 12, 0);
    u32(localView, 14, crc); u32(localView, 18, data.length); u32(localView, 22, data.length);
    u16(localView, 26, name.length); u16(localView, 28, 0);
    local.set(name, 30); local.set(data, 30 + name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    u32(centralView, 0, 0x02014b50); u16(centralView, 4, 20); u16(centralView, 6, 20);
    u16(centralView, 8, 0x0800); u16(centralView, 10, 0);
    u16(centralView, 12, 0); u16(centralView, 14, 0);
    u32(centralView, 16, crc); u32(centralView, 20, data.length); u32(centralView, 24, data.length);
    u16(centralView, 28, name.length); u16(centralView, 30, 0); u16(centralView, 32, 0);
    u16(centralView, 34, 0); u16(centralView, 36, 0); u32(centralView, 38, 0);
    u32(centralView, 42, offset); central.set(name, 46);
    centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  u32(endView, 0, 0x06054b50); u16(endView, 4, 0); u16(endView, 6, 0);
  u16(endView, 8, files.length); u16(endView, 10, files.length);
  u32(endView, 12, centralSize); u32(endView, 16, offset); u16(endView, 20, 0);
  const allParts = [...localParts, ...centralParts, end];
  const totalLength = allParts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of allParts) { output.set(part, cursor); cursor += part.length; }
  return new Blob([output.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}


function formatPersianDate(value: string): string {
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date(`${value}T12:00:00Z`));
}
function formatPersianDateTime(value: string | null): string {
  return value ? new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "short"
  }).format(new Date(value)) : "";
}
function statusLabel(status: string, outcome: string | null): string {
  if (outcome === "no_show") return "عدم مراجعه";
  if (outcome === "rejected") return "رد خدمت";
  return ({ waiting: "در انتظار", in_service: "در حال خدمت", completed: "تکمیل‌شده", cancelled: "لغوشده", expired: "منقضی‌شده" } as Record<string, string>)[status] ?? status;
}
function outcomeLabel(outcome: string | null): string {
  return ({ served: "خدمت انجام‌شده", no_show: "عدم مراجعه", rejected: "رد خدمت", unspecified: "نامشخص" } as Record<string, string>)[outcome ?? ""] ?? "";
}
export function downloadReportWorkbook(data: ReportExportData, filenameDate: string, filters: string[] = []) {
  const generatedAt = new Intl.DateTimeFormat("fa-IR", { timeZone: "Asia/Tehran", dateStyle: "long", timeStyle: "short" }).format(new Date());
  const summaryRows: CellValue[][] = [
    ["گزارش آماری نوبت‌های درمانگاه"],
    ["زمان تهیه", generatedAt],
    ...filters.map((filter) => ["فیلتر", filter]),
    ["تعداد کل نوبت‌ها", data.summary.total],
    ["تکمیل‌شده", data.summary.completed],
    ["عدم مراجعه", data.summary.noShow],
    ["رد خدمت", data.summary.rejected],
    ["لغوشده", data.summary.cancelled],
    ["منقضی‌شده", data.summary.expired],
    ["در انتظار", data.summary.waiting],
    ["در حال خدمت", data.summary.inService],
    [],
    ["عملکرد بخش‌ها"],
    ["بخش", "کل", "تکمیل‌شده", "عدم مراجعه", "رد خدمت", "لغوشده", "منقضی‌شده", "در انتظار", "در حال خدمت"],
    ...data.departments.map((item) => [
      item.departmentName, item.total, item.completed, item.noShow, item.rejected,
      item.cancelled, item.expired, item.waiting, item.inService
    ])
  ];
  const ticketRows: CellValue[][] = [
    ["تاریخ", "شماره نوبت", "شماره مرحله", "بخش", "مرحله فعلی", "محل خدمت", "زمان صدور", "زمان پایان", "وضعیت", "نتیجه"],
    ...data.tickets.map((ticket) => [
      formatPersianDate(ticket.serviceDate), ticket.ticketNumber, ticket.stageTicketNumber,
      ticket.departmentName, ticket.stageName, ticket.servicePointName ?? "",
      formatPersianDateTime(ticket.issuedAt), formatPersianDateTime(ticket.completedAt),\n      statusLabel(ticket.status, ticket.completionOutcome), outcomeLabel(ticket.completionOutcome)
    ])
  ];

  const files = [
    { name: "[Content_Types].xml", content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>` },
    { name: "_rels/.rels", content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>` },
    { name: "xl/workbook.xml", content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="خلاصه گزارش" sheetId="1" r:id="rId1"/><sheet name="سوابق نوبت‌ها" sheetId="2" r:id="rId2"/></sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>` },
    { name: "xl/styles.xml", content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
</styleSheet>` },
    { name: "xl/worksheets/sheet1.xml", content: worksheetXml(summaryRows, [30, 18, 18, 18, 18, 18, 18, 18, 18], false) },
    { name: "xl/worksheets/sheet2.xml", content: worksheetXml(ticketRows, [18, 14, 14, 24, 22, 24, 24, 24, 18, 18]) }
  ];
  const blob = zipStore(files);
  downloadBlob(blob, `گزارش-نوبت‌ها-${filenameDate}.xlsx`);
}
