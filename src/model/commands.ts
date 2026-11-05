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

/** Undo/redo stacks for one scope (a map, or the project tree). In memory only. */
export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];

  constructor(readonly limit = HISTORY_LIMIT) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Run a command and record it. Clears the redo stack. */
  execute(cmd: Command): void {
    cmd.do();
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(): Command | undefined {
    const cmd = this.undoStack.pop();
    if (!cmd) return undefined;
    cmd.undo();
    this.redoStack.push(cmd);
    return cmd;
  }

  redo(): Command | undefined {
    const cmd = this.redoStack.pop();
    if (!cmd) return undefined;
    cmd.do();
    this.undoStack.push(cmd);
    return cmd;
  }
}
