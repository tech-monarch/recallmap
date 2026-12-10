// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import SignInScreen from "@/components/auth/SignInScreen";
import OnboardingForm from "@/components/auth/OnboardingForm";
import { ApiRequestError, apiRequest, signOutRequest } from "@/lib/auth/client";
import { MeProvider, useMe } from "@/lib/recallmap/me-store";
import { useDisplayName } from "@/lib/recallmap/user";

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh, push: vi.fn() }), usePathname: () => "/" }));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  replace.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("SignInScreen", () => {
  it("offers Google as a plain server-redirect link with a safely encoded destination", () => {
    render(<SignInScreen googleEnabled demoAvailable={false} next="/dashboard/map?x=1&y=2" />);
    const link = screen.getByRole("link", { name: /continue with google/i });
    expect(link).toHaveAttribute("href", "/api/v1/auth/google/start?next=%2Fdashboard%2Fmap%3Fx%3D1%26y%3D2");
  });

  it("has no password field, sign-up link or reset link", () => {
    const { container } = render(<SignInScreen googleEnabled demoAvailable={false} />);
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByText(/sign up|create account|forgot|reset/i)).toBeNull();
  });

  it("hides the public demo when routes are protected and shows it when they are not", () => {
    const { rerender } = render(<SignInScreen googleEnabled demoAvailable={false} />);
    expect(screen.queryByText(/explore the demo workspace/i)).toBeNull();
    rerender(<SignInScreen googleEnabled demoAvailable />);
    expect(screen.getByRole("link", { name: /explore the demo workspace/i })).toHaveAttribute("href", "/dashboard");
  });

  it("says plainly when sign-in is not configured instead of offering a dead button", () => {
    render(<SignInScreen googleEnabled={false} demoAvailable />);
    expect(screen.queryByRole("link", { name: /continue with google/i })).toBeNull();
    expect(screen.getByText(/sign-in is not set up/i)).toBeInTheDocument();
  });

  it.each([
    ["denied", /cancelled/i],
    ["invalid_state", /expired or was already used/i],
    ["email_unverified", /not verified/i],
    ["account_conflict", /different Google account/i],
    ["account_disabled", /unavailable/i],
    ["rate_limited", /too many attempts/i],
  ])("shows a clear message for the %s failure", (code, pattern) => {
    render(<SignInScreen googleEnabled demoAvailable={false} errorCode={code} />);
    expect(screen.getByRole("alert")).toHaveTextContent(pattern);
  });

  it("never reflects an unknown error code into the page", () => {
    render(<SignInScreen googleEnabled demoAvailable={false} errorCode="<img src=x onerror=alert(1)>" />);
    expect(screen.getByRole("alert")).toHaveTextContent("We could not sign you in. Please try again.");
    expect(document.body.innerHTML).not.toContain("onerror");
  });
});

describe("apiRequest", () => {
  it("always sends the CSRF client header, same-origin credentials and JSON bodies", async () => {
    fetchMock.mockResolvedValue(json(200, { ok: true }));
    await apiRequest("/api/v1/me", "PATCH", { name: "A" });
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/v1/me");
    expect(init.method).toBe("PATCH");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["x-recallmap-client"]).toBe("web");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(init.body).toBe('{"name":"A"}');
  });

  it("returns null for 204 and turns error envelopes into typed errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await apiRequest("/api/v1/auth/signout", "POST")).toBeNull();
    fetchMock.mockResolvedValueOnce(json(400, { error: { code: "validation_failed", message: "Bad input", requestId: "r" } }));
    await expect(apiRequest("/x", "PUT", {})).rejects.toMatchObject({ status: 400, code: "validation_failed", message: "Bad input" });
    fetchMock.mockResolvedValueOnce(new Response("<html>gateway</html>", { status: 502 }));
    const err: unknown = await apiRequest("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).message).toBe("Something went wrong. Please try again.");
  });

  it("signOutRequest posts to the sign-out endpoint", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await signOutRequest();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/auth/signout");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
  });
});

