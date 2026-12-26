/** Shared shapes for rubric extraction responses (no AI client code). */
export interface ExtractedQuestion {
  questionNumber: string;
  questionText: string;
  maxScore: number;
  parts: Array<{
    label: string;
    expectedAnswer: string;
    keyPoints: string[];
    marks: number;
  }>;
}

export interface ExtractedRubric {
  title: string;
  description?: string;
  courseCode?: string;
  examType?: string;
  questions: ExtractedQuestion[];
  totalMarks: number;
}

export interface ExtractionResult {
  success: boolean;
  rubric?: ExtractedRubric;
  error?: string;
  confidence?: number;
}
