/**
 * PulseDesk Zero-Dependency OpenXML (.xlsx) & CSV Exporter
 * Generates multi-sheet formatted Excel workbooks (styles, column widths,
 * frozen header rows, auto-filters, percentage formatting, semantic badges)
 * plus clean UTF-8 BOM CSV files.
 */
(function (global) {
  "use strict";

  const textEncoder = new TextEncoder();

  // ---- CRC32 & Minimal STORE ZIP Builder ----
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    for (const entry of entries) {
      const nameBytes = textEncoder.encode(entry.name);
      const dataBytes = typeof entry.content === "string" ? textEncoder.encode(entry.content) : entry.content;
      const crc = crc32(dataBytes);

      // Local file header (30 bytes + filename)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(localHeader.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true); // version needed
      ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      ldv.setUint16(8, 0, true); // compression: STORE
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataBytes.length, true);
      ldv.setUint32(22, dataBytes.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, dataBytes);

      // Central directory header (46 bytes + filename)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(centralHeader.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataBytes.length, true);
      cdv.setUint32(24, dataBytes.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const part of localParts) {
      out.set(part, pos);
      pos += part.length;
    }
    for (const part of centralParts) {
      out.set(part, pos);
      pos += part.length;
    }
    out.set(eocd, pos);
    return out;
  }

  // ---- XML Helpers ----
  function cleanXmlText(val) {
    if (val === null || val === undefined) return "";
    // Strip invalid XML 1.0 control characters while keeping \t \n \r
    return String(val).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  }

  function escXml(val) {
    return cleanXmlText(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colLetter(colIndexZeroBased) {
    let n = colIndexZeroBased + 1;
    let s = "";
    while (n > 0) {
      const mod = (n - 1) % 26;
      s = String.fromCharCode(65 + mod) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  // Style indices mapped to xl/styles.xml below
  const STYLES = {
    DEFAULT: 0,
    TITLE: 1,
    SUBTITLE: 2,
    SECTION: 3,
    HEADER: 4,
    BODY: 5,
    BODY_ALT: 6,
    CENTER: 7,
    CENTER_ALT: 8,
    PCT: 9,
    PCT_ALT: 10,
    BADGE_GREEN: 11,
    BADGE_BLUE: 12,
    BADGE_AMBER: 13,
    BADGE_RED: 14,
    BADGE_GRAY: 15
  };

  function buildStylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="8">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="15"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="16">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="9" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="9" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
  }

  /**
   * Builds a worksheet XML string from row definitions.
   * Each cell can be primitive or { v, t?: 'n'|'s', s?: styleIdx }.
   */
  function buildSheetXml(options) {
    const {
      rows,
      colWidths = [],
      freezeRow = 0,
      autoFilterRange = null,
      merges = []
    } = options;

    const colsXml = colWidths.length
      ? `<cols>${colWidths.map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
      : "";

    const freezeXml = freezeRow > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

    const rowsXml = rows.map((rowObj, rIdx) => {
      const rNum = rIdx + 1;
      const cells = Array.isArray(rowObj) ? rowObj : rowObj.cells;
      const heightAttr = (!Array.isArray(rowObj) && rowObj.height)
        ? ` ht="${rowObj.height}" customHeight="1"`
        : "";

      const cellsXml = cells.map((cell, cIdx) => {
        if (cell === null || cell === undefined) return "";
        const ref = `${colLetter(cIdx)}${rNum}`;
        const obj = (typeof cell === "object" && cell !== null && "v" in cell) ? cell : { v: cell };
        const styleAttr = typeof obj.s === "number" ? ` s="${obj.s}"` : "";

        if (typeof obj.v === "number" && Number.isFinite(obj.v)) {
          return `<c r="${ref}"${styleAttr}><v>${obj.v}</v></c>`;
        }
        const text = cleanXmlText(obj.v);
        return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escXml(text)}</t></is></c>`;
      }).join("");

      return `<row r="${rNum}"${heightAttr}>${cellsXml}</row>`;
    }).join("");

    const filterXml = autoFilterRange ? `<autoFilter ref="${autoFilterRange}"/>` : "";
    const mergesXml = merges.length
      ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
      : "";

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${freezeXml}
  <sheetFormatPr defaultRowHeight="19"/>
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${filterXml}
  ${mergesXml}
  <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  }

  function statusStyle(status) {
    switch (status) {
      case "Done":
      case "Completed":
      case "Resolved":
      case "Active":
      case "Deployed":
        return STYLES.BADGE_GREEN;
      case "In Progress":
      case "Investigating":
      case "Development":
        return STYLES.BADGE_BLUE;
      case "Review":
      case "Code Review":
      case "QA / Testing":
      case "Staging":
      case "On Hold":
      case "Medium":
      case "Carry Over":
        return STYLES.BADGE_AMBER;
      case "Blocked":
      case "Open":
      case "Critical":
      case "Blocker":
      case "High":
      case "At Risk":
      case "YES":
        return STYLES.BADGE_RED;
      default:
        return STYLES.BADGE_GRAY;
    }
  }

  function computeColWidths(rows, minWidths = [], maxWidth = 48) {
    const widths = [...minWidths];
    for (const rowObj of rows) {
      const cells = Array.isArray(rowObj) ? rowObj : rowObj.cells;
      cells.forEach((cell, idx) => {
        if (!cell) return;
        const val = (typeof cell === "object" && "v" in cell) ? cell.v : cell;
        const str = String(val ?? "");
        const longestLine = str.split(/\r?\n/).reduce((m, line) => Math.max(m, line.length), 0);
        const target = Math.min(maxWidth, Math.max(widths[idx] || 10, longestLine + 4));
        widths[idx] = target;
      });
    }
    return widths;
  }

  function estimateRowHeight(cells, colWidths) {
    let maxLines = 1;
    cells.forEach((cell, idx) => {
      if (!cell) return;
      const val = (typeof cell === "object" && "v" in cell) ? cell.v : cell;
      const str = String(val ?? "");
      if (!str) return;
      const width = Math.max(10, (colWidths[idx] || 18) - 2);
      const lines = str.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / width)), 0);
      if (lines > maxLines) maxLines = lines;
    });
    return Math.max(20, Math.min(140, maxLines * 15 + 6));
  }

  function isOverdue(task, todayStr) {
    if (!task.dueDate || task.status === "Done") return false;
    return task.dueDate < todayStr;
  }

  function formatLatestNotes(item) {
    const parts = [];
    if (item.notes && item.notes.trim()) {
      parts.push(item.notes.trim());
    }
    if (Array.isArray(item.logs) && item.logs.length > 0) {
      const recent = item.logs.slice(0, 3).map((l) => `[${l.date}] ${l.text}`);
      parts.push(recent.join("\n"));
    }
    return parts.join("\n---\n");
  }

  function sanitizeSheetName(name) {
    return String(name).replace(/[:\\/?*\[\]]/g, " ").trim().slice(0, 31) || "Sheet";
  }

  /**
   * Generates and downloads a formatted multi-sheet .xlsx workbook.
   */
  function getTaskAssigneeIds(task) {
    if (Array.isArray(task.assigneeIds) && task.assigneeIds.length) return task.assigneeIds;
    return task.assigneeId ? [task.assigneeId] : [];
  }

  function exportWorkbook({ projects, modules = [], members, tasks, issues, checkins = [], filterSummary = "All Records" }) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const moduleMap = new Map(modules.map((m) => [m.id, m]));
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const taskMap = new Map(tasks.map((t) => [t.id, t]));

    // ---- Sheet 1: Executive Summary ----
    const doneTasks = tasks.filter((t) => t.status === "Done" || t.eodStatus === "Completed").length;
    const pendingEod = tasks.filter((t) => (t.eodStatus || "Pending") === "Pending" && t.status !== "Done").length;
    const carryOverTasks = tasks.filter((t) => t.eodStatus === "Carry Over").length;
    const blockedTasks = tasks.filter((t) => t.status === "Blocked" || t.eodStatus === "Blocked").length;
    const overdueTasks = tasks.filter((t) => isOverdue(t, todayStr)).length;
    const openIssues = issues.filter((i) => i.status !== "Resolved").length;

    const summaryRows = [
      { height: 26, cells: [{ v: "lightbrigade's logs — Team & Daily EOD Report", s: STYLES.TITLE }] },
      { height: 20, cells: [{ v: `Generated: ${new Date().toLocaleString()}  |  Scope: ${filterSummary}`, s: STYLES.SUBTITLE }] },
      { height: 10, cells: [] },
      { height: 22, cells: [{ v: "Key Metrics", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }] },
      { height: 22, cells: [{ v: "Metric", s: STYLES.HEADER }, { v: "Value", s: STYLES.HEADER }, { v: "Notes", s: STYLES.HEADER }] },
      { height: 20, cells: [{ v: "Total Projects Included", s: STYLES.BODY }, { v: projects.length, s: STYLES.CENTER }, { v: "Active & planned projects", s: STYLES.BODY }] },
      { height: 20, cells: [{ v: "Total Assigned Tasks", s: STYLES.BODY_ALT }, { v: tasks.length, s: STYLES.CENTER_ALT }, { v: `${doneTasks} completed at EOD`, s: STYLES.BODY_ALT }] },
      { height: 20, cells: [{ v: "Completed at EOD", s: STYLES.BODY }, { v: doneTasks, s: doneTasks > 0 ? STYLES.BADGE_GREEN : STYLES.CENTER }, { v: `${pendingEod} pending · ${carryOverTasks} carry over`, s: STYLES.BODY }] },
      { height: 20, cells: [{ v: "Blocked Tasks", s: STYLES.BODY_ALT }, { v: blockedTasks, s: blockedTasks > 0 ? STYLES.BADGE_RED : STYLES.CENTER_ALT }, { v: "Requires manager attention", s: STYLES.BODY_ALT }] },
      { height: 20, cells: [{ v: "Overdue Tasks", s: STYLES.BODY }, { v: overdueTasks, s: overdueTasks > 0 ? STYLES.BADGE_RED : STYLES.CENTER }, { v: `Past due as of ${todayStr}`, s: STYLES.BODY }] },
      { height: 20, cells: [{ v: "Open / Investigating Issues", s: STYLES.BODY_ALT }, { v: openIssues, s: openIssues > 0 ? STYLES.BADGE_AMBER : STYLES.CENTER_ALT }, { v: `${issues.length} total issues logged`, s: STYLES.BODY_ALT }] },
      { height: 14, cells: [] },
      { height: 22, cells: [{ v: "Team Workload & EOD Rollup", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }] },
      { height: 22, cells: [
        { v: "Team Member", s: STYLES.HEADER },
        { v: "Role", s: STYLES.HEADER },
        { v: "Assigned Tasks", s: STYLES.HEADER },
        { v: "Completed EOD", s: STYLES.HEADER },
        { v: "Pending / Carry Over", s: STYLES.HEADER },
        { v: "Blocked", s: STYLES.HEADER }
      ] }
    ];

    members.forEach((m, idx) => {
      const mTasks = tasks.filter((t) => getTaskAssigneeIds(t).includes(m.id));
      const mDone = mTasks.filter((t) => t.status === "Done" || t.eodStatus === "Completed").length;
      const mBlocked = mTasks.filter((t) => t.status === "Blocked" || t.eodStatus === "Blocked").length;
      const mOpen = Math.max(0, mTasks.length - mDone - mBlocked);
      const alt = idx % 2 === 1;
      summaryRows.push({
        height: 20,
        cells: [
          { v: m.name, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: m.role || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: mTasks.length, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: mDone, s: mDone > 0 ? STYLES.BADGE_GREEN : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) },
          { v: mOpen, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: mBlocked, s: mBlocked > 0 ? STYLES.BADGE_RED : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) }
        ]
      });
    });

    summaryRows.push({ height: 14, cells: [] });
    const projectSectionRow = summaryRows.length + 1;
    summaryRows.push({
      height: 22,
      cells: [
        { v: "Project Health Rollup", s: STYLES.SECTION },
        { v: "", s: STYLES.SECTION },
        { v: "", s: STYLES.SECTION },
        { v: "", s: STYLES.SECTION },
        { v: "", s: STYLES.SECTION },
        { v: "", s: STYLES.SECTION }
      ]
    });
    summaryRows.push({
      height: 22,
      cells: [
        { v: "Project", s: STYLES.HEADER },
        { v: "Status", s: STYLES.HEADER },
        { v: "Target Date", s: STYLES.HEADER },
        { v: "Total Tasks", s: STYLES.HEADER },
        { v: "Completed", s: STYLES.HEADER },
        { v: "Open Issues", s: STYLES.HEADER }
      ]
    });

    projects.forEach((p, idx) => {
      const pTasks = tasks.filter((t) => t.projectId === p.id);
      const pDone = pTasks.filter((t) => t.status === "Done" || t.eodStatus === "Completed").length;
      const pIssues = issues.filter((i) => i.projectId === p.id && i.status !== "Resolved").length;
      const alt = idx % 2 === 1;
      summaryRows.push({
        height: 20,
        cells: [
          { v: p.name, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: p.status, s: statusStyle(p.status) },
          { v: p.targetDate || "—", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: pTasks.length, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: pDone, s: pDone > 0 ? STYLES.BADGE_GREEN : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) },
          { v: pIssues, s: pIssues > 0 ? STYLES.BADGE_AMBER : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) }
        ]
      });
    });

    // ---- Sheet 2: Tasks & EOD ----
    const taskHeaders = [
      "Task ID",
      "Task Date",
      "Project / Type",
      "Module & Lifecycle",
      "Task Title",
      "Assigned To",
      "Role",
      "Priority",
      "Status",
      "EOD Outcome",
      "Due Date",
      "Overdue?",
      "Open Issues",
      "EOD & Manager Notes"
    ];
    const taskRows = [
      { height: 26, cells: taskHeaders.map((h) => ({ v: h, s: STYLES.HEADER })) }
    ];
    const taskColMin = [11, 13, 20, 24, 30, 20, 18, 12, 14, 15, 13, 11, 12, 46];
    const taskColWidths = [11, 13, 22, 26, 34, 22, 18, 12, 14, 15, 13, 11, 12, 50];

    tasks.forEach((t, idx) => {
      const alt = idx % 2 === 1;
      const proj = projectMap.get(t.projectId);
      const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
      const assignees = getTaskAssigneeIds(t).map((id) => memberMap.get(id)).filter(Boolean);
      const assigneeNames = assignees.length ? assignees.map((m) => m.name).join(", ") : "Unassigned";
      const assigneeRoles = assignees.length ? [...new Set(assignees.map((m) => m.role).filter(Boolean))].join(", ") : "";
      const overdue = isOverdue(t, todayStr);
      const linkedOpenIssues = issues.filter((i) => i.taskId === t.id && i.status !== "Resolved").length;
      const eodOutcome = t.eodStatus || (t.status === "Done" ? "Completed" : "Pending");
      const notes = [t.eodNote ? `EOD: ${t.eodNote}` : "", formatLatestNotes(t)].filter(Boolean).join("\n");
      const cells = [
        { v: t.code || t.id, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: t.taskDate || t.assignedDate || "", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: proj ? proj.name : "Separate Task", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: mod ? `${mod.name} (${mod.stage})` : "—", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: t.title, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: assigneeNames, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: assigneeRoles, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: t.priority, s: statusStyle(t.priority) },
        { v: t.status, s: statusStyle(t.status) },
        { v: eodOutcome, s: statusStyle(eodOutcome) },
        { v: t.dueDate || "", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: overdue ? "YES" : "No", s: overdue ? STYLES.BADGE_RED : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) },
        { v: linkedOpenIssues, s: linkedOpenIssues > 0 ? STYLES.BADGE_AMBER : (alt ? STYLES.CENTER_ALT : STYLES.CENTER) },
        { v: notes, s: alt ? STYLES.BODY_ALT : STYLES.BODY }
      ];
      taskRows.push({ height: estimateRowHeight(cells, taskColWidths), cells });
    });

    // ---- Sheet 3: Issues & Blockers ----
    const issueHeaders = [
      "Issue ID",
      "Project",
      "Linked Task",
      "Issue Title",
      "Severity",
      "Status",
      "Owner",
      "Reported Date",
      "Resolved Date",
      "Description & Resolution Notes"
    ];
    const issueRows = [
      { height: 26, cells: issueHeaders.map((h) => ({ v: h, s: STYLES.HEADER })) }
    ];
    const issueColWidths = [11, 22, 26, 32, 12, 15, 18, 14, 14, 50];

    issues.forEach((iss, idx) => {
      const alt = idx % 2 === 1;
      const proj = projectMap.get(iss.projectId);
      const task = iss.taskId ? taskMap.get(iss.taskId) : null;
      const owner = memberMap.get(iss.ownerId);
      const notes = [iss.description || "", formatLatestNotes(iss)].filter(Boolean).join("\n");
      const cells = [
        { v: iss.code || iss.id, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: proj ? proj.name : "General", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: task ? `${task.code}: ${task.title}` : "—", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: iss.title, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: iss.severity, s: statusStyle(iss.severity) },
        { v: iss.status, s: statusStyle(iss.status) },
        { v: owner ? owner.name : "Unassigned", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: iss.reportedDate || "", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: iss.resolvedDate || "—", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: notes, s: alt ? STYLES.BODY_ALT : STYLES.BODY }
      ];
      issueRows.push({ height: estimateRowHeight(cells, issueColWidths), cells });
    });

    // ---- Sheet 4: Projects & Team ----
    const refRows = [
      { height: 22, cells: [{ v: "Projects Directory", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }] },
      { height: 24, cells: ["Project Name", "Status", "Lead", "Target Date", "Description"].map((h) => ({ v: h, s: STYLES.HEADER })) }
    ];
    projects.forEach((p, idx) => {
      const alt = idx % 2 === 1;
      const lead = memberMap.get(p.leadId);
      refRows.push({
        height: 22,
        cells: [
          { v: p.name, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: p.status, s: statusStyle(p.status) },
          { v: lead ? lead.name : "—", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: p.targetDate || "—", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: p.description || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY }
        ]
      });
    });
    refRows.push({ height: 14, cells: [] });
    refRows.push({ height: 22, cells: [{ v: "Project Modules & Lifecycles", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }] });
    refRows.push({ height: 24, cells: ["Module ID", "Project", "Module Name", "Lifecycle Stage", "Assigned Team", "Tasks (Done/Total)", "Notes"].map((h) => ({ v: h, s: STYLES.HEADER })) });
    modules.forEach((mod, idx) => {
      const alt = idx % 2 === 1;
      const proj = projectMap.get(mod.projectId);
      const assignees = (mod.assigneeIds || []).map((id) => memberMap.get(id)?.name).filter(Boolean).join(", ") || "Unassigned";
      const mTasks = tasks.filter((t) => t.moduleId === mod.id);
      const mDone = mTasks.filter((t) => t.status === "Done" || t.eodStatus === "Completed").length;
      refRows.push({
        height: 22,
        cells: [
          { v: mod.code || mod.id, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: proj ? proj.name : "—", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: mod.name, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: mod.stage || "Planning", s: statusStyle(mod.stage || "Planning") },
          { v: assignees, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: `${mDone} / ${mTasks.length}`, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: mod.notes || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY }
        ]
      });
    });
    refRows.push({ height: 14, cells: [] });
    refRows.push({ height: 22, cells: [{ v: "Team Roster", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }, { v: "", s: STYLES.SECTION }] });
    refRows.push({ height: 24, cells: ["Name", "Role", "Contact / Handle", "Capacity (Tasks)", "Availability", "Skills & Notes"].map((h) => ({ v: h, s: STYLES.HEADER })) });
    members.forEach((m, idx) => {
      const alt = idx % 2 === 1;
      const skillNotes = [m.skills ? `Skills: ${m.skills}` : "", m.notes || ""].filter(Boolean).join(" | ");
      refRows.push({
        height: 22,
        cells: [
          { v: m.name, s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: m.role || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: m.contact || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
          { v: Number(m.capacity) || 5, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: m.availability || "Available", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
          { v: skillNotes, s: alt ? STYLES.BODY_ALT : STYLES.BODY }
        ]
      });
    });

    // ---- Sheet 5: 1:1 & Team Logs ----
    const logHeaders = ["Log ID", "Date", "Type", "Team Member", "Project", "Summary / Notes", "Next Action"];
    const logRows = [
      { height: 26, cells: logHeaders.map((h) => ({ v: h, s: STYLES.HEADER })) }
    ];
    const logColWidths = [11, 13, 15, 20, 22, 46, 36];
    checkins.forEach((c, idx) => {
      const alt = idx % 2 === 1;
      const mem = c.memberId ? memberMap.get(c.memberId) : null;
      const proj = c.projectId ? projectMap.get(c.projectId) : null;
      const cells = [
        { v: c.code || c.id, s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: c.date || "", s: alt ? STYLES.CENTER_ALT : STYLES.CENTER },
        { v: c.type || "1:1", s: statusStyle(c.type === "Blocker" ? "Blocked" : c.type === "Feedback" ? "Done" : "In Progress") },
        { v: mem ? mem.name : "Whole Team", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: proj ? proj.name : "General", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: c.summary || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY },
        { v: c.nextAction || "", s: alt ? STYLES.BODY_ALT : STYLES.BODY }
      ];
      logRows.push({ height: estimateRowHeight(cells, logColWidths), cells });
    });

    const sheets = [
      {
        name: sanitizeSheetName("Executive Summary"),
        xml: buildSheetXml({
          rows: summaryRows,
          colWidths: [28, 22, 22, 14, 14, 15],
          merges: ["A1:F1", "A2:F2", "A4:C4", "A13:F13", `A${projectSectionRow}:F${projectSectionRow}`]
        })
      },
      {
        name: sanitizeSheetName("Tasks & EOD"),
        xml: buildSheetXml({
          rows: taskRows,
          colWidths: computeColWidths(taskRows, taskColMin, 52),
          freezeRow: 1,
          autoFilterRange: `A1:${colLetter(taskHeaders.length - 1)}${Math.max(1, taskRows.length)}`
        })
      },
      {
        name: sanitizeSheetName("Issues & Blockers"),
        xml: buildSheetXml({
          rows: issueRows,
          colWidths: computeColWidths(issueRows, [11, 20, 24, 28, 12, 14, 18, 13, 13, 46], 52),
          freezeRow: 1,
          autoFilterRange: `A1:${colLetter(issueHeaders.length - 1)}${Math.max(1, issueRows.length)}`
        })
      },
      {
        name: sanitizeSheetName("1-1 & Team Logs"),
        xml: buildSheetXml({
          rows: logRows,
          colWidths: computeColWidths(logRows, [11, 13, 14, 18, 20, 42, 32], 52),
          freezeRow: 1,
          autoFilterRange: `A1:${colLetter(logHeaders.length - 1)}${Math.max(1, logRows.length)}`
        })
      },
      {
        name: sanitizeSheetName("Projects & Team"),
        xml: buildSheetXml({
          rows: refRows,
          colWidths: [18, 22, 24, 18, 26, 20, 42]
        })
      }
    ];

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("\n  ")}
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("\n    ")}
  </sheets>
