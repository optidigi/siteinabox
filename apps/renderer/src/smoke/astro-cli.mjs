import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

// Supervise Astro itself: native pnpm does not forward wrapper termination.
// Resolve its declared package bin instead of depending on CLI internals.
const astroManifest = import.meta.resolve("astro/package.json")
export const astroCli = fileURLToPath(new URL(JSON.parse(readFileSync(new URL(astroManifest), "utf8")).bin.astro, astroManifest))
