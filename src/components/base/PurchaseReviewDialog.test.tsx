import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Provider } from "react-redux";
import { USD_CURRENCY } from "../../helpers/Currency";
import { CurrencyContext } from "./CurrencyContext";
import { store } from "../../Store";
import PurchaseReviewDialog, {
  financingShortfallText,
} from "./PurchaseReviewDialog";
import { purchaseTerms } from "../../helpers/Financials";
import { formatMoneyConcise, formatPurchasePrice } from "../../helpers/Format";

function renderDialog(
  overrides: Partial<React.ComponentProps<typeof PurchaseReviewDialog>> = {},
  currency = USD_CURRENCY,
) {
  const onPurchase = jest.fn();
  render(
    <Provider store={store}>
      <CurrencyContext.Provider value={currency}>
        <PurchaseReviewDialog
          open
          title="Build it?"
          cash={1000000}
          buildCost={2000000}
          interestRate={0.05}
          upkeepPerMonth={1000}
          onlineInMonths={12}
          onClose={jest.fn()}
          onPurchase={onPurchase}
          {...overrides}
        />
      </CurrencyContext.Provider>
    </Provider>,
  );
  const button = (label: string) =>
    screen.getByText(label, { selector: "button" });
  return { onPurchase, button };
}

describe("PurchaseReviewDialog", () => {
  it.each([
    [12100, 12400, "$12.1k/mo → $12.4k/mo"],
    [12400, 12100, "$12.4k/mo → $12.1k/mo"],
    [12101, 12102, "Rises to $12.1k/mo"],
    [12102, 12101, "Falls to $12.1k/mo"],
    [12100, 12100, "$12k/mo → $12k/mo"],
    [undefined, 12100, "$12k/mo"],
  ] as const)(
    "compares monthly upkeep from %s to %s",
    (upkeepBeforePerMonth, upkeepPerMonth, label) => {
      renderDialog({ upkeepBeforePerMonth, upkeepPerMonth });
      expect(screen.getByText(label)).toBeVisible();
    },
  );

  it("checks for upkeep ties after converting to local currency", () => {
    renderDialog(
      { upkeepBeforePerMonth: 6050, upkeepPerMonth: 6200 },
      { symbol: "€", code: "EUR", unitsPerDollar: 2 },
    );
    expect(screen.getByText("€12.1k/mo → €12.4k/mo")).toBeVisible();
  });

  it("quotes the same terms the reducer books", () => {
    renderDialog();
    const terms = purchaseTerms(2000000, true, 0.05);
    expect(
      screen.getByText(`${formatPurchasePrice(2000000)} now`),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Payments start now/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/ now \+ /, { selector: "strong" }),
    ).toHaveTextContent(
      `${formatPurchasePrice(terms.downpayment)} now + ${formatMoneyConcise(terms.monthlyPayment)}/mo`,
    );
    expect(screen.getByText("Online in")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "What is interest rate?" }),
    ).toBeVisible();
  });

  it.each([120, 240, 360])(
    "shows the %i-month loan terms below the payment",
    (loanMonths) => {
      renderDialog({ interestRate: 0.0525, loanMonths });
      const payment = screen.getByText(/ now \+ /, { selector: "strong" });
      expect(payment).toHaveTextContent(/\/mo$/);
      expect(payment).not.toHaveTextContent(/%|years/);
      expect(
        screen.getByText(`New loan: 5.25% for ${loanMonths / 12} years.`),
      ).toHaveClass("decisionImpactFactDetail");
    },
  );

  it("gates each option on what it costs now", () => {
    const { button } = renderDialog({ cash: 100000 });
    expect(button("Pay cash")).toBeDisabled();
    expect(button("Take loan")).toBeDisabled();
  });

  it("offers an affordable loan and submits it once however quickly it is clicked", () => {
    const { button, onPurchase } = renderDialog();
    expect(button("Pay cash")).toBeDisabled();
    expect(button("Take loan")).toBeEnabled();
    fireEvent.click(button("Take loan"));
    fireEvent.click(button("Take loan"));
    expect(onPurchase).toHaveBeenCalledTimes(1);
    expect(onPurchase).toHaveBeenCalledWith(true);
  });

  it("explains a disabled cash purchase and leads with the loan instead", () => {
    const { button } = renderDialog();
    const shortfall = `${formatMoneyConcise(1000000)} more cash needed.`;
    expect(screen.getByText(shortfall)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Pay cash" }),
    ).toHaveAccessibleDescription(shortfall);
    expect(button("Pay cash")).toHaveClass("MuiButton-outlined");
    expect(button("Take loan")).toHaveClass("MuiButton-contained");
  });

  it("keeps cash as the lead choice when it is affordable", () => {
    const { button } = renderDialog({ cash: 1e9 });
    expect(screen.queryByText(/more cash needed/)).toBeNull();
    expect(button("Pay cash")).toHaveClass("MuiButton-contained");
    expect(button("Take loan")).toHaveClass("MuiButton-outlined");
  });

  it("keeps transaction fees cash-only for both payment choices", () => {
    const { button } = renderDialog({ cash: 450000, cashOnlyFee: 100000 });
    const terms = purchaseTerms(2000000, true, 0.05);
    expect(button("Take loan")).toBeDisabled();
    expect(
      screen.getByText(/ now \+ /, { selector: "strong" }),
    ).toHaveTextContent(
      `${formatPurchasePrice(terms.downpayment + 100000)} now + ${formatMoneyConcise(terms.monthlyPayment)}/mo`,
    );
    expect(
      screen.queryByText(/cash-only transaction fee/),
    ).not.toBeInTheDocument();
  });

  it("offers explicit cancellation without submitting a purchase", () => {
    const onClose = jest.fn();
    const { onPurchase, button } = renderDialog({
      cancelLabel: "Cancel",
      onClose,
    });
    fireEvent.click(button("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPurchase).not.toHaveBeenCalled();
  });

  it("shows a rejected purchase message and leaves the purchase available to retry", async () => {
    const onPurchase = jest
      .fn()
      .mockResolvedValue("This site was just occupied.");
    const { button } = renderDialog({ onPurchase });
    fireEvent.click(button("Take loan"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This site was just occupied.",
    );
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(button("Take loan")).toBeEnabled();
  });

  it("allows retry after the owning purchase API rejects a submission", async () => {
    const rejected = jest.fn().mockResolvedValue(false);
    const { button } = renderDialog({ onPurchase: rejected });
    fireEvent.click(button("Take loan"));
    await waitFor(() => expect(button("Take loan")).toBeEnabled());
    expect(rejected).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Take loan"));
    expect(rejected).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(button("Take loan")).toBeEnabled());
  });

  it("keeps a submitted purchase open and locked until the owner rejects or accepts it", async () => {
    let settle!: (accepted: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const onClose = jest.fn();
    const submit = jest.fn().mockReturnValue(pending);
    const { button } = renderDialog({
      onPurchase: submit,
      onClose,
      cancelLabel: "Cancel",
    });
    fireEvent.click(button("Take loan"));
    expect(screen.getByRole("status")).toHaveTextContent("Submitting…");
    for (const label of ["Pay cash", "Take loan", "Cancel"])
      expect(button(label)).toBeDisabled();
    expect(screen.getByRole("button", { name: "close" })).toBeDisabled();
    fireEvent.click(button("Cancel"));
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(button("Take loan"));
    expect(onClose).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => {
      settle(false);
    });
    expect(button("Take loan")).toBeEnabled();
    expect(button("Cancel")).toBeEnabled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(button("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("honors extra gating from the caller", () => {
    const { button } = renderDialog({ cash: 1e9, loanDisabled: true });
    expect(button("Pay cash")).toBeEnabled();
    expect(button("Take loan")).toBeDisabled();
  });
});

describe("financingShortfallText", () => {
  it("names the down payment and the cash on hand only when short", () => {
    expect(financingShortfallText(999999, 1000000)).toBe(
      "Need $1M down payment · you have $999k",
    );
    expect(financingShortfallText(1000000, 1000001)).toBe(
      "Need $1,000,001.00 down payment · you have $1,000,000.00",
    );
    expect(financingShortfallText(100, 50)).toBeUndefined();
    expect(financingShortfallText(0, 2000000)).toBe(
      `Need ${formatPurchasePrice(2000000)} down payment · you have ${formatMoneyConcise(0)}`,
    );
  });
});
