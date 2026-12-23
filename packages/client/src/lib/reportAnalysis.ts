import {
  type ReportCommentAnchor,
  type ReportDocument,
  type UrlProjectId,
  toUrlProjectId,
} from "@yep-anywhere/shared";

function isAbsoluteFsPath(path: string): boolean {
  return path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path);
}

function parentDirectoryOf(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!isAbsoluteFsPath(normalized)) return null;

  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash < 0) return null;
  if (lastSlash === 0) return "/";
  const parent = normalized.slice(0, lastSlash);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}/` : parent;
}

/**
 * Determine the workspace directory to launch a report-analysis session in.
 * Prefers the configured reports root so sibling reports and research assets
 * remain inside the agent's working directory; falls back to the document's
 * parent folder when only its absolute file path is known.
 */
export function resolveReportAnalysisProjectId(
  rootPath: string,
  document?: { path: string; absolutePath?: string } | null,
): UrlProjectId | null {
  const trimmedRoot = rootPath.trim();
  if (trimmedRoot && isAbsoluteFsPath(trimmedRoot)) {
    return toUrlProjectId(trimmedRoot);
  }

  const absPath = document?.absolutePath?.trim() ?? "";
  const parentDir = absPath ? parentDirectoryOf(absPath) : null;
  return parentDir ? toUrlProjectId(parentDir) : null;
}

export function formatMarkdownBlockquote(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

export interface BuildReportAnalysisPromptOptions {
  document: Pick<ReportDocument, "path" | "absolutePath" | "title">;
  anchor: Pick<ReportCommentAnchor, "exact">;
  question?: string;
  locale?: string;
}

/**
 * Build the initial prompt sent to the chosen agent when analyzing a selected
 * passage from a report document.
 */
export function buildReportAnalysisPrompt({
  document,
  anchor,
  question = "",
  locale = "en",
}: BuildReportAnalysisPromptOptions): string {
  const documentPath = (document.absolutePath || document.path).trim();
  const quotedPassage = formatMarkdownBlockquote(anchor.exact);
  const trimmedQuestion = question.trim();
  const isZh = locale.toLowerCase().startsWith("zh");

  if (trimmedQuestion) {
    return isZh
      ? [
          trimmedQuestion,
          "",
          `文档路径：\`${documentPath}\``,
          "选中片段：",
          quotedPassage,
        ].join("\n")
      : [
          trimmedQuestion,
          "",
          `Document path: \`${documentPath}\``,
          "Selected passage:",
          quotedPassage,
        ].join("\n");
  }

  return isZh
    ? [
        `请结合文档 \`${documentPath}\` 的完整上下文，深入分析以下选中片段：`,
        "",
        quotedPassage,
      ].join("\n")
    : [
        `Please read \`${documentPath}\` for full context and analyze the following selected passage in detail:`,
        "",
        quotedPassage,
      ].join("\n");
}
