import { statSync } from 'node:fs'

/**
 * Whether a regular file sits at the path. A folder is no cached video: MMedia makes the folder of a DASH output before
 * it encodes, so counting it as a cache hit streamed a directory and broke playback of every video that failed once.
 */
export function isCachedFile(path: string) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}
