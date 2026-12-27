const ALTERNATE_SCREEN_ENTRY = '\x1b[?1049h'
const ALTERNATE_SCREEN_EXIT = '\x1b[?1049l'
const FULL_RESET = '\x1bc'

/** Splits a serialized image where it last leaves the normal screen; null when it never enters alt. */
export function splitAtAlternateScreenEntry(
  ansi: string
): { normalAnsi: string; alternateAnsi: string } | null {
  const lastEntry = ansi.lastIndexOf(ALTERNATE_SCREEN_ENTRY)
  if (lastEntry === -1) {
    return null
  }
  // A replay can repeat the entry while already on alt; only the first one leaves the normal screen.
  const lastExit = Math.max(
    ansi.lastIndexOf(ALTERNATE_SCREEN_EXIT, lastEntry),
    ansi.lastIndexOf(FULL_RESET, lastEntry)
  )
  const start = ansi.indexOf(ALTERNATE_SCREEN_ENTRY, lastExit + 1)
  return {
    normalAnsi: ansi.slice(0, start),
    alternateAnsi: ansi.slice(start + ALTERNATE_SCREEN_ENTRY.length)
  }
}
