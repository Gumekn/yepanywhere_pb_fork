import { fromUrlProjectId } from "@yep-anywhere/shared";
import { describe, expect, it } from "vitest";
import {
  buildReportAnalysisPrompt,
  resolveReportAnalysisProjectId,
} from "../reportAnalysis";

describe("reportAnalysis", () => {
  it("resolves workspace projectId from reports rootPath or document parent directory", () => {
    const fromRoot = resolveReportAnalysisProjectId(
      "/Users/me/research_tasks",
      {
        path: "reports/alpha.md",
        absolutePath: "/Users/me/research_tasks/reports/alpha.md",
      },
    );
    expect(fromRoot).not.toBeNull();
    expect(fromRoot && fromUrlProjectId(fromRoot)).toBe(
      "/Users/me/research_tasks",
    );

    const fromDocParent = resolveReportAnalysisProjectId("", {
      path: "reports/alpha.md",
      absolutePath: "/Users/me/research_tasks/reports/alpha.md",
    });
    expect(fromDocParent).not.toBeNull();
    expect(fromDocParent && fromUrlProjectId(fromDocParent)).toBe(
      "/Users/me/research_tasks/reports",
    );

    expect(
      resolveReportAnalysisProjectId("", {
        path: "reports/alpha.md",
      }),
    ).toBeNull();
  });

  it("builds default and custom prompts in English and Chinese", () => {
    const defaultEn = buildReportAnalysisPrompt({
      document: {
        path: "alpha.md",
        absolutePath: "/reports/alpha.md",
        title: "Alpha report",
      },
      anchor: { exact: "First line\n\nSecond line" },
      locale: "en",
    });
    expect(defaultEn).toBe(
      [
        "Please read `/reports/alpha.md` for full context and analyze the following selected passage in detail:",
        "",
        "> First line",
        ">",
        "> Second line",
      ].join("\n"),
    );

    const customZh = buildReportAnalysisPrompt({
      document: {
        path: "alpha.md",
        absolutePath: "/reports/alpha.md",
        title: "Alpha 报告",
      },
      anchor: { exact: "核心结论：延迟下降 40%。" },
      question: "这里的测试基线是什么？",
      locale: "zh-CN",
    });
    expect(customZh).toBe(
      [
        "这里的测试基线是什么？",
        "",
        "文档路径：`/reports/alpha.md`",
        "选中片段：",
        "> 核心结论：延迟下降 40%。",
      ].join("\n"),
    );
  });
});
