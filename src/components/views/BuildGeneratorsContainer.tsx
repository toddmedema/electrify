import type { AppDispatch } from "../../Store";
import { connectToStore } from "../base/ConnectToStore";
import {
  generatorSizeChanged,
  tutorialGeneratorPowerChanged,
} from "../../reducers/GameActions";
import { navigate } from "../../reducers/Card";
import {
  purchaseFacility,
  type FacilityPurchaseResult,
} from "../../helpers/PurchaseFacility";
import {
  AppStateType,
  GeneratorShoppingType,
  TerritoryId,
  TerritoryTileId,
} from "../../Types";
import BuildGenerators, { DispatchProps, StateProps } from "./BuildGenerators";
import { focusEvidence } from "../../helpers/Evidence";

const mapStateToProps = (state: AppStateType): StateProps => {
  return {
    evidenceRequest: state.ui.evidenceRequest,
    facilityDragActive: state.ui.facilityDragActive,
    game: state.game,
    focusFuel:
      state.card.storyTarget?.card === "FACILITIES"
        ? state.card.storyTarget.fuel
        : undefined,
  };
};

const mapDispatchToProps = (dispatch: AppDispatch): DispatchProps => {
  return {
    onSizeChange: () => dispatch(generatorSizeChanged()),
    onSizeCommit: (watts) => dispatch(tutorialGeneratorPowerChanged(watts)),
    onEvidenceReady: (request, element) => {
      dispatch(focusEvidence(request, element));
    },
    onBack: () => {
      dispatch(navigate("FACILITIES"));
    },
    onBuildGenerator: (
      facility: GeneratorShoppingType,
      financed: boolean,
      territoryId?: TerritoryId,
      tileId?: TerritoryTileId,
    ): Promise<FacilityPurchaseResult> =>
      dispatch(purchaseFacility(facility, financed, territoryId, tileId)),
  };
};

const BuildGeneratorsContainer = connectToStore(
  mapStateToProps,
  mapDispatchToProps,
)(BuildGenerators);

export default BuildGeneratorsContainer;
