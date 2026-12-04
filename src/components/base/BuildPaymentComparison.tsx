import { useMoney } from "./CurrencyContext";
import ManualLink from "./ManualLink";
import { MANUAL_ENTRY } from "./ManualEntries";
import "./BuildPaymentComparison.scss";

export default function BuildPaymentComparison({
  availableCash,
  cashDue,
  loanDue,
  monthlyPayment,
  interestRate,
  loanMonths,
  cashLeftId,
  loanTermsId,
}: {
  availableCash: number;
  cashDue: number;
  loanDue: number;
  monthlyPayment: number;
  interestRate: number;
  loanMonths: number;
  cashLeftId?: string;
  loanTermsId?: string;
}) {
  const { formatMoneyConcise: money, formatPurchasePrice: price } = useMoney();
  const years = Math.floor(loanMonths / 12);
  const months = loanMonths % 12;
  const loanTerm = [years && `${years} yr`, months && `${months} mo`]
    .filter(Boolean)
    .join(" ");
  const cashLeft = (due: number) => {
    const remaining = availableCash - due;
    return remaining < 0 ? (
      <span className="buildPaymentShortfall">
        {money(-remaining)} more cash needed
      </span>
    ) : (
      money(remaining)
    );
  };
  return (
    <div className="buildPaymentComparison">
      <table aria-label="Cash and loan comparison">
        <thead>
          <tr>
            <td />
            <th scope="col">Cash</th>
            <th scope="col">Loan</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Due now</th>
            <td>{price(cashDue)}</td>
            <td>{price(loanDue)}</td>
          </tr>
          <tr>
            <th scope="row">Cash left</th>
            <td id={cashLeftId}>{cashLeft(cashDue)}</td>
            <td>{cashLeft(loanDue)}</td>
          </tr>
          <tr>
            <th scope="row">Monthly payment</th>
            <td>{money(0)}</td>
            <td>{money(monthlyPayment)}</td>
          </tr>
          <tr>
            <th scope="row">Loan terms</th>
            <td>—</td>
            <td id={loanTermsId} className="buildPaymentTerms">
              <span>{(interestRate * 100).toFixed(2)}%/yr</span>
              {" · "}
              <span>{loanTerm}</span>
            </td>
          </tr>
          <tr className="buildPaymentTotal">
            <th scope="row">Est. total paid</th>
            <td>{price(cashDue)}</td>
            <td>{price(loanDue + monthlyPayment * loanMonths)}</td>
          </tr>
        </tbody>
      </table>
      <p className="manual-help-region buildPaymentHelp">
        <ManualLink
          entry={MANUAL_ENTRY.INTEREST_RATES}
          label="interest rate"
          region
        >
          How loan interest works
        </ManualLink>
      </p>
    </div>
  );
}
