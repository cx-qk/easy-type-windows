import { mkdir, cp, chmod, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const bin = join(root, 'runtime/bin')
const platform = process.platform === 'win32' ? 'win' : process.platform
const nodeVersion = '24.22.3'
await mkdir(bin, { recursive: true })

if (platform === 'win') {
  await cp(process.execPath, join(bin, 'node.exe'))
} else if (platform === 'darwin') {
  if (!['x64', 'arm64'].includes(process.arch)) throw new Error('Unsupported desktop architecture')
  if (!existsSync(join(bin, 'node'))) {
    const filename = 'node-v' + nodeVersion + '-' + platform + '-' + process.arch + '.tar.gz'
    const origin = 'https://nodejs.org/dist/v' + nodeVersion + '/'
    const response = await fetch(origin + filename, { signal: AbortSignal.timeout(180000) })
    if (!response.ok) throw new Error('Node runtime download failed: HTTP ' + response.status)
    const bytes = Buffer.from(await response.arrayBuffer())
    const checksumResponse = await fetch(origin + 'SHASUMS256.txt', {
      signal: AbortSignal.timeout(30000),
    })
    if (!checksumResponse.ok) throw new Error('Unable to download Node runtime checksums')
    const checksum = createHash('sha256').update(bytes).digest('hex')
    if (
      !(await checksumResponse.text())
        .split('\n')
        .some((line) => line === checksum + '  ' + filename)
    )
      throw new Error('Node runtime checksum mismatch')
    const archive = join(bin, filename)
    await writeFile(archive, bytes)
    execFileSync('tar', ['-xzf', archive, '-C', bin])
    await cp(join(bin, filename.slice(0, -7), 'bin/node'), join(bin, 'node'))
    await chmod(join(bin, 'node'), 0o755)
  }
} else {
  throw new Error('Unsupported desktop platform')
}
console.log('Prepared ' + platform + '-' + process.arch + ' desktop runtime')
