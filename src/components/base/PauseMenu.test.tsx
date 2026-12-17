/* eslint-disable testing-library/no-node-access, testing-library/no-container --
  The logo and its trace are decorative, so they carry no role for a query by. */
import { render } from "@testing-library/react";
import { PauseMenuList } from "./PauseMenu";

function renderMenu() {
  return render(
    <PauseMenuList>
      <div className="pauseMenuActions">
        <button>Return to game</button>
      </div>
    </PauseMenuList>,
  );
}

describe("PauseMenuList", () => {
  it("shows the animated wordmark above the actions", () => {
    const { container } = renderMenu();
    const logo = container.querySelector<HTMLElement>(".pauseMenuLogo");
    expect(logo).toBeInTheDocument();
    expect(logo).toHaveAttribute("aria-hidden", "true");
    // The first child sits above every action the mode offers.
    expect(container.firstElementChild?.firstElementChild).toBe(logo);
  });

  it("shows the theme's logo and hides the trace from AT", () => {
    const { container } = renderMenu();
    const wordmark = container.querySelector<HTMLImageElement>(
      ".pauseMenuLogo .pauseMenuWordmark",
    );
    expect(wordmark).toHaveAttribute("src", "images/logo.svg");
    expect(wordmark).toHaveAttribute("alt", "");

    const trace = container.querySelector("svg.homeEnergyTrace");
    expect(trace).toBeInTheDocument();
    expect(trace).toHaveAttribute("aria-hidden", "true");
    expect(trace?.querySelector(".homeEnergyPulse")).toBeInTheDocument();
  });
});
