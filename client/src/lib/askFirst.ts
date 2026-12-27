import { create } from "zustand";

export interface Question {
  /** What is about to happen, by name: "Delete “Sunset at Baga”?" */
  title: string;
  /** What changes, and whether it can come back. */
  body: string;
  /** The button that does it. */
  yes: string;
  no?: string;
}

interface Asking {
  question: Question | null;
  answer: (yes: boolean) => void;
}

export const useAsking = create<Asking>(() => ({ question: null, answer: () => {} }));

/** Asks in our own dialog (AskFirst.tsx). A second question while one is open is a no. */
export function askFirst(question: Question): Promise<boolean> {
  if (useAsking.getState().question) return Promise.resolve(false);
  return new Promise((resolve) =>
    useAsking.setState({
      question,
      answer: (yes) => {
        useAsking.setState({ question: null, answer: () => {} });
        resolve(yes);
      },
    }),
  );
}

/** A journal entry: its photos go with it, and there is no way back. */
export const askDelete = (title: string) =>
  askFirst({
    title: `Delete “${title}”?`,
    body: "The entry and its photos go for good.",
    yes: "Delete it",
    no: "Keep it",
  });
