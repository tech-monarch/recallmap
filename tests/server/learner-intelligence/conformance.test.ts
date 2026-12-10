import { MockEvidenceProvider } from "../../../src/testing/learning";
import { describeEvidenceReaderConformance } from "./conformance";

// The mock B7 is built against must itself satisfy the contract the real B6 reader will satisfy.
describeEvidenceReaderConformance("MockEvidenceProvider (labelled mock)", async (items) => new MockEvidenceProvider(items));
