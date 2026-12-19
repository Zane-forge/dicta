import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { readExam, writeExam, type ExamId } from "../lib/exam";

interface ExamContextValue {
  exam: ExamId;
  setExam: (next: ExamId) => void;
}

const ExamContext = createContext<ExamContextValue>({
  exam: "ielts",
  setExam: () => {},
});

export function ExamProvider({ children }: { children: ReactNode }) {
  const [exam, setExamState] = useState<ExamId>(() => readExam());

  const setExam = useCallback((next: ExamId) => {
    setExamState(next);
    writeExam(next);
  }, []);

  return <ExamContext.Provider value={{ exam, setExam }}>{children}</ExamContext.Provider>;
}

export function useExam(): ExamContextValue {
  return useContext(ExamContext);
}
