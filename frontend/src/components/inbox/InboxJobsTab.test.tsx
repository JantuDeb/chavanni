import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InboxImportState } from "../../hooks/useInboxImport";
import { InboxJobsTab } from "./InboxJobsTab";

function state(overrides: Partial<InboxImportState> = {}): InboxImportState {
  return {
    error: null,
    setError: () => {},
    runningJob: null,
    setRunningJob: () => {},
    ...overrides,
  } as unknown as InboxImportState;
}

describe("InboxJobsTab", () => {
  it("highlights the job named by a Quality fix link", () => {
    const { container } = render(
      <InboxJobsTab
        s={state()}
        jobs={[]}
        scheduledJobs={[]}
        focusJob="sync-mf-portfolios"
        onRunJob={vi.fn()}
      />
    );
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("MF Monthly Holdings (Look-through)");
    expect(status.textContent).toContain("below to fix the item you opened");
    const card = container.querySelector('[data-job="sync-mf-portfolios"]');
    expect(card?.textContent).toContain("Needed for this fix");
    expect(card?.className).toContain("ring-2");
    expect(container.querySelectorAll('[data-job]').length).toBeGreaterThan(1);
  });
});
