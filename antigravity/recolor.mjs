import { recolorOpenConversations } from './src/recolor-open.mjs'

const result = await recolorOpenConversations()
console.log(JSON.stringify(result, null, 2))
if (result.failed.length) process.exitCode = 1
