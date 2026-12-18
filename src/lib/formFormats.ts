export type ExportFormatId = "csv" | "xlsx" | "pdf" | "docx" | "json" | "txt" | "html";

export const EXPORT_FORMATS: { id: ExportFormatId; label: string; contentType: string }[] = [
    { id: "csv", label: "CSV — spreadsheets (Excel, Google Sheets)", contentType: "text/csv;charset=utf-8" },
    { id: "xlsx", label: "Excel workbook (.xlsx)", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    { id: "pdf", label: "PDF report (.pdf)", contentType: "application/pdf" },
    { id: "docx", label: "Word document (.docx)", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    { id: "json", label: "JSON data (.json)", contentType: "application/json;charset=utf-8" },
    { id: "txt", label: "Plain text (.txt)", contentType: "text/plain;charset=utf-8" },
    { id: "html", label: "HTML report (.html)", contentType: "text/html;charset=utf-8" },
];
