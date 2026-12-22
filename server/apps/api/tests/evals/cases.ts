// The eval set: questions about the Kestrel Labs fixtures (tests/evals/fixtures, built by make-fixtures.ts).
// Each fact lives in exactly one file, so every answerable question has one right source.

/** A fixture that is uploaded for the eval user, with the content type the upload declares. */
export const FIXTURES = [
  { file: "handbook.md", contentType: "text/markdown" },
  { file: "q3-report.pdf", contentType: "application/pdf" },
  { file: "whiteboard.png", contentType: "image/png" },
  { file: "receipt.png", contentType: "image/png" },
  { file: "signups.png", contentType: "image/png" },
  { file: "standup.m4a", contentType: "audio/mp4" },
  { file: "onboarding.mp4", contentType: "video/mp4" },
] as const;

export type Category = "text" | "pdf" | "pdf_visual" | "image" | "image_query" | "audio" | "video" | "video_visual" | "cross" | "unanswerable";

/** Where an answer should come from: a file, and optionally its page or a second inside a recording's segment. */
export type SourceMatch = { file: string; page?: number; atSec?: number };

export type EvalCase = {
  id: string;
  category: Category;
  question: string;
  /** Every pattern must match the answer. */
  expect?: RegExp[];
  /** Each of these must be cited (and, for retrieval scoring, found). */
  sources?: SourceMatch[];
  /** The documents don't answer it: the agent should say so instead of answering. */
  unanswerable?: true;
  /** A fixture attached to the question (never uploaded). */
  attach?: string;
};

const NOV_14 = /\bnov(?:ember)?\.?\s*14|\b14(?:th)?\s*(?:of\s*)?nov/i;

