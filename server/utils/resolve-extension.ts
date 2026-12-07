// First entry is the fallback when the stored filename's extension is not in the list
const EXTENSIONS_BY_TYPE: Record<string, string[]> = {
  photo: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'gif', 'tiff'],
  video: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'],
  audio: ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg'],
}

export default function resolveExtension(type: string | undefined, filename: string) {
  const allowed = EXTENSIONS_BY_TYPE[type?.toLowerCase() ?? 'photo'] ?? EXTENSIONS_BY_TYPE.photo!
  const ext = filename.split('.').at(-1)?.toLowerCase()

  return ext && allowed.includes(ext) ? ext : allowed[0]!
}
