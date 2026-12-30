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

type WorksheetOptions = {
  headerRow?: number;
  freezeRows?: number;
  autoFilter?: boolean;
  mergeCells?: string[];
  rowHeights?: Record<number, number>;
  styleForCell?: (rowIndex: number, columnIndex: number, value: CellValue) => number;
};

function worksheetXml(rows: CellValue[][], widths: number[], options: WorksheetOptions = {}): string {
  const headerRow = options.headerRow ?? 0;
  const freezeRows = options.freezeRows ?? (options.autoFilter ? headerRow + 1 : 0);
  const rowXml = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      if (value === null || value === undefined || value === "") return "";
      const reference = `${columnName(columnIndex)}${rowIndex + 1}`;
      const styleId = options.styleForCell?.(rowIndex, columnIndex, value);
      const style = styleId === undefined ? "" : ` s="${styleId}"`;
      if (typeof value === "number" && Number.isFinite(value)) {
        return `<c r="${reference}" t="n"${style}><v>${value}</v></c>`;
      }
      return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join("");
    const height = options.rowHeights?.[rowIndex];
    const rowAttrs = height ? ` ht="${height}" customHeight="1"` : "";
    return `<row r="${rowIndex + 1}"${rowAttrs}>${cells}</row>`;
  }).join("");
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("");
  const filterXml = options.autoFilter
    ? `<autoFilter ref="A${headerRow + 1}:${columnName(Math.max(0, widths.length - 1))}${Math.max(headerRow + 1, rows.length)}"/>`
    : "";
  const mergeXml = options.mergeCells?.length
    ? `<mergeCells count="${options.mergeCells.length}">${options.mergeCells.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`
    : "";
  const pane = freezeRows
    ? `<pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomRight" state="frozen"/>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1" autoPageBreaks="0"/></sheetPr>
  <sheetViews><sheetView rightToLeft="1" showGridLines="0" zoomScale="90" workbookViewId="0">${pane}</sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="22"/>
  <cols>${cols}</cols><sheetData>${rowXml}</sheetData>${mergeXml}${filterXml}
  <pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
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
  const generatedAt = new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran", dateStyle: "long", timeStyle: "short"
  }).format(new Date());

  const summaryRows: CellValue[][] = [
    ["گزارش مدیریتی سوابق نوبت‌های درمانگاه"],
    ["خلاصه وضعیت‌ها، عملکرد بخش‌ها و مشخصات فیلتر گزارش"],
    ["زمان تهیه گزارش", generatedAt],
    ["فیلترهای اعمال‌شده"],
    ...filters.map((filter) => [filter]),
    [],
    ["خلاصه وضعیت نوبت‌ها"],
    ["شاخص", "تعداد", "شاخص", "تعداد"],
    ["کل نوبت‌ها", data.summary.total, "تکمیل‌شده", data.summary.completed],
    ["در انتظار", data.summary.waiting, "در حال خدمت", data.summary.inService],
    ["عدم مراجعه", data.summary.noShow, "رد خدمت", data.summary.rejected],
    ["لغوشده", data.summary.cancelled, "منقضی‌شده", data.summary.expired],
    [],
    ["عملکرد بخش‌ها"],
    ["نام بخش", "کل نوبت‌ها", "تکمیل‌شده", "در انتظار", "در حال خدمت", "عدم مراجعه", "رد خدمت", "لغوشده", "منقضی‌شده"],
    ...data.departments.map((item) => [
      item.departmentName, item.total, item.completed, item.waiting, item.inService,
      item.noShow, item.rejected, item.cancelled, item.expired
    ])
  ];

  const filterStartRow = 4;
  const filterEndRow = filterStartRow + filters.length;
  const summarySectionRow = filterEndRow + 1;
  const kpiHeaderRow = summarySectionRow + 1;
  const firstKpiRow = kpiHeaderRow + 1;
  const departmentSectionRow = firstKpiRow + 5;
  const departmentHeaderRow = departmentSectionRow + 1;
  const summaryOptions: WorksheetOptions = {
    freezeRows: departmentHeaderRow + 1,
    headerRow: departmentHeaderRow,
    autoFilter: true,
    mergeCells: [
      "A1:I1", "A2:I2", "A4:I4",
      ...filters.map((_, index) => `A${filterStartRow + index + 1}:I${filterStartRow + index + 1}`),
      `A${summarySectionRow + 1}:D${summarySectionRow + 1}`,
      `A${departmentSectionRow + 1}:I${departmentSectionRow + 1}`
    ],
    rowHeights: {
      0: 36, 1: 25, 2: 25, 3: 27,
      [summarySectionRow]: 30,
      [kpiHeaderRow]: 29,
      [firstKpiRow]: 31, [firstKpiRow + 1]: 31,
      [firstKpiRow + 2]: 31, [firstKpiRow + 3]: 31,
      [departmentSectionRow]: 30, [departmentHeaderRow]: 36
    },
    styleForCell: (row, col) => {
      if (row === 0) return 1;
      if (row === 1) return 2;
      if (row === 2) return col === 0 ? 3 : 4;
      if (row === 3) return 5;
      if (row >= filterStartRow && row < filterEndRow) return 6;
      if (row === summarySectionRow || row === departmentSectionRow) return 7;
      if (row === kpiHeaderRow || row === departmentHeaderRow) return 8;
      if (row >= firstKpiRow && row < firstKpiRow + 4) return col % 2 === 0 ? 9 : 10;
      if (row > departmentHeaderRow) return row % 2 === 0 ? 11 : 12;
      return 0;
    }
  };

  const ticketHeader = ["تاریخ شمسی", "شماره نوبت", "شماره مرحله", "بخش", "مرحله", "محل خدمت", "زمان صدور", "زمان پایان", "وضعیت", "نتیجه"];
  const ticketRows: CellValue[][] = [
    ticketHeader,
    ...data.tickets.map((ticket) => [
      formatPersianDate(ticket.serviceDate), ticket.ticketNumber, ticket.stageTicketNumber,
      ticket.departmentName, ticket.stageName, ticket.servicePointName ?? "تعیین‌نشده",
      formatPersianDateTime(ticket.issuedAt), formatPersianDateTime(ticket.completedAt),
      statusLabel(ticket.status, ticket.completionOutcome), outcomeLabel(ticket.completionOutcome)
    ])
  ];
  const ticketOptions: WorksheetOptions = {
    headerRow: 0,
    freezeRows: 1,
    autoFilter: true,
    rowHeights: { 0: 34 },
    styleForCell: (row, col, value) => {
      if (row === 0) return 8;
      if (col === 1 || col === 2) return row % 2 === 0 ? 14 : 13;
      if (col === 8) {
        if (value === "تکمیل‌شده") return 15;
        if (value === "در انتظار") return 16;
        if (value === "در حال خدمت") return 17;
        if (value === "لغوشده" || value === "منقضی‌شده" || value === "عدم مراجعه" || value === "رد خدمت") return 18;
      }
      return row % 2 === 0 ? 12 : 11;
    }
  };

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
  <numFmts count="0"/>
  <fonts count="5">
    <font><sz val="10"/><name val="Tahoma"/><family val="2"/><color rgb="FF243247"/></font>
    <font><b/><sz val="18"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FFDCE8FF"/><name val="Tahoma"/></font>
    <font><sz val="9"/><color rgb="FF64748B"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FF243247"/><name val="Tahoma"/></font>
  </fonts>
  <fills count="11">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF173B67"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF1FB"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF4F7FC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F1FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F5EC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF4DB"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFDECEC"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFD9E2EF"/></left><right style="thin"><color rgb="FFD9E2EF"/></right><top style="thin"><color rgb="FFD9E2EF"/></top><bottom style="thin"><color rgb="FFD9E2EF"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="19">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="1" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
    <xf numFmtId="0" fontId="4" fillId="10" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" readingOrder="2"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>` },
    { name: "xl/worksheets/sheet1.xml", content: worksheetXml(summaryRows, [25, 16, 25, 16, 19, 22, 19, 18, 18], summaryOptions) },
    { name: "xl/worksheets/sheet2.xml", content: worksheetXml(ticketRows, [17, 14, 14, 23, 21, 23, 23, 23, 17, 18], ticketOptions) }
  ];
  const blob = zipStore(files);
  downloadBlob(blob, `گزارش-نوبت‌ها-${filenameDate}.xlsx`);
}
