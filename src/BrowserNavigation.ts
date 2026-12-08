import {
  browserCardEntry,
  type BrowserCardEntry,
  writeBrowserCard,
} from "./BrowserHistory";
import { currentInviteFragment } from "./multiplayer/CrossplayInvite";
import { isAnyOf, type Middleware } from "@reduxjs/toolkit";
import type { AppStore } from "./Store";
import type { AppStateType, CardNameType, CardType } from "./Types";
import { logEvent } from "./Globals";
import { parseChallengeUrl } from "./helpers/Challenge";
import {
  campaignSetupUrl,
  isDataCenterSetupSearch,
  isLegacyCampaignSearch,
  scenarioDetailsUrl,
  scenarioFromSearch,
  scenarioListUrl,
} from "./ScenarioUrl";
import {
  navigate,
  navigateBack,
  loaded,
  quit,
  start,
  resume,
  launchRun,
  multiplayerSnapshot,
} from "./reducers/GameActions";
import { delta as uiDelta } from "./reducers/UI";

type Destination = Pick<CardType, "name" | "entry" | "url" | "storyTarget">;
interface Visit {
  id: string;
  destination: Destination;
  // A manual link adds a browser step within one card visit. A launch or quit supplies
  // a fresh Redux stack. Ordinary visits only need their single remembered card name.
  remembered?: CardNameType;
  base?: CardNameType[];
  run?: number;
}

function publicDestination(): Destination | undefined {
  const { href, search } = window.location;
  if (parseChallengeUrl(href)) return { name: "CHALLENGE", url: href };
  if (isDataCenterSetupSearch(search))
    return { name: "DATA_CENTER_SETUP", url: href };
  if (isLegacyCampaignSearch(search))
    return { name: "CAMPAIGN", url: campaignSetupUrl() };
  const scenario = scenarioFromSearch(search);
  if (scenario)
    return { name: "NEW_GAME_DETAILS", url: scenarioDetailsUrl(scenario.id) };
}

function selectPublicPreview(store: AppStore, destination: Destination) {
  if (destination.name === "CHALLENGE")
    store.dispatch(
      uiDelta({ challengeHref: destination.url ?? window.location.href }),
    );
  if (destination.name === "NEW_GAME_DETAILS") {
    const search = new URL(
      destination.url ?? window.location.href,
      window.location.href,
    ).search;
    const scenario = scenarioFromSearch(search);
    if (scenario) store.dispatch(uiDelta({ scenarioPreview: scenario.id }));
  }
}