</workbook>`;

    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("\n  ")}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const zipEntries = [
      { name: "[Content_Types].xml", content: contentTypes },
      { name: "_rels/.rels", content: rootRels },
      { name: "xl/workbook.xml", content: workbookXml },
      { name: "xl/_rels/workbook.xml.rels", content: wbRels },
      { name: "xl/styles.xml", content: buildStylesXml() },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: s.xml }))
    ];

    const bytes = buildZip(zipEntries);
    const filename = `Lightbrigades_Logs_Report_${todayStr}.xlsx`;
    triggerDownload(bytes, filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return filename;
  }

  function csvCell(val) {
    const s = String(val ?? "");
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function exportTasksCsv({ projects, modules = [], members, tasks, issues }) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const moduleMap = new Map(modules.map((m) => [m.id, m]));
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const headers = [
      "Task ID", "Task Date", "Project / Type", "Module & Lifecycle", "Task Title", "Assigned To", "Role",
      "Priority", "Status", "EOD Outcome", "Due Date",
      "Overdue", "Open Issues", "EOD & Manager Notes"
    ];
    const lines = [headers.map(csvCell).join(",")];
    tasks.forEach((t) => {
      const proj = projectMap.get(t.projectId);
      const mod = t.moduleId ? moduleMap.get(t.moduleId) : null;
      const assignees = getTaskAssigneeIds(t).map((id) => memberMap.get(id)).filter(Boolean);
      const assigneeNames = assignees.length ? assignees.map((m) => m.name).join(", ") : "Unassigned";
      const assigneeRoles = assignees.length ? [...new Set(assignees.map((m) => m.role).filter(Boolean))].join(", ") : "";
      const openIssues = issues.filter((i) => i.taskId === t.id && i.status !== "Resolved").length;
      const eodOutcome = t.eodStatus || (t.status === "Done" ? "Completed" : "Pending");
      const notes = [t.eodNote ? `EOD: ${t.eodNote}` : "", formatLatestNotes(t)].filter(Boolean).join(" | ");
      lines.push([
        t.code || t.id,
        t.taskDate || t.assignedDate || "",
        proj ? proj.name : "Separate Task",
        mod ? `${mod.name} (${mod.stage})` : "",
        t.title,
        assigneeNames,
        assigneeRoles,
        t.priority,
        t.status,
        eodOutcome,
        t.dueDate || "",
        isOverdue(t, todayStr) ? "YES" : "No",
        openIssues,
        notes
      ].map(csvCell).join(","));
    });
    const csvContent = "\uFEFF" + lines.join("\r\n");
    const filename = `Tasks_EOD_${todayStr}.csv`;
    triggerDownload(textEncoder.encode(csvContent), filename, "text/csv;charset=utf-8");
    return filename;
  }

  function exportIssuesCsv({ projects, members, tasks, issues }) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    const headers = [
      "Issue ID", "Project", "Linked Task", "Issue Title",
      "Severity", "Status", "Owner", "Reported Date", "Resolved Date", "Description & Notes"
    ];
    const lines = [headers.map(csvCell).join(",")];
    issues.forEach((iss) => {
      const proj = projectMap.get(iss.projectId);
      const task = iss.taskId ? taskMap.get(iss.taskId) : null;
      const owner = memberMap.get(iss.ownerId);
      lines.push([
        iss.code || iss.id,
        proj ? proj.name : "General",
        task ? `${task.code}: ${task.title}` : "",
        iss.title,
        iss.severity,
        iss.status,
        owner ? owner.name : "Unassigned",
        iss.reportedDate || "",
        iss.resolvedDate || "",
        [iss.description || "", formatLatestNotes(iss)].filter(Boolean).join(" | ")
      ].map(csvCell).join(","));
    });
    const csvContent = "\uFEFF" + lines.join("\r\n");
    const filename = `Issues_Blockers_${todayStr}.csv`;
    triggerDownload(textEncoder.encode(csvContent), filename, "text/csv;charset=utf-8");
    return filename;
  }

  function triggerDownload(uint8Bytes, filename, mimeType) {
    const blob = new Blob([uint8Bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  global.PulseExporter = {
    exportWorkbook,
    exportTasksCsv,
    exportIssuesCsv
  };
})(window);
