/**
 * Synthetic sample material (data_source = "synthetic"). Written for this project, not copied from anywhere. It is the only
 * content the rule-based test extractor may read, and it doubles as a golden document for checking extraction quality.
 */
export const SAMPLE_SUBJECT = {
  title: "Sample: Databases and Transactions",
  description: "Sample material that ships with RecallMap so you can try the knowledge graph. It is not your own content.",
  context: "tertiary" as const,
  levelLabel: "300 Level",
  periodLabel: "First semester",
  materials: [
    {
      title: "Sample 1: The relational model and normalisation",
      text: `# Relational model
A relation is a table of rows and columns that stores facts about one kind of thing. A primary key is a column or set of columns that identifies each row of a relation uniquely. A foreign key is a column that refers to the primary key of another relation. Foreign keys build on primary keys, because a reference only makes sense when the target row can be identified. A candidate key is a minimal set of columns that identifies every row uniquely. The primary key is chosen from the candidate keys.

# Functional dependencies
A functional dependency is a rule stating that the value of one set of columns determines the value of another set. Normalisation requires functional dependencies, since every normal form is defined in terms of them.

# Normal forms
Normalisation is the process of organising a relation to reduce redundancy and update anomalies. First normal form is a rule that every column holds a single atomic value. Second normal form is a rule that removes partial dependencies of non-key columns on part of a key. Second normal form builds on first normal form. Third normal form is a rule that removes transitive dependencies between non-key columns. Third normal form builds on second normal form. Boyce-Codd normal form is a stricter variant of third normal form (BCNF) that requires every determinant to be a candidate key.`,
    },
    {
      title: "Sample 2: Transactions and recovery",
      text: `# Transactions
A transaction is a unit of work made of one or more operations that must succeed or fail as a whole. Atomicity is the guarantee that a transaction either completes entirely or has no effect. Consistency is the guarantee that a transaction moves the database from one valid state to another. Isolation is the guarantee that concurrent transactions do not see each other's partial work. Durability is the guarantee that committed results survive a crash. Together these four guarantees are known as ACID. Atomicity requires transactions, since the guarantee only has meaning for a unit of work.

# Recovery
Recovery is the process of restoring a database to a consistent state after a failure. A log is a sequential record of every change made by transactions. Recovery relies on the log. Durability depends on recovery, because committed work must be restored after a crash.`,
    },
    {
      title: "Sample 3: Concurrency control",
      text: `# Concurrency control
Concurrency control is the set of techniques that keep concurrent transactions isolated from each other. Concurrency control builds on transactions. Isolation depends on concurrency control, because the techniques are what actually prevent interference.

# Locking
A lock is a marker that stops other transactions from using a data item while one transaction works on it. Two-phase locking is a protocol in which a transaction first acquires all its locks and only then releases them (2PL). Two-phase locking relies on locks. Serializability is the property that an interleaved schedule gives the same result as some serial execution. Two-phase locking is related to serializability.

# Deadlock
A deadlock is a situation in which two or more transactions each wait for a lock held by another, so none can continue. Deadlock is related to locks.`,
    },
  ],
} as const;
