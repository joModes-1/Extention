import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import type { AutofixSnapshot, AutofixSnapshotKey } from './types'

const SNAPSHOTS_FILE = path.join(os.tmpdir(), 'villa-autofix-snapshots.json')
const snapshots: Map<AutofixSnapshotKey, AutofixSnapshot> = new Map()

function load(): void {
  try {
    if (fs.existsSync(SNAPSHOTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SNAPSHOTS_FILE, 'utf-8'))
      if (data && typeof data === 'object') {
        for (const [k, v] of Object.entries(data)) {
          snapshots.set(k, v as AutofixSnapshot)
        }
      }
    }
  } catch { /* non-fatal */ }
}

function save(): void {
  try {
    const data: Record<string, AutofixSnapshot> = {}
    for (const [k, v] of snapshots.entries()) data[k] = v
    fs.writeFileSync(SNAPSHOTS_FILE, JSON.stringify(data, null, 2), 'utf-8')
  } catch { /* non-fatal */ }
}

load()

export function makeKey(workspaceId: string, taskId: string, filePath: string): AutofixSnapshotKey {
  return `${workspaceId}::${taskId}::${filePath}`
}

export function getSnapshot(key: AutofixSnapshotKey): AutofixSnapshot | undefined {
  return snapshots.get(key)
}

export function setSnapshot(key: AutofixSnapshotKey, snap: AutofixSnapshot): void {
  snapshots.set(key, snap)
  save()
}

export function deleteSnapshot(key: AutofixSnapshotKey): void {
  snapshots.delete(key)
  save()
}

export function hasSnapshot(key: AutofixSnapshotKey): boolean {
  return snapshots.has(key)
}
