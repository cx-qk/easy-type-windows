import { resolve, join } from 'node:path'
import { SpeechService } from '../runtime/speech.mjs'

const root = resolve(
  process.argv[2] || join(process.env.APPDATA || 'runtime/data', 'com.easytype.desktop'),
)
const speech = new SpeechService(root)
try {
  await speech.initialize()
  speech.prepare(process.argv[3])
  await speech.task?.done
  if (!['standby', 'waking', 'ready'].includes(speech.snapshot().phase)) {
    throw new Error(speech.snapshot().message || 'Speech components are not ready')
  }
  console.log('Speech components verified in ' + root)
} finally {
  await speech.close()
}
