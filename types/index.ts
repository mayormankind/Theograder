export type Page =
  | 'dashboard'
  | 'exams'
  | 'scripts'
  | 'upload'
  | 'rubrics'
  | 'create-rubric'
  | 'results'
  | 'report'
  | 'settings'
  | 'grading';

export interface Exam {
  id: string;
  title: string;
  description?: string;
  courseCode?: string;
  courseName?: string;
  totalMarks: number;
  duration?: number;
  examDate?: string;
  status: 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';
  examInstructions?: string;
  selectionStrategy?: 'BEST_SCORE' | 'FIRST_N';
  createdAt: string;
  updatedAt: string;
  _count?: {
    scripts: number;
    graded: number;
  };
}

export interface Script {
  id: string;
  filename: string;
  originalName: string;
  studentId?: string;
  studentName?: string;
  fileSize: number;
  mimeType: string;
  filePath: string;
  examId: string;
  status: 'UPLOADED' | 'PROCESSING' | 'PROCESSED' | 'GRADED';
  createdAt: string;
}

export interface RubricQuestion {
  id: string;
  questionNumber: string;
  questionText: string;
  parts: RubricPart[];
  totalMarks: number;
}

export interface RubricPart {
  id: string;
  label: string;
  expectedAnswer: string;
  keyPoints: string[];
  marks: number;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface GradingResult {
  questionId: string;
  questionNumber: string;
  partLabel: string;
  /** Raw AI label for the question (e.g. "Q1", "2(a)"); used to match overrides server-side. */
  label?: string;
  studentAnswer: string;
  expectedAnswer: string;
  score: number;
  maxScore: number;
  similarityScore: number;
  confidence: number;
  matchedConcepts: string[];
  partialConcepts: string[];
  missingConcepts: string[];
  /** Per-concept similarity (0-1), aligned to rubric points by index; falls back to the average similarity when a concept has no rubric point. */
  conceptSimilarities?: {
    concept: string;
    similarity: number;
    status: 'matched' | 'partial' | 'missing';
  }[];
  overrideScore?: number;
  answer?: string;
  questionText?: string;
  countedInTotal?: boolean;
  excludedReason?: string | null;
  /** True when a lecturer corrected this score by hand. */
  overridden?: boolean;
  /** Score before the lecturer's correction; null if never corrected. */
  originalScore?: number | null;
  /** Lecturer's note/reason for a correction, when given. */
  feedback?: string | null;
  attempted?: boolean;
  answerFound?: boolean;
  /**
   * Optional flag from the AI service: this answer may have been merged
   * into another question during segmentation. Absent until the service
   * sends it.
   */
  suspectedMergedAnswer?: boolean;
  /** True when segmentation flagged this answer for lecturer review. */
  needsReview?: boolean;
  /** Plain-language reason the answer was flagged, when given. */
  reviewReason?: string | null;
}

