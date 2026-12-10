/**
 * Starter curriculum outlines. They are reference data, not authority: each says plainly what it is. Nothing here is tied
 * to an examination board; school, tertiary and independent study all share the same generic structure. Independent
 * learners need no template at all (a subject with context "independent" stands on its own).
 */
export type SeedNode = {
  kind: "level" | "subject" | "course" | "module" | "topic" | "objective";
  title: string;
  code?: string;
  description?: string;
  levelLabel?: string;
  periodLabel?: string;
  children?: SeedNode[];
};
export type SeedTemplate = {
  slug: string;
  title: string;
  description: string;
  audience: "school" | "tertiary" | "general";
  region?: string;
  sourceNote: string;
  version: number;
  nodes: SeedNode[];
};

const subjects = (level: string, titles: string[]): SeedNode[] => titles.map((title) => ({ kind: "subject", title, levelLabel: level }));
const levels = (labels: string[], titles: string[]): SeedNode[] => labels.map((label) => ({ kind: "level", title: label, levelLabel: label, children: subjects(label, titles) }));

const sem = (level: string, period: string, courses: Array<[string, string, SeedNode[]?]>): SeedNode[] =>
  courses.map(([code, title, children]) => ({ kind: "course", code, title, levelLabel: level, periodLabel: period, children }));

export const SEED_TEMPLATES: SeedTemplate[] = [
  {
    slug: "nigeria-junior-secondary",
    title: "Junior secondary school (JSS 1 to 3), Nigeria",
    description: "Common junior secondary subjects by class. A starting point for organising what you study at school.",
    audience: "school",
    region: "NG",
    sourceNote: "A starter outline of commonly taught subjects by class. It is not an official scheme of work and schools differ. Rename or change anything in your own subject.",
    version: 1,
    nodes: levels(["JSS 1", "JSS 2", "JSS 3"], ["Mathematics", "English Studies", "Basic Science", "Basic Technology", "Social Studies", "Civic Education", "Computer Studies", "Agricultural Science"]),
  },
  {
    slug: "nigeria-senior-secondary",
    title: "Senior secondary school (SS 1 to 3), Nigeria",
    description: "Common senior secondary subjects by class. Useful whether or not you also prepare for an external examination.",
    audience: "school",
    region: "NG",
    sourceNote: "A starter outline of commonly taught subjects by class. It is not an official scheme of work, and it is not tied to any examination body. Schools differ.",
    version: 1,
    nodes: levels(["SS 1", "SS 2", "SS 3"], ["Mathematics", "English Language", "Physics", "Chemistry", "Biology", "Economics", "Government", "Literature in English", "Geography", "Computer Studies", "Financial Accounting", "Commerce"]),
  },
  {
    slug: "tertiary-computer-science-generic",
    title: "Undergraduate Computer Science (generic outline)",
    description: "An example of how a degree breaks into academic levels, semesters, courses and modules. Institutions differ a lot, so treat it as a model to adapt.",
    audience: "tertiary",
    sourceNote: "A generic illustration, not any institution's programme. Course names and ordering vary between universities and polytechnics. Use it to see the structure, then name your own courses.",
    version: 1,
    nodes: [
      {
        kind: "level",
        title: "100 Level",
        levelLabel: "100 Level",
        children: [
          ...sem("100 Level", "First semester", [
            ["CSC 101", "Introduction to Computer Science"],
            ["MTH 101", "Calculus I"],
            ["GST 101", "Communication Skills"],
          ]),
          ...sem("100 Level", "Second semester", [
            ["CSC 102", "Introduction to Programming"],
            ["MTH 102", "Linear Algebra"],
          ]),
        ],
      },
      {
        kind: "level",
        title: "200 Level",
        levelLabel: "200 Level",
        children: [
          ...sem("200 Level", "First semester", [
            ["CSC 201", "Data Structures"],
            ["CSC 203", "Discrete Mathematics"],
          ]),
          ...sem("200 Level", "Second semester", [
            ["CSC 202", "Computer Organisation and Architecture"],
            ["STA 202", "Probability and Statistics"],
          ]),
        ],
      },
      {
        kind: "level",
        title: "300 Level",
        levelLabel: "300 Level",
        children: [
          ...sem("300 Level", "First semester", [
            [
              "CSC 301",
              "Database Systems",
              [
                { kind: "module", title: "The relational model" },
                { kind: "module", title: "SQL" },
                { kind: "module", title: "Normalisation" },
                { kind: "module", title: "Transactions and concurrency" },
              ],
            ],
            ["CSC 303", "Operating Systems"],
          ]),
          ...sem("300 Level", "Second semester", [
            ["CSC 302", "Algorithms"],
            ["CSC 304", "Computer Networks"],
          ]),
        ],
      },
    ],
  },
];
