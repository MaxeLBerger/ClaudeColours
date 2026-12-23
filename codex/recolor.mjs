import { withAppServer } from './src/app-server.mjs'
import { recolorOpenChats } from './src/recolor-open.mjs'

const result = await withAppServer(recolorOpenChats)
console.log(JSON.stringify(result, null, 2))
if (result.failed.length) process.exitCode = 1
