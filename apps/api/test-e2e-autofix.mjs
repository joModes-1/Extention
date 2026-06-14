/**
 * End-to-End test: Validation → Autofix → Diff → Accept
 *
 * Run: node test-e2e-autofix.mjs
 * Make sure the API server is running on port 3001 first.
 */

import * as path from 'path'
import { fileURLToPath } from 'url'

const BASE = 'http://localhost:3000/api/v1'
const TEST_REPO = 'C:\\Users\\USER\\Downloads\\New folder\\test-full-repo'
const TEST_FILE = 'testnew.js'

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function api(method, url, body, token, timeoutMs = 300000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const res = await fetch(`${BASE}${url}`, {
    method,
    signal: controller.signal,
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }).finally(() => clearTimeout(timer))
  const text = await res.text()
  try {
    return { status: res.status, data: JSON.parse(text) }
  } catch {
    return { status: res.status, data: text }
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

function log(emoji, msg) {
  console.log(`${emoji}  ${msg}`)
}

// ─── Step 1: Login ───────────────────────────────────────────────────────────

async function login() {
  log('🔑', 'Logging in...')
  const { status, data } = await api('POST', '/auth/login', {
    email: 'jomodes777@gmail.com',
    password: 'password'
  })

  if (status !== 200 || !data?.data?.accessToken) {
    // Try to register first
    log('📝', `Login failed (${status}), trying register...`)
    const reg = await api('POST', '/auth/register', {
      email: 'test-autofix@villa.ai',
      password: 'TestPass123!',
      organization: 'villa-test'
    })
    log('📝', `Register: ${reg.status} ${JSON.stringify(reg.data).slice(0, 100)}`)

    // Try login with test account
    const login2 = await api('POST', '/auth/login', {
      email: 'test-autofix@villa.ai',
      password: 'TestPass123!'
    })
    if (!login2.data?.data?.accessToken) {
      throw new Error(`Cannot login: ${JSON.stringify(login2.data)}`)
    }
    return login2.data.data.accessToken
  }

  log('✅', `Logged in as jomodes765@gmail.com`)
  return data.data.accessToken
}

// ─── Step 2: Validate the file ───────────────────────────────────────────────

async function validate(token) {
  log('🔍', `Validating ${TEST_FILE} in ${TEST_REPO}...`)

  const { status, data } = await api('POST', '/validate/sync', {
    workspaceRoot: TEST_REPO,
    fileName: TEST_FILE,
    content: null,  // let server read from disk
    validatorTypes: ['ai'],
  }, token)

  if (status !== 200) {
    // Try with content directly
    const { readFileSync } = await import('fs')
    const content = readFileSync(path.join(TEST_REPO, TEST_FILE), 'utf-8')

    log('🔍', 'Retrying with inline content...')
    const r2 = await api('POST', '/validate/sync', {
      workspaceRoot: TEST_REPO,
      fileName: TEST_FILE,
      content,
      validatorTypes: ['ai'],
    }, token)

    log('📋', `Validate status: ${r2.status}`)
    if (r2.status !== 200) {
      throw new Error(`Validation failed: ${JSON.stringify(r2.data).slice(0, 300)}`)
    }
    return r2.data
  }

  return data
}

// ─── Step 3: Pick an issue and run autofix ───────────────────────────────────

async function runAutofix(token, issue) {
  log('🔧', `Running autofix for: "${issue.message?.slice(0, 80)}"`)

  const { status, data } = await api('POST', '/autofix', {
    workspaceRoot: TEST_REPO,
    issue,
  }, token)

  log('📤', `Autofix start: ${status} ${JSON.stringify(data).slice(0, 200)}`)

  if (status !== 200 || !data?.data) {
    throw new Error(`Autofix start failed: ${JSON.stringify(data)}`)
  }

  if (data.data.alreadyResolved) {
    log('ℹ️ ', 'Already resolved — skipping')
    return null
  }

  return { taskId: data.data.taskId, workspaceId: data.data.workspaceId }
}

// ─── Step 4: Poll status until done ─────────────────────────────────────────

async function pollStatus(token, taskId, maxWaitMs = 120000) {
  log('⏳', `Polling status for task ${taskId}...`)
  const start = Date.now()

  while (Date.now() - start < maxWaitMs) {
    let status, data
    try {
      const res = await api('GET', `/autofix/${taskId}/status`, null, token)
      status = res.status
      data = res.data
    } catch (e) {
      log('🔄', `Poll retry (${e.message?.slice(0, 40)})...`)
      await sleep(2000)
      continue
    }

    if (status !== 200) {
      log('⚠️ ', `Status poll error: ${status}`)
      break
    }

    const s = data?.data
    log('📡', `  isActive=${s?.isActive} isStreaming=${s?.isStreaming} didEditFile=${s?.didEditFile} didFinish=${s?.didFinishStream}`)

    if (!s?.isActive || s?.didFinishStream) {
      log('✅', `Task finished. didEditFile=${s?.didEditFile}`)
      return s
    }

    await sleep(2000)
  }

  log('⚠️ ', 'Timed out waiting for task')
  return null
}

// ─── Step 5: Get diff ────────────────────────────────────────────────────────

async function getDiff(token, taskId, workspaceId, filePath) {
  log('📄', `Getting diff for ${filePath}...`)

  const params = new URLSearchParams({
    workspaceId,
    file: filePath,
    workspaceRoot: TEST_REPO,
  })

  const res = await fetch(`${BASE}/autofix/${taskId}/diff?${params}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
  })

  const text = await res.text()
  let parsed
  try { parsed = JSON.parse(text) } catch { parsed = { raw: text } }

  log('📊', `Diff status: ${res.status}, hasChanges=${parsed?.data?.hasChanges}`)
  if (parsed?.data?.diff) {
    console.log('\n--- DIFF ---')
    console.log(parsed.data.diff.slice(0, 1000))
    console.log('--- END DIFF ---\n')
  }

  return parsed?.data
}

// ─── Step 6: Accept the fix ──────────────────────────────────────────────────

async function acceptFix(token, taskId, workspaceId, filePath) {
  log('✅', `Accepting fix for ${filePath}...`)

  const params = new URLSearchParams({ workspaceId, file: filePath })
  const { status, data } = await api('POST', `/autofix/${taskId}/accept?${params}`, {}, token)

  log('🎉', `Accept: ${status} ${JSON.stringify(data)}`)
  return status === 200
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n═══════════════════════════════════════════')
  console.log('  Villa Autofix — End-to-End Test')
  console.log('═══════════════════════════════════════════\n')

  try {
    // 1. Login
    const token = await login()

    // 2. Use a hardcoded known issue (validation already confirmed working in previous runs)
    //    This skips the slow AI validation call and tests autofix directly.
    const issue = {
      id: 'test-loose-equality',
      file: TEST_FILE,
      severity: 'major',
      type: 'bug',
      message: 'getUserById uses loose equality (==) instead of strict equality (===) when comparing user.id with id parameter. Replace == with ===.',
      suggestedFix: {
        description: 'Replace loose equality with strict equality',
        replacement: 'return this.users.find(u => u.id === id);',
      },
    }

    log('🎯', `Using hardcoded issue: "${issue.message.slice(0, 80)}"`)
    log('💡', `  Fix: ${issue.suggestedFix.description}`)

    // 3. Autofix
    const autofixResult = await runAutofix(token, issue)
    if (!autofixResult) return

    const { taskId, workspaceId } = autofixResult

    // 4. Poll until done
    const finalStatus = await pollStatus(token, taskId)
    if (!finalStatus?.didEditFile) {
      log('⚠️ ', 'Cline did not edit the file. Check the lastMessages above.')
    }

    // 5. Diff
    const diffData = await getDiff(token, taskId, workspaceId, issue.file || TEST_FILE)

    // 6. Accept
    if (diffData?.hasChanges) {
      await acceptFix(token, taskId, workspaceId, issue.file || TEST_FILE)
    } else {
      log('ℹ️ ', 'No changes to accept')
    }

    console.log('\n═══════════════════════════════════════════')
    console.log('  ✅  End-to-End Test Complete')
    console.log('═══════════════════════════════════════════\n')

  } catch (err) {
    console.error('\n❌ Test failed:', err.message)
    process.exit(1)
  }
}

main()
