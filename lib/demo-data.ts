// ── TheoGrader demo data ────────────────────────────────────────────────────
// STATIC SAMPLE CONTENT ONLY. Nothing here comes from the production
// database, the pilot exam, or a live grading run. Every script, matric
// number, answer and score below is fictional sample text written for the
// public demo at /demo, so visitors can see what a graded result looks
// like without signing up.
//
// Rules applied (IFS 207 sample exam): 5 questions, 20 marks each, answer
// any 3. The best 3 attempted scores count; the maximum total is 60.
// A question a student did not attempt, or that was dropped by the
// best-3 rule, has countedInTotal: false and never contributes to a total.
//
// DO NOT reuse the real pilot scripts or matric numbers here.

import type { GradingResult } from "@/types";

export const DEMO_EXAM = {
  courseCode: "IFS 207",
  courseName: "Introduction to Information Systems",
  examTitle: "IFS 207: First Semester Examination",
  examLabel: "Sample exam",
  instructions:
    "Answer any THREE of the five questions. Each question carries 20 marks. Only your best three scores count, so the maximum total is 60 marks.",
  selectionRule: "Best 3 of 5 attempted · Max total 60",
} as const;

export interface DemoScript {
  /** Stable key for the script switcher (never a real script id). */
  id: string;
  /** Fictional matric number — the DEMO/ prefix marks it as sample data. */
  matricNumber: string;
  results: GradingResult[];
}

/** Questions counted in the total (attempted and kept by the best-3 rule). */
export function countedResults(results: GradingResult[]): GradingResult[] {
  return results.filter((r) => r.countedInTotal !== false);
}

/** Total and maximum from counted questions only, rounded to 2dp. */
export function demoTotals(results: GradingResult[]): {
  total: number;
  max: number;
} {
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const counted = countedResults(results);
  return {
    total: round2(counted.reduce((sum, r) => sum + r.score, 0)),
    max: round2(counted.reduce((sum, r) => sum + r.maxScore, 0)),
  };
}

const Q1_TEXT =
  "Define an information system. Explain the five components of an information system, giving one example of each component.";
const Q1_EXPECTED =
  "An information system is a set of interrelated components that collect, process, store and distribute information to support decision making and control in an organisation. The five components are hardware, software, data, people and procedures, each illustrated with a concrete example.";

const Q2_TEXT =
  "Explain the difference between data and information. Describe, with an example, how raw data is processed into useful information.";
const Q2_EXPECTED =
  "Data are raw, unprocessed facts and figures; information is data that has been processed into a form that is meaningful and useful for decision making. The answer explains the processing steps (collecting, organising, analysing, presenting) with a worked example.";

const Q3_TEXT =
  "Describe the systems development life cycle (SDLC). Explain the purpose of each phase and why the testing phase cannot be skipped.";
const Q3_EXPECTED =
  "The SDLC is the step-by-step process for building an information system: planning, analysis, design, implementation, testing and maintenance. Each phase has a stated purpose, and testing is justified as the stage where errors are found and corrected before users receive the system.";

const Q4_TEXT =
  "What is a database management system (DBMS)? Explain three advantages of using a DBMS instead of keeping records in separate flat files.";
const Q4_EXPECTED =
  "A DBMS is software that stores, retrieves and manages data in a database. Advantages include reduced data duplication, improved data security, concurrent access by many users, and easier searching and reporting compared with separate flat files.";

const Q5_TEXT =
  "Explain how information systems support decision making in an organisation. Distinguish between structured, semi-structured and unstructured decisions, giving one example of each.";
const Q5_EXPECTED =
  "Information systems collect data from across the organisation, process it quickly and present it as reports managers can act on. Structured decisions are routine and rule-based, semi-structured decisions mix clear rules with judgement, and unstructured decisions are novel with no set procedure; each type is illustrated with an example.";

const NOT_ATTEMPTED: Pick<
  GradingResult,
  | "studentAnswer"
  | "score"
  | "similarityScore"
  | "confidence"
  | "matchedConcepts"
  | "partialConcepts"
  | "missingConcepts"
  | "conceptSimilarities"
  | "countedInTotal"
> = {
  studentAnswer: "",
  score: 0,
  similarityScore: 0,
  confidence: 0,
  matchedConcepts: [],
  partialConcepts: [],
  missingConcepts: [],
  conceptSimilarities: [],
  countedInTotal: false,
};

