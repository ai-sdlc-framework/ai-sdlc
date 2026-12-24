export function stepInstructions(project: string, session: string): string[];

export function received(screen: string, marker: string): boolean;

export interface StepResult {
  passed: boolean;
  attached: boolean;
}

export function awaitStep(step: {
  marker: string;
  screen: () => string;
  attached: () => boolean;
  skipped: () => boolean;
  pause: () => Promise<void>;
}): Promise<StepResult>;

export function stepMessage(result: StepResult): string;