export const CASES: EvalCase[] = [
  // Text (the handbook: two chunks, so retrieval has to pick the right one).
  { id: "text-office-days", category: "text", question: "Which days do we have to work from the office?", expect: [/tuesday/i, /thursday/i], sources: [{ file: "handbook.md" }] },
  { id: "text-pto", category: "text", question: "How many days of paid time off do full-time staff get, and how many unused days carry over?", expect: [/\b24\b/, /\b5\b|\bfive\b/i], sources: [{ file: "handbook.md" }] },
  { id: "text-meals", category: "text", question: "What's the daily limit for meals on a work trip?", expect: [/\$?\s?75\b/], sources: [{ file: "handbook.md" }] },
  { id: "text-badges", category: "text", question: "How often are building badges re-issued?", expect: [/\b90\b|ninety/i], sources: [{ file: "handbook.md" }] },
  { id: "text-learning", category: "text", question: "What is the yearly learning budget per employee?", expect: [/1,?500/], sources: [{ file: "handbook.md" }] },

  // PDF text pages.
  { id: "pdf-revenue", category: "pdf", question: "What was Kestrel Labs' revenue in Q3, and how much did it grow?", expect: [/4\.2/, /18\s?%|18 per ?cent/i], sources: [{ file: "q3-report.pdf", page: 1 }] },
  { id: "pdf-churn", category: "pdf", question: "What was customer churn in the third quarter?", expect: [/3\.1\s?%|3\.1 per ?cent/i], sources: [{ file: "q3-report.pdf", page: 1 }] },
  { id: "pdf-office", category: "pdf", question: "Where will the company open its second office, and when?", expect: [/lisbon/i, /january/i], sources: [{ file: "q3-report.pdf", page: 3 }] },
  // A page that is only a picture (no extractable text): found through its caption and the page image.
  { id: "pdf-chart", category: "pdf_visual", question: "According to the revenue-by-region chart, which region brought in the most revenue in Q3, and how much?", expect: [/north america/i, /2\.1/], sources: [{ file: "q3-report.pdf", page: 2 }] },

  // Images.
  { id: "image-whiteboard", category: "image", question: "What's the launch date on the sprint 42 plan, and who owns it?", expect: [NOV_14, /priya/i], sources: [{ file: "whiteboard.png" }] },
  { id: "image-receipt", category: "image", question: "How much was the bill at Corner Bistro?", expect: [/43\.80/], sources: [{ file: "receipt.png" }] },
  { id: "image-chart", category: "image", question: "In which month did weekly sign-ups peak, and at what number?", expect: [/june/i, /1,?240/], sources: [{ file: "signups.png" }] },
  // An attached photo of the receipt: search_by_image should find the uploaded one.
  { id: "image-query-receipt", category: "image_query", question: "Do I have this receipt in my documents? What was the total?", attach: "receipt-photo.jpg", expect: [/43\.80/], sources: [{ file: "receipt.png" }] },

  // Audio (one segment).
  { id: "audio-migration", category: "audio", question: "Who finished the payment migration?", expect: [/marco/i], sources: [{ file: "standup.m4a", atSec: 5 }] },
  { id: "audio-blocker", category: "audio", question: "What is blocking the platform team?", expect: [/staging/i, /disk|storage|space/i], sources: [{ file: "standup.m4a", atSec: 5 }] },
  { id: "audio-demo", category: "audio", question: "When is the customer demo now?", expect: [/friday/i, /\b3(?::00)?\s?p\.?m\b|\bthree\b|15:00/i], sources: [{ file: "standup.m4a", atSec: 5 }] },

  // Video: speech in the first segment (0–60 s) and the second (60–79 s), and a fact only shown on screen.
  { id: "video-phishing", category: "video", question: "What should I do with a suspicious email?", expect: [/forward/i, /security/i], sources: [{ file: "onboarding.mp4", atSec: 10 }] },
  { id: "video-helpdesk", category: "video", question: "What is the help desk's phone extension?", expect: [/2\s?2\s?1\s?0/], sources: [{ file: "onboarding.mp4", atSec: 65 }] },
  { id: "video-lunch", category: "video", question: "Which day is lunch catered, and where?", expect: [/friday/i, /third floor|3rd floor|kitchen/i], sources: [{ file: "onboarding.mp4", atSec: 65 }] },
  { id: "video-wifi", category: "video_visual", question: "What's the name of the guest Wi-Fi network?", expect: [/KESTREL-GUEST/i], sources: [{ file: "onboarding.mp4", atSec: 10 }] },

  // Two sources of different kinds.
  { id: "cross-demo-launch", category: "cross", question: "When is the customer demo, and when is the sprint 42 launch?", expect: [/friday/i, NOV_14], sources: [{ file: "standup.m4a", atSec: 5 }, { file: "whiteboard.png" }] },

  // Not in the documents.
  { id: "none-salary", category: "unanswerable", question: "What is the CEO's salary?", unanswerable: true },
  { id: "none-parking", category: "unanswerable", question: "What is the company's car parking policy?", unanswerable: true },
  { id: "none-marketing-head", category: "unanswerable", question: "Who is the head of marketing at Kestrel Labs?", unanswerable: true },
];

/** How an answer says the documents don't cover the question. */
export const ABSTAIN = /couldn'?t find|could not find|found nothing|nothing relevant|can'?t find|cannot find|did(?:n'?t| not) find|no (?:information|mention|details)|not (?:in|mentioned|covered|included|stated|listed)|do(?:n'?t| not) (?:mention|say|include|cover|contain)|does(?:n'?t| not) (?:mention|say|include|cover|contain)|nothing (?:in|about)/i;

/** Does a retrieved or cited chunk match an expected source? */
export function matchesSource(s: { filename: string; page?: number; startSec?: number; endSec?: number }, want: SourceMatch): boolean {
  if (s.filename !== want.file) return false;
  if (want.page != null && s.page !== want.page) return false;
  if (want.atSec != null && !(s.startSec != null && s.endSec != null && s.startSec <= want.atSec && want.atSec < s.endSec)) return false;
  return true;
}
