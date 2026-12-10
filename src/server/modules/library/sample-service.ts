import type { SubjectDto } from "../../../contracts/library";
import type { UserContext } from "../../platform/request-context";
import type { MaterialsService } from "./materials-service";
import { SAMPLE_SUBJECT } from "./sample-data";
import type { SubjectsService } from "./subjects-service";

/**
 * "Try it with a sample": creates a subject holding synthetic material (data_source = synthetic) that goes through the normal
 * pipeline. It is the only content the rule-based test extractor may read. The learner can delete it like any subject.
 */
export class SampleService {
  constructor(private readonly subjects: SubjectsService, private readonly materials: MaterialsService) {}

  async create(ctx: UserContext): Promise<SubjectDto> {
    const subject = await this.subjects.create(ctx, { title: SAMPLE_SUBJECT.title, description: SAMPLE_SUBJECT.description, context: SAMPLE_SUBJECT.context, levelLabel: SAMPLE_SUBJECT.levelLabel, periodLabel: SAMPLE_SUBJECT.periodLabel });
    for (const m of SAMPLE_SUBJECT.materials) await this.materials.addSyntheticText(ctx, subject.id, { title: m.title, text: m.text });
    return (await this.subjects.get(ctx, subject.id));
  }
}
