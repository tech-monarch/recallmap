import { ArcticFetchError, Google, OAuth2RequestError, UnexpectedErrorResponseBodyError, UnexpectedResponseError } from "arctic";

/** Seam between our flow and the OAuth provider, so tests use a fake and no real Google credentials are needed. */
export interface GoogleOAuthClient {
  createAuthorizationUrl(input: { state: string; codeVerifier: string; nonce: string }): URL;
  exchangeCode(code: string, codeVerifier: string): Promise<{ idToken: string }>;
}

export class OAuthExchangeError extends Error {
  constructor(message = "authorization code exchange failed") {
    super(message);
    this.name = "OAuthExchangeError";
  }
}

export function createArcticGoogleClient(cfg: { clientId: string; clientSecret: string; redirectUri: string }): GoogleOAuthClient {
  const google = new Google(cfg.clientId, cfg.clientSecret, cfg.redirectUri);
  return {
    createAuthorizationUrl({ state, codeVerifier, nonce }) {
      const url = google.createAuthorizationURL(state, codeVerifier, ["openid", "email", "profile"]);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("prompt", "select_account");
      return url;
    },
    async exchangeCode(code, codeVerifier) {
      try {
        const tokens = await google.validateAuthorizationCode(code, codeVerifier);
        return { idToken: tokens.idToken() };
      } catch (err) {
        // Never surface provider error bodies: they can echo request details.
        if (err instanceof OAuth2RequestError || err instanceof ArcticFetchError || err instanceof UnexpectedResponseError || err instanceof UnexpectedErrorResponseBodyError) {
          throw new OAuthExchangeError();
        }
        throw new OAuthExchangeError();
      }
    },
  };
}
