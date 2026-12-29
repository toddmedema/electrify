import { expect, test } from "./fixtures";

test("a stale web client can refresh and return to the same invitation", async ({
  page,
}) => {
  let publishedVersion = "31dec99-2359";
  await page.route("**/package.json?check=*", (route) =>
    route.fulfill({ json: { version: publishedVersion } }),
  );
  await page.goto("/#invite=AbCdEfGhIjKlMnOpQrStUv");

  const update = page.getByRole("dialog", { name: "Update required" });
  const refresh = update.getByRole("button", { name: "Refresh to update" });
  await expect(refresh).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Join", exact: true }),
  ).toHaveCount(0);

  publishedVersion = "01jan26-0000";
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    }),
    refresh.click(),
  ]);
  const lobby = page.getByRole("dialog", { name: "Play online" });
  await expect(
    lobby.getByRole("button", { name: "Sign in with Google" }),
  ).toBeEnabled();
  await expect(
    lobby.getByRole("button", { name: "Sign in with Apple" }),
  ).toBeEnabled();
  await expect(lobby.getByRole("textbox", { name: "Invite code" })).toHaveCount(
    0,
  );
  await expect(update).toHaveCount(0);
});
