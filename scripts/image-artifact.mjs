import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"

/** Every image of one release. */
export const imageApplications = ["cms", "renderer", "site", "postgres", "exchange-worker", "cloudflared"]

export async function sha256File(path) {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest("hex")
}

/** Written by the CI job that built and tested an image; publish-image.mjs refuses an archive that differs. */
export function imageReceipt({ image, tag, revision, archiveSha256, publishable }) {
  return { application: image, tag, sourceSHA: revision, archiveSha256, publishable,
    verificationRunId: process.env.GITHUB_RUN_ID ?? null, verificationRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null }
}
