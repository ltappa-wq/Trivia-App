// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingsMenu } from "../SettingsMenu";
import { questionProgressLabel } from "@/lib/questionProgress";

afterEach(cleanup);

describe("settings gear", () => {
  it("opens a panel with Sounds & Haptics and the host's extra items, and closes on Escape", () => {
    render(<SettingsMenu><button type="button">Open TV display</button></SettingsMenu>);
    const gear = screen.getByRole("button", { name: "Settings" });
    expect(gear.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: /Sounds & Haptics/ })).toBeNull();
    fireEvent.click(gear);
    expect(gear.getAttribute("aria-expanded")).toBe("true");
    const sound = screen.getByRole("button", { name: /Sounds & Haptics/ });
    expect(document.activeElement).toBe(sound);
    expect(screen.getByRole("button", { name: "Open TV display" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(gear.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(gear);
  });

  it("closes when someone taps outside it", () => {
    render(<><SettingsMenu /><p>Outside</p></>);
    const gear = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(gear);
    fireEvent.pointerDown(screen.getByText("Outside"));
    expect(gear.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the panel's contents mounted while closed", () => {
    const { container } = render(<SettingsMenu><span data-testid="kept">kept</span></SettingsMenu>);
    expect(container.querySelector("[data-testid=kept]")).toBeTruthy();
  });
});

describe("questionProgressLabel", () => {
  it("names the current question out of the total", () => {
    expect(questionProgressLabel(2, 10)).toBe("Question 3 of 10");
    expect(questionProgressLabel(-1, 10)).toBeNull();
    expect(questionProgressLabel(0, 0)).toBeNull();
  });
});
