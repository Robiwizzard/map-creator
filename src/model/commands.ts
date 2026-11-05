/** Every edit to a map goes through a Command so it can be undone and redone. */
export interface Command {
  label: string;
  do(): void;
  undo(): void;
}

/** Several commands as one undo step. Undo runs them in reverse order. */
export function composeCommands(label: string, cmds: Command[]): Command {
  return {
    label,
    do: () => cmds.forEach((c) => c.do()),
    undo: () => [...cmds].reverse().forEach((c) => c.undo()),
  };
}

export const HISTORY_LIMIT = 200;

export type CommandStep = 'do' | 'undo' | 'redo';
/** Wraps every do / undo / redo a History performs (run performs it). */
export type CommandTracker = (cmd: Command, step: CommandStep, run: () => void) => void;

/** Undo/redo stacks for one scope (a map, or the project tree). In memory only. */
export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];

  constructor(
    readonly limit = HISTORY_LIMIT,
    private readonly tracker?: CommandTracker,
  ) {}

  private invoke(cmd: Command, step: CommandStep): void {
    const run = () => (step === 'undo' ? cmd.undo() : cmd.do());
    if (this.tracker) this.tracker(cmd, step, run);
    else run();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  /** The newest undo entry, if any. */
  get last(): Command | undefined {
    return this.undoStack[this.undoStack.length - 1];
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Run a command and record it. Clears the redo stack. */
  execute(cmd: Command): void {
    this.invoke(cmd, 'do');
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  /**
   * Take `cmd` out of the history (wherever it is) and undo it, leaving no undo or redo entry.
   * For a step that was only provisional (a cancelled preview). Returns false when not found.
   */
  discard(cmd: Command): boolean {
    const i = this.undoStack.indexOf(cmd);
    if (i < 0) return false;
    this.undoStack.splice(i, 1);
    this.invoke(cmd, 'undo');
    return true;
  }

  undo(): Command | undefined {
    const cmd = this.undoStack.pop();
    if (!cmd) return undefined;
    this.invoke(cmd, 'undo');
    this.redoStack.push(cmd);
    return cmd;
  }

  redo(): Command | undefined {
    const cmd = this.redoStack.pop();
    if (!cmd) return undefined;
    this.invoke(cmd, 'redo');
    this.undoStack.push(cmd);
    return cmd;
  }
}
