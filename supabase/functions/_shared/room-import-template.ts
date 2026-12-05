// Generated from src/modules/rooms/room-import-template.ts. DO NOT EDIT.
import { zipWorkbookParts } from "./xlsx-package.ts";

const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const officeRels =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRels =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const workbookType =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";

const sheets = [
  {
    name: "객실 타입",
    headers: [
      "타입 코드",
      "타입명",
      "기준 인원",
      "최대 인원",
      "기본 청소 시간(분)",
      "기본 청소 단가(원)",
    ],
    textColumns: 2,
  },
  { name: "객실", headers: ["호실", "타입 코드"], textColumns: 2 },
] as const;

export function buildRoomCatalogImportTemplate(): Uint8Array {
  const entries: Record<string, string> = {};
  const overrides: string[] = [];
  const relations: string[] = [];
  const tabs: string[] = [];
  for (const [index, sheet] of sheets.entries()) {
    const id = index + 1;
    const file = "worksheets/sheet" + id + ".xml";
    const header = sheet.headers.map((name, i) =>
      '<c r="' + String.fromCharCode(65 + i) + '1" t="inlineStr"><is><t>' +
      name + "</t></is></c>"
    ).join("");
    entries["xl/" + file] = '<worksheet xmlns="' + spreadsheet + '"><cols>' +
      '<col min="1" max="' + sheet.textColumns +
      '" width="20" customWidth="1" style="1"/>' +
      (sheet.headers.length > sheet.textColumns
        ? '<col min="3" max="' + sheet.headers.length +
          '" width="24" customWidth="1"/>'
        : "") +
      '</cols><sheetData><row r="1">' + header +
      "</row></sheetData></worksheet>";
    tabs.push(
      '<sheet name="' + sheet.name + '" sheetId="' + id + '" r:id="rId' + id +
        '"/>',
    );
    relations.push(
      '<Relationship Id="rId' + id + '" Type="' + officeRels +
        '/worksheet" Target="' + file + '"/>',
    );
    overrides.push(
      '<Override PartName="/xl/' + file + '" ContentType="' + workbookType +
        '.worksheet+xml"/>',
    );
  }
  entries["[Content_Types].xml"] =
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="' + workbookType +
    '.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="' + workbookType +
    '.styles+xml"/>' + overrides.join("") + "</Types>";
  entries["_rels/.rels"] = '<Relationships xmlns="' + packageRels +
    '"><Relationship Id="rId1" Type="' +
    officeRels + '/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  entries["xl/workbook.xml"] = '<workbook xmlns="' + spreadsheet +
    '" xmlns:r="' + officeRels + '"><sheets>' +
    tabs.join("") + "</sheets></workbook>";
  entries["xl/_rels/workbook.xml.rels"] = '<Relationships xmlns="' +
    packageRels + '">' + relations.join("") +
    '<Relationship Id="styles" Type="' + officeRels +
    '/styles" Target="styles.xml"/></Relationships>';
  // Excel's built-in text number format (49) also applies to new cells below the header.
  entries["xl/styles.xml"] = '<styleSheet xmlns="' + spreadsheet +
    '"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return zipWorkbookParts(entries);
}
