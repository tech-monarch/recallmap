import { profilePatchSchema, type MeResponse } from "../../../contracts/me";
import { AppError } from "../../platform/errors";
import type { UserContext } from "../../platform/request-context";
import type { PreferencesService } from "../preferences/service";
import type { UsersRepository } from "./repository";

export class UsersService {
  constructor(
    private readonly users: UsersRepository,
    private readonly prefs: PreferencesService,
  ) {}

  async getMe(ctx: UserContext): Promise<MeResponse> {
    const profile = await this.users.getProfile(ctx);
    if (!profile) throw new AppError("unauthenticated", "Sign in to continue.");
    const [appPreferences, learningPreferences] = await Promise.all([this.prefs.getApp(ctx), this.prefs.getLearning(ctx)]);
    return { ...profile, appPreferences, learningPreferences };
  }

  async isOnboarded(ctx: UserContext): Promise<boolean> {
    return (await this.users.getProfile(ctx))?.onboarded ?? false;
  }

  async updateProfile(ctx: UserContext, input: unknown): Promise<MeResponse> {
    const patch = profilePatchSchema.parse(input); // unknown fields (such as email or id) are rejected
    const updated = await this.users.updateName(ctx, patch.name);
    if (!updated) throw new AppError("unauthenticated", "Sign in to continue.");
    return this.getMe(ctx);
  }

  async completeOnboarding(ctx: UserContext): Promise<MeResponse> {
    if (!(await this.users.markOnboarded(ctx))) throw new AppError("unauthenticated", "Sign in to continue.");
    return this.getMe(ctx);
  }
}