function Probe() {
  const { status, me } = useMe();
  const name = useDisplayName();
  return <p data-testid="probe">{`${status}|${me?.email ?? "-"}|${name ?? "-"}`}</p>;
}
const ME = { id: "11111111-1111-4111-8111-111111111111", email: "ada@example.com", emailVerified: true, name: "Ada", avatarUrl: null, onboarded: true, appPreferences: { theme: "system", mapLayout: "hierarchical", accessibility: {} }, learningPreferences: {} };

describe("MeProvider and the display name", () => {
  it("reports the signed-in user and uses the profile name", async () => {
    fetchMock.mockResolvedValue(json(200, ME));
    render(<MeProvider><Probe /></MeProvider>);
    expect(screen.getByTestId("probe")).toHaveTextContent("loading|-|-");
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("signed-in|ada@example.com|Ada"));
  });

  it("falls back to the email when the profile has no name", async () => {
    fetchMock.mockResolvedValue(json(200, { ...ME, name: null }));
    render(<MeProvider><Probe /></MeProvider>);
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("signed-in|ada@example.com|ada@example.com"));
  });

  it.each([[401], [503]])("treats %i as anonymous (demo workspace keeps working)", async (status) => {
    fetchMock.mockResolvedValue(json(status, { error: { code: "x", message: "m", requestId: "r" } }));
    render(<MeProvider><Probe /></MeProvider>);
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("anonymous|-|-"));
  });

  it("reports an error, without inventing a user, when the request fails", async () => {
    fetchMock.mockResolvedValueOnce(json(500, {}));
    const { unmount } = render(<MeProvider><Probe /></MeProvider>);
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("error|-|-"));
    unmount();
    fetchMock.mockRejectedValueOnce(new Error("network"));
    render(<MeProvider><Probe /></MeProvider>);
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("error|-|-"));
  });

  it("is anonymous without a provider", () => {
    render(<Probe />);
    expect(screen.getByTestId("probe")).toHaveTextContent("anonymous|-|-");
  });
});

describe("OnboardingForm", () => {
  it("greets by first name and offers an always-available skip", () => {
    render(<OnboardingForm firstName="Nia" />);
    expect(screen.getByRole("heading", { name: /welcome, nia/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /skip for now/i })).toBeInTheDocument();
  });

  it("saves the answers, completes onboarding, then goes to the workspace", async () => {
    fetchMock.mockResolvedValueOnce(json(200, {})).mockResolvedValueOnce(json(200, {}));
    render(<OnboardingForm firstName={null} />);
    fireEvent.change(screen.getByLabelText(/studying, or at what level/i), { target: { value: " Year 11 " } });
    fireEvent.change(screen.getByLabelText(/like to achieve/i), { target: { value: "Pass my exams" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /continue/i })));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/me/learning-preferences");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ goals: "Pass my exams", educationLevel: "Year 11" });
    expect(fetchMock.mock.calls[0][1].headers["x-recallmap-client"]).toBe("web");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/me/onboarding/complete");
  });

  it("skip completes onboarding without saving anything", async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    render(<OnboardingForm firstName={null} />);
    fireEvent.change(screen.getByLabelText(/like to achieve/i), { target: { value: "typed but skipped" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /skip for now/i })));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/me/onboarding/complete");
  });

  it("limits the goals field to 300 characters", () => {
    render(<OnboardingForm firstName={null} />);
    const goals = screen.getByLabelText(/like to achieve/i) as HTMLTextAreaElement;
    fireEvent.change(goals, { target: { value: "g".repeat(400) } });
    expect(goals.value).toHaveLength(300);
  });

  it("shows the server's message and stays on the page when saving fails", async () => {
    fetchMock.mockResolvedValue(json(400, { error: { code: "validation_failed", message: "That did not look right.", requestId: "r" } }));
    render(<OnboardingForm firstName={null} />);
    fireEvent.change(screen.getByLabelText(/like to achieve/i), { target: { value: "x" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /continue/i })));
    expect(await screen.findByRole("alert")).toHaveTextContent("That did not look right.");
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends a user whose session ended back to sign-in", async () => {
    fetchMock.mockResolvedValue(json(401, { error: { code: "unauthenticated", message: "Sign in to continue.", requestId: "r" } }));
    render(<OnboardingForm firstName={null} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /skip for now/i })));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/login"));
  });
});
