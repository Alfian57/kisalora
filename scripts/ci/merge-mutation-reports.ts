import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

type MutantRecord = {
  status: string;
  [key: string]: unknown;
};

type FileReport = {
  language?: string;
  mutants: MutantRecord[];
  source?: string;
  [key: string]: unknown;
};

type MutationReport = {
  schemaVersion: string;
  thresholds: { high: number; low: number; break?: number | null };
  projectRoot?: string;
  files: Record<string, FileReport>;
  testFiles?: Record<string, unknown>;
  config?: Record<string, unknown>;
  framework?: Record<string, unknown>;
};

type StrykerBaseConfig = {
  mutate: string[];
  thresholds: { high: number; low: number; break: number | null };
};

type FileCounts = {
  killed: number;
  timeout: number;
  survived: number;
  noCoverage: number;
  errors: number;
  ignored: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every((entry): entry is string => typeof entry === "string")) {
    throw new Error(`Expected ${label} to be an array of strings.`);
  }
  return value;
}

function readNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Expected ${label} to be a finite number.`);
  }
  return value;
}

function parseStrykerConfig(raw: unknown): StrykerBaseConfig {
  if (!isRecord(raw) || !isRecord(raw.thresholds)) {
    throw new Error("Invalid stryker.config.json structure.");
  }
  const breakThreshold = raw.thresholds.break === null || raw.thresholds.break === undefined
    ? null
    : readNumber(raw.thresholds.break, "thresholds.break");
  return {
    mutate: readStringArray(raw.mutate, "mutate"),
    thresholds: {
      high: readNumber(raw.thresholds.high, "thresholds.high"),
      low: readNumber(raw.thresholds.low, "thresholds.low"),
      break: breakThreshold,
    },
  };
}

function parseShardReport(raw: unknown, filePath: string): MutationReport {
  if (!isRecord(raw) || !isRecord(raw.files)) {
    throw new Error(`Invalid Stryker shard report in ${filePath}: missing 'files' map.`);
  }
  const files: Record<string, FileReport> = {};
  for (const [key, entry] of Object.entries(raw.files)) {
    if (!isRecord(entry) || !Array.isArray(entry.mutants)) {
      throw new Error(`Invalid file entry '${key}' in ${filePath}.`);
    }
    const mutants: MutantRecord[] = [];
    for (const mutant of entry.mutants) {
      if (!isRecord(mutant) || typeof mutant.status !== "string") {
        throw new Error(`Invalid mutant record in '${key}' (${filePath}).`);
      }
      mutants.push({ ...mutant, status: mutant.status });
    }
    files[key] = { ...entry, mutants };
  }

  const thresholdsRaw = isRecord(raw.thresholds) ? raw.thresholds : {};
  const high = typeof thresholdsRaw.high === "number" ? thresholdsRaw.high : 80;
  const low = typeof thresholdsRaw.low === "number" ? thresholdsRaw.low : 60;
  const schemaVersion = typeof raw.schemaVersion === "string" ? raw.schemaVersion : "1.0";

  return {
    schemaVersion,
    thresholds: { high, low },
    projectRoot: typeof raw.projectRoot === "string" ? raw.projectRoot : undefined,
    files,
    testFiles: isRecord(raw.testFiles) ? raw.testFiles : undefined,
    config: isRecord(raw.config) ? raw.config : undefined,
    framework: isRecord(raw.framework) ? raw.framework : undefined,
  };
}

function emptyCounts(): FileCounts {
  return { killed: 0, timeout: 0, survived: 0, noCoverage: 0, errors: 0, ignored: 0 };
}

function countMutants(mutants: MutantRecord[]): FileCounts {
  const counts = emptyCounts();
  for (const mutant of mutants) {
    switch (mutant.status) {
      case "Killed":
        counts.killed += 1;
        break;
      case "Timeout":
        counts.timeout += 1;
        break;
      case "Survived":
        counts.survived += 1;
        break;
      case "NoCoverage":
        counts.noCoverage += 1;
        break;
      case "CompileError":
      case "RuntimeError":
        counts.errors += 1;
        break;
      case "Ignored":
      case "Pending":
        counts.ignored += 1;
        break;
      default:
        counts.errors += 1;
        break;
    }
  }
  return counts;
}

function addCounts(a: FileCounts, b: FileCounts): FileCounts {
  return {
    killed: a.killed + b.killed,
    timeout: a.timeout + b.timeout,
    survived: a.survived + b.survived,
    noCoverage: a.noCoverage + b.noCoverage,
    errors: a.errors + b.errors,
    ignored: a.ignored + b.ignored,
  };
}

function calcTotalScore(counts: FileCounts): number {
  const detected = counts.killed + counts.timeout;
  const valid = detected + counts.survived + counts.noCoverage;
  return valid === 0 ? 100 : (detected / valid) * 100;
}

function calcCoveredScore(counts: FileCounts): number {
  const detected = counts.killed + counts.timeout;
  const covered = detected + counts.survived;
  return covered === 0 ? 100 : (detected / covered) * 100;
}

function main() {
  const shardsDir = resolve(process.argv[2] ?? "reports/mutation/shards");
  const outputPath = resolve(process.argv[3] ?? "reports/mutation/mutation.json");
  const configPath = resolve(process.argv[4] ?? "stryker.config.json");

  const strykerConfig = parseStrykerConfig(JSON.parse(readFileSync(configPath, "utf8")) as unknown);
  const shardFiles = readdirSync(shardsDir)
    .filter((name) => name.endsWith(".json"))
    .sort();

  if (shardFiles.length === 0) {
    throw new Error(`No Stryker shard JSON reports found in ${shardsDir}.`);
  }

  const mergedFiles: Record<string, FileReport> = {};
  const mergedTestFiles: Record<string, unknown> = {};
  let template: MutationReport | null = null;

  for (const name of shardFiles) {
    const fullPath = join(shardsDir, name);
    const report = parseShardReport(JSON.parse(readFileSync(fullPath, "utf8")) as unknown, fullPath);
    if (!template) template = report;

    for (const [fileKey, fileReport] of Object.entries(report.files)) {
      if (fileKey in mergedFiles) {
        throw new Error(`Duplicate mutated file '${fileKey}' found across mutation shards (${name}).`);
      }
      mergedFiles[fileKey] = fileReport;
    }
    if (report.testFiles) {
      Object.assign(mergedTestFiles, report.testFiles);
    }
  }

  const missingConfigured = strykerConfig.mutate.filter((target) => !(target in mergedFiles));
  if (missingConfigured.length > 0) {
    throw new Error(
      `Mutation shard coverage incomplete! Missing files from stryker.config.json#mutate: ${missingConfigured.join(", ")}`,
    );
  }

  const sortedFiles = Object.keys(mergedFiles).sort();
  let total = emptyCounts();
  const rows: string[] = [];

  for (const fileKey of sortedFiles) {
    const counts = countMutants(mergedFiles[fileKey].mutants);
    total = addCounts(total, counts);
    rows.push(
      `| \`${fileKey}\` | ${calcTotalScore(counts).toFixed(2)}% | ${calcCoveredScore(counts).toFixed(2)}% | ${counts.killed} | ${counts.timeout} | ${counts.survived} | ${counts.noCoverage} | ${counts.errors} |`,
    );
  }

  const totalScore = calcTotalScore(total);
  const coveredScore = calcCoveredScore(total);

  const mergedReport: MutationReport = {
    schemaVersion: template?.schemaVersion ?? "1.0",
    thresholds: {
      high: strykerConfig.thresholds.high,
      low: strykerConfig.thresholds.low,
    },
    ...(template?.projectRoot ? { projectRoot: template.projectRoot } : {}),
    files: Object.fromEntries(sortedFiles.map((key) => [key, mergedFiles[key]])),
    ...(Object.keys(mergedTestFiles).length > 0 ? { testFiles: mergedTestFiles } : {}),
    ...(template?.framework ? { framework: template.framework } : {}),
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(mergedReport, null, 2), "utf8");

  const summaryLines = [
    "### Mutation Testing Summary (Merged Shards)",
    "",
    "| File | Total Score | Covered Score | Killed | Timeout | Survived | No Cov | Errors |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| **All files** | **${totalScore.toFixed(2)}%** | **${coveredScore.toFixed(2)}%** | **${total.killed}** | **${total.timeout}** | **${total.survived}** | **${total.noCoverage}** | **${total.errors}** |`,
    ...rows,
    "",
    `Merged ${shardFiles.length} shard report(s) into \`${outputPath}\`.`,
  ];

  console.log(summaryLines.join("\n"));

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    appendFileSync(stepSummaryPath, `${summaryLines.join("\n")}\n`, "utf8");
  }

  const breakThreshold = strykerConfig.thresholds.break;
  if (breakThreshold !== null && totalScore < breakThreshold) {
    console.error(
      `Final mutation score ${totalScore.toFixed(2)}% is lower than break threshold ${breakThreshold}%.`,
    );
    process.exit(1);
  }

  console.log(
    `Final mutation score ${totalScore.toFixed(2)}% meets break threshold ${breakThreshold ?? "none"}%.`,
  );
}

main();
