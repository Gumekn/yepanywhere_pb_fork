import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface GitExtractionResult {
  gitCommit: string;
  gitShortCommit: string;
  gitBranch: string;
  gitDirtyFiles: string[];
  churn90d: Map<string, number>;
  bugfix90d: Map<string, number>;
  lastModified: Map<string, string>;
  coChanges: Map<string, Array<{ file: string; count: number; ratio: number }>>;
  projectMapDrift: {
    baselineCommit: string;
    commitsBehind: number;
    changedFilesSinceBaseline: number;
    newFilesSinceBaseline: string[];
  };
}

function runGit(rootDir: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: rootDir,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function extractGitSignals(
  rootDir: string,
  knownFiles: Set<string>,
): GitExtractionResult {
  const gitCommit = runGit(rootDir, ["rev-parse", "HEAD"]) || "unknown";
  const gitShortCommit =
    runGit(rootDir, ["rev-parse", "--short", "HEAD"]) || "unknown";
  const gitBranch =
    runGit(rootDir, ["rev-parse", "--abbrev-ref", "HEAD"]) || "unknown";

  const statusOut = runGit(rootDir, ["status", "--porcelain"]);
  const gitDirtyFiles = statusOut
    ? statusOut
        .split("\n")
        .map((l) => l.slice(3).trim())
        .filter(Boolean)
    : [];

  const churn90d = new Map<string, number>();
  const bugfix90d = new Map<string, number>();
  const lastModified = new Map<string, string>();
  const pairCounts = new Map<string, Map<string, number>>();

  const logOut = runGit(rootDir, [
    "log",
    "--since=90 days ago",
    "--name-only",
    "--pretty=format:===COMMIT===%ad|%s",
    "--date=short",
  ]);

  if (logOut) {
    const blocks = logOut.split("===COMMIT===").slice(1);
    for (const block of blocks) {
      const lines = block
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const header = lines[0] ?? "";
      const [dateStr = "", subject = ""] = header.split("|");
      const isFix = /\b(fix|bug|repair|hotfix|crash|oom)\b|修复|竞态/i.test(
        subject,
      );
      const changed = [
        ...new Set(lines.slice(1).filter((f) => knownFiles.has(f))),
      ];

      for (const f of changed) {
        churn90d.set(f, (churn90d.get(f) ?? 0) + 1);
        if (isFix) bugfix90d.set(f, (bugfix90d.get(f) ?? 0) + 1);
        if (!lastModified.has(f) && dateStr) {
          lastModified.set(f, dateStr);
        }
      }

      // Compute co-changes only for focused commits (<= 18 files) to avoid mass-format noise
      if (changed.length >= 2 && changed.length <= 18) {
        for (let i = 0; i < changed.length; i++) {
          const a = changed[i];
          if (!a) continue;
          let mapA = pairCounts.get(a);
          if (!mapA) {
            mapA = new Map<string, number>();
            pairCounts.set(a, mapA);
          }
          for (let j = 0; j < changed.length; j++) {
            if (i === j) continue;
            const b = changed[j];
            if (!b) continue;
            mapA.set(b, (mapA.get(b) ?? 0) + 1);
          }
        }
      }
    }
  }

  const coChanges = new Map<
    string,
    Array<{ file: string; count: number; ratio: number }>
  >();
  for (const [file, map] of pairCounts) {
    const total = churn90d.get(file) ?? 1;
    const top = [...map.entries()]
      .filter(([, count]) => count >= 2)
      .map(([other, count]) => ({
        file: other,
        count,
        ratio: Math.round((count / total) * 100) / 100,
      }))
      .sort((a, b) => b.count - a.count || b.ratio - a.ratio)
      .slice(0, 6);
    if (top.length > 0) {
      coChanges.set(file, top);
    }
  }

  // Detect project-map drift
  let baselineCommit = "unknown";
  let commitsBehind = 0;
  let changedFilesSinceBaseline = 0;
  let newFilesSinceBaseline: string[] = [];

  try {
    const mapReadme = readFileSync(
      resolve(rootDir, "docs/project-map/README.md"),
      "utf8",
    );
    const m = mapReadme.match(/Git commit\s*\|\s*`([0-9a-f]{7,40})`/i);
    if (m?.[1]) {
      baselineCommit = m[1].slice(0, 9);
      const countStr = runGit(rootDir, [
        "rev-list",
        "--count",
        `${m[1]}..HEAD`,
      ]);
      commitsBehind = Number.parseInt(countStr, 10) || 0;
      const diffNameStatus = runGit(rootDir, [
        "diff",
        "--name-status",
        `${m[1]}..HEAD`,
        "--",
        "packages/server/src",
        "packages/client/src",
        "packages/shared/src",
      ]);
      if (diffNameStatus) {
        const diffLines = diffNameStatus.split("\n").filter(Boolean);
        changedFilesSinceBaseline = diffLines.length;
        newFilesSinceBaseline = diffLines
          .filter((l) => l.startsWith("A\t"))
          .map((l) => l.slice(2).trim())
          .filter((f) => !f.includes("codex-protocol/"))
          .slice(0, 40);
      }
    }
  } catch {
    // docs/project-map may not exist
  }

  return {
    gitCommit,
    gitShortCommit,
    gitBranch,
    gitDirtyFiles,
    churn90d,
    bugfix90d,
    lastModified,
    coChanges,
    projectMapDrift: {
      baselineCommit,
      commitsBehind,
      changedFilesSinceBaseline,
      newFilesSinceBaseline,
    },
  };
}
