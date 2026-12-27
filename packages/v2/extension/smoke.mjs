// Preserve the existing demo launcher while sharing the isolated panel harness.
Bun.env.PLAYWRIGHT_CORE ||= Bun.env.PW
Bun.env.TEST_CHROME ||= Bun.env.CHROME
Bun.argv.push("--demo")
await import("../panel-e2e.mjs")
