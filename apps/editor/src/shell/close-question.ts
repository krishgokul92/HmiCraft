/** The question about unsaved changes before a project or its window closes (07 § 7.2). */
import { create } from 'zustand';

export type CloseAnswer = 'save' | 'discard' | 'cancel';

export interface CloseQuestion {
  /** The project's name. */
  project: string;
  /** The names of what is not saved yet. */
  unsaved: readonly string[];
}

interface CloseQuestionState {
  question: CloseQuestion | null;
  /** Asks. A second request while the question is open (Alt+F4 again) gets the same answer. */
  ask(question: CloseQuestion): Promise<CloseAnswer>;
  answer(a: CloseAnswer): void;
}

let waiting: ((a: CloseAnswer) => void)[] = [];

export const useCloseQuestion = create<CloseQuestionState>()((set) => ({
  question: null,
  ask: (question) =>
    new Promise((resolve) => {
      waiting.push(resolve);
      set((s) => ({ question: s.question ?? question }));
    }),
  answer: (a) => {
    const all = waiting;
    waiting = [];
    set({ question: null });
    for (const resolve of all) resolve(a);
  },
}));
