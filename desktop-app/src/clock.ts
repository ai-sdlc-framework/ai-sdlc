/** The one place the app reads the time, so a test can pass a fixed instant instead. */
export const now = (): Date => new Date();
