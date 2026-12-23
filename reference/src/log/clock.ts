/** Clock seam of the log module (AISDLC-769); a test pins the time through `createFileLog`'s `now`. */
export function now(): Date {
  return new Date();
}
