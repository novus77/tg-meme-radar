import ts from "typescript"

const program = ts.createProgram(
  [
    ...new Bun.Glob("web-toast*.ts").scanSync("."),
    ...new Bun.Glob("acceptance/web-toast*.ts").scanSync("."),
    ...new Bun.Glob("launch-*.ts").scanSync("."),
    ...new Bun.Glob("launch-adapters/**/*.ts").scanSync("."),
    ...new Bun.Glob("acceptance/launch-coverage*.ts").scanSync("."),
    ...new Bun.Glob("eth-*.ts").scanSync("."),
    "acceptance/ethereum-samples.ts",
    "market-lookup.test.ts",
    "acceptance/market-live.ts",
    "acceptance/discussion-feed.ts",
    "acceptance/independent-feed.ts",
    "market-demand.test.ts",
    "desk-fixture.ts",
    "token-data.test.ts",
    "token-detail.test.ts",
    "trade-stats.test.ts",
    "launch-data.test.ts",
    "launch-evidence.test.ts",
    "flap.test.ts",

    "desk.test.ts",
    "ethereum.test.ts",
    "start.ts",
    "check.ts",
    "curve.test.ts",
    "feed.ts",
    "radar.test.ts",
    "focus.test.ts",
    "sidepanel.test.ts",
  ],
  {
    strict: true,
    allowJs: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: ["bun"],
  },
)
const errors = ts.getPreEmitDiagnostics(program)
if (errors.length) {
  console.error(
    ts.formatDiagnostics(errors, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: process.cwd,
      getNewLine: () => "\n",
    }),
  )
  process.exitCode = 1
}
