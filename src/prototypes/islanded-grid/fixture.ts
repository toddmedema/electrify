import { useReducer } from "react";

export type AreaId = "west" | "east";
export type RouteId = "pass" | "ridge";
type Speed = "PAUSED" | "NORMAL" | "FAST";

export interface AreaReadout {
  id: AreaId;
  name: string;
  supply: number;
  demand: number;
  unserved: number;
  reserve: number;
  storage: number;
}
interface Route {
  id: RouteId;
  name: string;
  status: "available" | "down" | "repairing";
  cost: number;
}

export interface IslandDemo {
  step: number;
  cash: number;
  speed: Speed;
  connected: boolean;
  areas: Record<AreaId, AreaReadout>;
  routes: Route[];
  inspectedRoute?: RouteId;
  inspectRoute: (id: RouteId) => void;
  closeRoute: () => void;
  repairRoute: (id: RouteId) => void;
  addReserve: (id: AreaId) => void;
  hasReserve: (id: AreaId) => boolean;
  reset: () => void;
  advance: () => void;
  setSpeed: (speed: Speed) => void;
}

const INITIAL_CASH = 12_800_000;
export const RESERVE_COST = 900_000;
const routeInfo: Record<
  RouteId,
  { name: string; cost: number; failure: number }
> = {
  pass: { name: "Mountain Pass", cost: 1_200_000, failure: 1 },
  ridge: { name: "Ridge Route", cost: 1_650_000, failure: 2 },
};
export const areaNames: Record<AreaId, string> = {
  west: "West Valley",
  east: "East Ridge",
};
export const areaIds: AreaId[] = ["west", "east"];
const routeIds: RouteId[] = ["pass", "ridge"];
export const formatCash = (value: number) =>
  value >= 1_000_000
    ? `$${Number((value / 1_000_000).toFixed(2))}M`
    : `$${value / 1000}K`;

interface State {
  step: number;
  cash: number;
  speed: Speed;
  inspectedRoute?: RouteId;
  repairs: Partial<Record<RouteId, number>>;
  peakers: Partial<Record<AreaId, true>>;
}
type Action =
  | { type: "reset" | "advance" }
  | { type: "inspect"; id?: RouteId }
  | { type: "repair"; id: RouteId }
  | { type: "reserve"; id: AreaId }
  | { type: "speed"; speed: Speed };

function initialState(step: number): State {
  return {
    step,
    cash: INITIAL_CASH,
    speed: "PAUSED",
    repairs: {},
    peakers: {},
  };
}

function routeStatus(state: State, id: RouteId): Route["status"] {
  const repair = state.repairs[id];
  if (repair !== undefined)
    return repair > state.step ? "repairing" : "available";
  return state.step < routeInfo[id].failure ? "available" : "down";
}

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "reset":
      return initialState(0);
    case "advance":
      return { ...state, step: state.step + 1 };
    case "speed":
      return { ...state, speed: action.speed };
    case "inspect":
      return { ...state, inspectedRoute: action.id };
    case "repair": {
      const { id } = action;
      const { cost } = routeInfo[id];
      if (state.cash < cost || routeStatus(state, id) !== "down") return state;
      return {
        ...state,
        cash: state.cash - cost,
        repairs: { ...state.repairs, [id]: state.step + 1 },
      };
    }
    case "reserve": {
      if (state.cash < RESERVE_COST || state.peakers[action.id]) return state;
      return {
        ...state,
        cash: state.cash - RESERVE_COST,
        peakers: { ...state.peakers, [action.id]: true },
      };
    }
  }
}

export function useIslandDemo(initialStep: number): IslandDemo {
  const [state, dispatch] = useReducer(reduce, initialStep, initialState);
  const routes = routeIds.map((id) => ({
    id,
    ...routeInfo[id],
    status: routeStatus(state, id),
  }));
  const connected = routes.some(({ status }) => status === "available");
  const area = (id: AreaId): AreaReadout => {
    const west = id === "west";
    const supply = (west ? 140 : 90) + (state.peakers[id] ? 35 : 0);
    const demand = west ? 100 : 120;
    return {
      id,
      name: areaNames[id],
      supply,
      demand,
      unserved: connected ? 0 : Math.max(0, demand - supply),
      reserve: Math.max(0, supply - demand),
      storage: west ? 64 : 24,
    };
  };
  return {
    step: state.step,
    cash: state.cash,
    speed: state.speed,
    connected,
    areas: { west: area("west"), east: area("east") },
    routes,
    inspectedRoute: state.inspectedRoute,
    inspectRoute: (id) => dispatch({ type: "inspect", id }),
    closeRoute: () => dispatch({ type: "inspect" }),
    repairRoute: (id) => dispatch({ type: "repair", id }),
    addReserve: (id) => dispatch({ type: "reserve", id }),
    hasReserve: (id) => !!state.peakers[id],
    reset: () => dispatch({ type: "reset" }),
    advance: () => dispatch({ type: "advance" }),
    setSpeed: (speed) => dispatch({ type: "speed", speed }),
  };
}