export const DEMO_SCRIPTS: DemoScript[] = [
  {
    id: "demo-script-1",
    matricNumber: "DEMO/25/001",
    results: [
      {
        questionId: "demo-q1",
        questionNumber: "1",
        partLabel: "",
        questionText: Q1_TEXT,
        expectedAnswer: Q1_EXPECTED,
        studentAnswer:
          "An information system is a combination of people, machines and methods organised to collect, process and share information that helps an organisation make decisions. The five components are hardware, such as the computers in the school laboratory; software, such as the operating system and the result processing program; data, such as student records; people, such as the lecturers and the examinations officer; and procedures, such as the steps for entering and checking scores. All five must work together, because if the data is wrong the information the system gives will also be wrong.",
        score: 15,
        maxScore: 20,
        similarityScore: 82,
        confidence: 88,
        matchedConcepts: [
          "Definition of an information system",
          "Five components named",
        ],
        partialConcepts: ["One example of each component"],
        missingConcepts: [],
        conceptSimilarities: [
          {
            concept: "Definition of an information system",
            similarity: 0.92,
            status: "matched",
          },
          {
            concept: "Five components named",
            similarity: 0.85,
            status: "matched",
          },
          {
            concept: "One example of each component",
            similarity: 0.58,
            status: "partial",
          },
        ],
        countedInTotal: true,
      },
      {
        questionId: "demo-q2",
        questionNumber: "2",
        partLabel: "",
        questionText: Q2_TEXT,
        expectedAnswer: Q2_EXPECTED,
        studentAnswer:
          "Data are raw facts and figures that have not been processed, while information is data that has been processed into a form that is useful for making decisions. For example, the scores of students in a class are data. When the scores are added, averaged and arranged into a result sheet, they become information that the head of department can use to know how the class performed. Processing involves collecting the data, entering it, sorting it and presenting it as a report.",
        score: 12,
        maxScore: 20,
        similarityScore: 71,
        confidence: 76,
        matchedConcepts: ["Data vs information distinction"],
        partialConcepts: ["Processing steps described"],
        missingConcepts: ["Worked example fully explained"],
        conceptSimilarities: [
          {
            concept: "Data vs information distinction",
            similarity: 0.88,
            status: "matched",
          },
          {
            concept: "Processing steps described",
            similarity: 0.64,
            status: "partial",
          },
          {
            concept: "Worked example fully explained",
            similarity: 0.41,
            status: "missing",
          },
        ],
        countedInTotal: true,
      },
      {
        questionId: "demo-q3",
        questionNumber: "3",
        partLabel: "",
        questionText: Q3_TEXT,
        expectedAnswer: Q3_EXPECTED,
        studentAnswer:
          "The systems development life cycle is the step by step process used to build an information system. The phases are planning, analysis, design, implementation, testing and maintenance. In planning the problem is identified and the project is approved. In analysis the requirements of the users are gathered. In design the new system is drawn up, including the database and the screens. In implementation the system is built and installed. Testing must not be skipped because it is the stage where errors are found and corrected before the system is given to users; a system released without testing can fail during examinations and lose student records. In maintenance the system is updated and faults are fixed.",
        score: 17,
        maxScore: 20,
        similarityScore: 88,
        confidence: 91,
        matchedConcepts: [
          "SDLC phases named in order",
          "Purpose of each phase explained",
          "Why testing cannot be skipped",
        ],
        partialConcepts: [],
        missingConcepts: [],
        conceptSimilarities: [
          {
            concept: "SDLC phases named in order",
            similarity: 0.94,
            status: "matched",
          },
          {
            concept: "Purpose of each phase explained",
            similarity: 0.86,
            status: "matched",
          },
          {
            concept: "Why testing cannot be skipped",
            similarity: 0.79,
            status: "matched",
          },
        ],
        countedInTotal: true,
      },
      {
        questionId: "demo-q4",
        questionNumber: "4",
        partLabel: "",
        questionText: Q4_TEXT,
        expectedAnswer: Q4_EXPECTED,
        studentAnswer:
          "A database management system is a software that is used to store and manage data in a database. One advantage is that it reduces duplication because the same record is stored once and used by many people. It also makes it easier to find records than searching through many separate files.",
        score: 9,
        maxScore: 20,
        similarityScore: 64,
        confidence: 68,
        matchedConcepts: ["DBMS definition"],
        partialConcepts: ["Advantage: reduced duplication"],
        missingConcepts: [
          "Advantage: data security",
          "Advantage: concurrent access",
        ],
        conceptSimilarities: [
          { concept: "DBMS definition", similarity: 0.81, status: "matched" },
          {
            concept: "Advantage: reduced duplication",
            similarity: 0.52,
            status: "partial",
          },
          {
            concept: "Advantage: data security",
            similarity: 0.38,
            status: "missing",
          },
          {
            concept: "Advantage: concurrent access",
            similarity: 0.3,
            status: "missing",
          },
        ],
        countedInTotal: false,
        excludedReason: "Dropped by the best-3 rule (lowest of 4 attempted)",
      },
      {
        questionId: "demo-q5",
        questionNumber: "5",
        partLabel: "",
        questionText: Q5_TEXT,
        expectedAnswer: Q5_EXPECTED,
        ...NOT_ATTEMPTED,
        maxScore: 20,
        missingConcepts: [
          "Role of IS in decision making",
          "Structured vs semi-structured vs unstructured",
          "One example of each decision type",
        ],
        conceptSimilarities: [
          {
            concept: "Role of IS in decision making",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "Structured vs semi-structured vs unstructured",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "One example of each decision type",
            similarity: 0,
            status: "missing",
          },
        ],
        excludedReason: "Not attempted",
      },
    ],
  },
  {
    id: "demo-script-2",
    matricNumber: "DEMO/25/002",
    results: [
      {
        questionId: "demo-q1",
        questionNumber: "1",
        partLabel: "",
        questionText: Q1_TEXT,
        expectedAnswer: Q1_EXPECTED,
        studentAnswer:
          "An information system is a system that helps an organisation to process information. It is made up of hardware, software, data, people and procedures. Hardware is the physical parts of the computer, software is the programs, data is the facts stored in the system, people are the users, and procedures are the rules for using the system.",
        score: 10,
        maxScore: 20,
        similarityScore: 66,
        confidence: 72,
        matchedConcepts: ["Five components named"],
        partialConcepts: ["Definition of an information system"],
        missingConcepts: ["One example of each component"],
        conceptSimilarities: [
          {
            concept: "Definition of an information system",
            similarity: 0.55,
            status: "partial",
          },
          {
            concept: "Five components named",
            similarity: 0.78,
            status: "matched",
          },
          {
            concept: "One example of each component",
            similarity: 0.33,
            status: "missing",
          },
        ],
        countedInTotal: true,
      },
      {
        questionId: "demo-q2",
        questionNumber: "2",
        partLabel: "",
        questionText: Q2_TEXT,
        expectedAnswer: Q2_EXPECTED,
        ...NOT_ATTEMPTED,
        maxScore: 20,
        missingConcepts: [
          "Data vs information distinction",
          "Processing steps described",
          "Worked example fully explained",
        ],
        conceptSimilarities: [
          {
            concept: "Data vs information distinction",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "Processing steps described",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "Worked example fully explained",
            similarity: 0,
            status: "missing",
          },
        ],
        excludedReason: "Not attempted",
      },
      {
        questionId: "demo-q3",
        questionNumber: "3",
        partLabel: "",
        questionText: Q3_TEXT,
        expectedAnswer: Q3_EXPECTED,
        studentAnswer:
          "SDLC means systems development life cycle. It is the process of developing a new system from the beginning to the end. The phases are planning, analysis, design, implementation, testing and maintenance. Planning is where the idea is formed, analysis is where the needs of the users are studied, design is where the system is planned on paper, implementation is where it is built, testing is where it is checked for errors, and maintenance is where it is corrected after it has been delivered. Testing is important because if errors are not found early they will cost more to fix later.",
        score: 14,
        maxScore: 20,
        similarityScore: 79,
        confidence: 84,
        matchedConcepts: ["SDLC phases named in order"],
        partialConcepts: [
          "Purpose of each phase explained",
          "Why testing cannot be skipped",
        ],
        missingConcepts: [],
        conceptSimilarities: [
          {
            concept: "SDLC phases named in order",
            similarity: 0.9,
            status: "matched",
          },
          {
            concept: "Purpose of each phase explained",
            similarity: 0.71,
            status: "partial",
          },
          {
            concept: "Why testing cannot be skipped",
            similarity: 0.68,
            status: "partial",
          },
        ],
        countedInTotal: true,
      },
      {
        questionId: "demo-q4",
        questionNumber: "4",
        partLabel: "",
        questionText: Q4_TEXT,
        expectedAnswer: Q4_EXPECTED,
        ...NOT_ATTEMPTED,
        maxScore: 20,
        missingConcepts: [
          "DBMS definition",
          "Advantage: reduced duplication",
          "Advantage: data security",
          "Advantage: concurrent access",
        ],
        conceptSimilarities: [
          { concept: "DBMS definition", similarity: 0, status: "missing" },
          {
            concept: "Advantage: reduced duplication",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "Advantage: data security",
            similarity: 0,
            status: "missing",
          },
          {
            concept: "Advantage: concurrent access",
            similarity: 0,
            status: "missing",
          },
        ],
        excludedReason: "Not attempted",
      },
      {
        questionId: "demo-q5",
        questionNumber: "5",
        partLabel: "",
        questionText: Q5_TEXT,
        expectedAnswer: Q5_EXPECTED,
        studentAnswer:
          "Information systems support decision making by collecting data from different parts of the organisation, processing it quickly and presenting it as reports that managers can act on. A structured decision is routine and follows clear rules, for example approving a student who has met the requirements for graduation. A semi-structured decision has some clear parts and some judgement, for example deciding how many admission slots to give each department. An unstructured decision is new and has no set procedure, for example deciding whether to open a new campus. Without an information system managers would decide slowly and with incomplete facts.",
        score: 16,
        maxScore: 20,
        similarityScore: 85,
        confidence: 89,
        matchedConcepts: [
          "IS support for decision making",
          "Three decision types distinguished",
        ],
        partialConcepts: ["One example of each decision type"],
        missingConcepts: [],
        conceptSimilarities: [
          {
            concept: "IS support for decision making",
            similarity: 0.88,
            status: "matched",
          },
          {
            concept: "Three decision types distinguished",
            similarity: 0.82,
            status: "matched",
          },
          {
            concept: "One example of each decision type",
            similarity: 0.74,
            status: "partial",
          },
        ],
        countedInTotal: true,
      },
    ],
  },
];