function createBrowserNavigation(store: AppStore) {
  // The browser owns the cursor. Keep live run targets in this document, and store a
  // small menu destination with each ID for a trip back from an external document.
  let serial = 0;
  let position = browserCardEntry()?.position ?? 0;
  let run = 0;
  let backPending = false;
  const visits: Visit[] = [];

  function write(
    card: CardType,
    push: boolean,
    visit: Partial<Visit>,
    url?: string,
    manualLink?: BrowserCardEntry["manualLink"],
  ) {
    if (push) {
      position++;
      visits.length = position;
    }
    const id = performance.timeOrigin + "/" + ++serial;
    const { name, entry, storyTarget } = card;
    visits[position] = {
      ...visit,
      id,
      destination: { name, entry, storyTarget, url: card.url },
      run: store.getState().game.inGame || name === "LOADING" ? run : undefined,
    };
    writeBrowserCard(
      {
        id,
        position,
        menu: visits[position].run === undefined ? name : undefined,
        manualLink,
        entry,
      },
      push,
      url,
    );
  }

  function enterPublicLink(destination: Destination) {
    // The catalog occupies the incoming browser entry. Going back once from it can
    // still reach the referring document, even after a reload.
    const url = scenarioListUrl();
    const history: CardNameType[] = [
      "NEW_GAME",
      ...(store.getState().card.history ?? []),
    ];
    store.dispatch(navigate({ name: "NEW_GAME", url, restored: { history } }));
    write(store.getState().card, false, { base: history }, url);
    selectPublicPreview(store, destination);
    store.dispatch(navigate(destination));
    if (destination.name === "CHALLENGE")
      logEvent("challenge_view", {
        compatible: !!parseChallengeUrl(window.location.href)?.invitation,
      });
  }

  function restore() {
    backPending = false;
    // The hashchange listener consumes and scrubs an incoming invite after popstate.
    if (currentInviteFragment()) return;
    const marker = browserCardEntry();
    // Earlier links each have their own entry. Redux needs only the immediate
    // source to distinguish Escape from the header closing the whole manual.
    const manualTrail = marker?.manualLink
      ? [marker.manualLink.from]
      : undefined;
    const before = position;
    position = marker?.position ?? 0;
    const target = visits[position];
    const back = position < before;
    if (
      target &&
      target.id === marker?.id &&
      (target.run === undefined || target.run === run)
    ) {
      const history: CardNameType[] = [];
      for (let i = position; i >= 0; --i) {
        const visit = visits[i];
        if (visit.base) {
          history.push(...visit.base);
          break;
        }
        if (visit.remembered) history.push(visit.remembered);
      }
      selectPublicPreview(store, target.destination);
      store.dispatch(
        navigate({
          ...target.destination,
          restored: {
            history,
            manualTrail,
            toPrevious: back,
          },
        }),
      );
      return;
    }
    // Old documents and external fragment links have no live card stack. Re-enter a
    // shareable route by URL; an expired game workspace cannot reopen its old run.
    const publicCard = publicDestination();
    if (!marker && publicCard && publicCard.name !== "DATA_CENTER_SETUP") {
      position = before + 1;
      enterPublicLink(publicCard);
      return;
    }
    const destination = publicCard ?? {
      name: marker?.menu ?? "MAIN_MENU",
      entry: marker?.entry,
    };
    selectPublicPreview(store, destination);
    store.dispatch(
      navigate({
        ...destination,
        restored: {
          history: [
            destination.name,
            ...(destination.name === "MAIN_MENU" ? [] : ["MAIN_MENU" as const]),
          ],
          manualTrail,
          toPrevious: back,
        },
      }),
    );
    const card = store.getState().card;
    write(
      card,
      false,
      { base: card.history },
      destination.url,
      marker?.manualLink,
    );
  }

  return {
    initialize() {
      const destination = publicDestination();
      const card = store.getState().card;
      window.addEventListener("popstate", restore);
      if (browserCardEntry()) {
        restore();
        return;
      }
      if (destination && destination.name !== "DATA_CENTER_SETUP")
        enterPublicLink(destination);
      else write(card, false, { base: card.history });
    },
    back(card: CardType) {
      if (backPending) return true;
      if (position > 0) {
        backPending = true;
        const skip =
          card.name === "MANUAL" && !card.manualTrail?.length
            ? (browserCardEntry()?.manualLink?.depth ?? 0)
            : 0;
        window.history.go(-Math.min(position, skip + 1));
        return true;
      }
      if (card.name === "DATA_CENTER_SETUP") {
        const guide = new URL("/data-centers.html", window.location.href);
        const referrer = document.referrer && new URL(document.referrer);
        if (
          referrer &&
          referrer.origin === guide.origin &&
          referrer.pathname === guide.pathname
        )
          window.history.back();
        else window.location.replace(guide.href);
        return true;
      }
      return false;
    },
    changed(before: CardType, card: CardType, action: unknown) {
      if (navigate.match(action)) {
        const to =
          typeof action.payload === "string"
            ? { name: action.payload }
            : action.payload;
        if (to.restored) return;
        const visit = visits[position];
        const linked = to.fromEntry !== undefined && before.name === "MANUAL";
        let manualLink;
        if (linked) {
          const previous = browserCardEntry()!;
          manualLink = {
            from: to.fromEntry!,
            depth: (previous.manualLink?.depth ?? 0) + 1,
          };
          visit.destination = { ...visit.destination, entry: to.fromEntry };
          writeBrowserCard({ ...previous, entry: to.fromEntry }, false);
        }
        const push = !to.replaceCurrentCard;
        const remembered = linked ? undefined : card.history?.[0];
        const base = !push && visit.base ? card.history : undefined;
        write(
          card,
          push,
          { remembered, base },
          to.url ?? scenarioListUrl() + "#",
          manualLink,
        );
        return;
      }
      if (loaded.match(action)) {
        // A notification can open over loading and can be either side of the cursor.
        for (const visit of visits) {
          if (!visit || visit.run !== run) continue;
          if (visit.destination.name === "LOADING")
            visit.destination.name = "FACILITIES";
          if (visit.remembered === "LOADING") visit.remembered = "FACILITIES";
          if (visit.base?.includes("LOADING"))
            visit.base = visit.base.map((name) =>
              name === "LOADING" ? "FACILITIES" : name,
            );
        }
        return;
      }
      const launching =
        start.match(action) || resume.match(action) || launchRun.match(action);
      if (launching || quit.match(action) || multiplayerSnapshot.match(action))
        run++;
      if (
        launching ||
        quit.match(action) ||
        multiplayerSnapshot.match(action) ||
        navigateBack.match(action)
      )
        write(card, launching, { base: card.history }, scenarioListUrl());
    },
  };
}

let browser: ReturnType<typeof createBrowserNavigation> | undefined;

/** Only the document displaying the full game owns browser navigation. Controllers,
 * isolated seats and detached reducers can still use the logical card stack. */
export function startBrowserNavigation(store: AppStore) {
  browser = createBrowserNavigation(store);
  browser.initialize();
}

const changesCard = isAnyOf(
  navigate,
  navigateBack,
  loaded,
  quit,
  start,
  resume,
  launchRun,
  multiplayerSnapshot,
);

export const browserNavigationMiddleware: Middleware<object, AppStateType> =
  (api) => (next) => (action) => {
    if (!changesCard(action)) return next(action);
    const before = api.getState().card;
    if (navigateBack.match(action) && browser?.back(before)) return action;
    // A detached seat and the first browser entry can return through the logical
    // stack. Resolve the name before reducing so the game updates its clock too.
    const resolved = navigateBack.match(action)
      ? {
          ...action,
          payload:
            before.name === "MANUAL" && before.manualTrail?.length
              ? "MANUAL"
              : (before.history?.[1] ?? "MAIN_MENU"),
        }
      : action;
    const result = next(resolved);
    const after = api.getState().card;
    if (after !== before) {
      browser?.changed(before, after, action);
      if (
        navigate.match(action) &&
        (typeof action.payload === "string" ||
          (!action.payload.fromEntry && !action.payload.restored))
      )
        logEvent("card_view", { card: after.name });
    }
    return result;
  };
