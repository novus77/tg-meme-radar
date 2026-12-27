import { mkdirSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
const root = join(import.meta.dir, "../..")
const output = resolve(Bun.argv[2] ?? join(root, "dist"))
const manifest = await Bun.file(join(import.meta.dir, "manifest.json")).json()
const dir = join(output, "Meme雷达-Chrome侧栏-V" + manifest.version)
mkdirSync(output, { recursive: true })
if (existsSync(dir + ".zip")) throw Error("已有同版压缩包，请指定新的输出目录")
mkdirSync(dir)
const files = [
  "manifest.json",
  "background.js",
  "web-worker.js",
  "web-host.js",
  "web-frame.html",
  "web-frame.js",
  "web-cards.js",
  "web-settings.js",
  "radar.png",
  "side.html",
  "side.css",
  "side.js",
  "target.js",
  "client.js",
  "market.js",
  "detail.js",
  "follow.js",
]
const archive = dir + ".zip"
for (const path of files) await Bun.write(join(dir, path), Bun.file(join(import.meta.dir, path)))
const result = Bun.spawnSync(["zip", "-X", "-q", archive, ...files], { cwd: dir })
if (!result.success) throw Error(result.stderr.toString())
console.log(archive)
