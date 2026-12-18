import { isAbsolute } from "node:path";
import { readFile } from "node:fs/promises";
import { ApiError } from "./api-error";

export async function isMaintenanceEnabled() {
  const path = process.env.MAINTENANCE_GATE_FILE?.trim();
  if (!path) return false;
  if (!isAbsolute(path)) throw new Error("MAINTENANCE_GATE_FILE must be an absolute path.");
  try {
    return (await readFile(path, "utf8")).trim() === "CLOSED";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw new ApiError(503, "MAINTENANCE", "errors.maintenance", 60);
  }
}

export async function assertWritesEnabled() {
  if (await isMaintenanceEnabled()) throw new ApiError(503, "MAINTENANCE", "errors.maintenance", 60);
}
