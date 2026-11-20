import * as fs from "fs"
import * as os from "os"
import * as path from "path"

/**
 * Central place to generate paths for Cline's own scratch files (background-command
 * logs, large-output overflow logs) under the OS temp directory, so they land in one
 * predictable, git-ignored location instead of being scattered ad hoc across callers.
 */
export class ClineTempManager {
	private static readonly ROOT = path.join(os.tmpdir(), "cline-tmp")

	/** Unique path for a new temp file, e.g. createTempFilePath("background") -> .../cline-tmp/background-<ts>-<rand>.log */
	static createTempFilePath(prefix: string): string {
		fs.mkdirSync(ClineTempManager.ROOT, { recursive: true })
		const unique = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
		return path.join(ClineTempManager.ROOT, unique)
	}
}
