import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "../Store";
import { CrossplayApiError } from "./CrossplayApi";
import { steamInviteLink } from "./CrossplayInvite";
import Lobby from "./Lobby";
import { onlineSessionServices } from "./OnlineSessionServices";
import { MultiplayerSession } from "./Session";

jest.mock("./WorkerClient", () => ({}));

test("a browser invite disables Open in Steam while the join request is pending", async () => {
  const invite = "abcdefghijklmnopqrstuv";
  let failJoin!: (error: Error) => void;
  const pendingJoin = new Promise<never>((_resolve, reject) => {
    failJoin = reject;
  });
  const request = jest.fn(() => pendingJoin);
  const createWorker = jest.fn<Promise<Worker>, []>();
  const session = new MultiplayerSession(
    onlineSessionServices({ request }, () => "Guest"),
    createWorker,
    createWorker,
  );
  const noop = () => {};
  await session.initialize();
  try {
    render(
      <Lobby
        session={session}
        initialInviteCode={invite}
        steamInvite={steamInviteLink(invite, "123456")}
        onChooseNew={noop}
        onCopyCode={noop}
        onClose={noop}
        onLeave={noop}
      />,
    );
    const user = userEvent.setup();
    const openInSteam = screen.getByRole("button", { name: "Open in Steam" });
    expect(openInSteam).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Join" }));
    expect(request).toHaveBeenCalledWith(
      "room/join",
      expect.objectContaining({ invite }),
      expect.objectContaining({ userAction: true }),
    );
    expect(await screen.findByRole("status")).toBeVisible();
    expect(openInSteam).toBeDisabled();

    await act(async () => failJoin(new CrossplayApiError("invalid_invite")));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(openInSteam).toBeEnabled();
  } finally {
    session.dispose();
  }
});
